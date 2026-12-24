/**
 * SA-HSE-0034 Step 4 — integrasi HTTP mock `app.request` alur Inspeksi
 * (tanpa DB sungguhan): layer `./db` diganti DB palsu in-memory yang meniru
 * rantai query drizzle untuk `inspectionRecords` + `inspectionTypes` +
 * `tenantUsers` + `auditLog` (select-by-id `FOR UPDATE`, CAS `status`/`locked`,
 * insert audit/reference, constraint CHECK/UNIQUE/FK).
 * D1 = Ya (`closed → in_progress`), D2 = Tidak (`submitted → in_progress` 409).
 * Jalankan: `bun test apps/be-hono/src/lib/inspection-transition.test.ts`
 */
import { describe, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  apiIdempotencyKeys,
  apiKeys,
  auditLog,
  inspectionRecords,
  inspectionTypes,
  tenantUsers,
} from "@beaconhs/db/schema";
import { createSsoSessionCookie } from "./session";

// Env uji lokal (nilai palsu khusus test, BUKAN secret produksi).
process.env.APP_URL = "http://localhost:4000";
process.env.HSE_APP_SECRET = `test-${"x".repeat(48)}`;
process.env.SSO_AUTHORIZATION_URL = "https://sso.example.test/authorize";
process.env.SSO_TOKEN_URL = "https://sso.example.test/token";
process.env.SUPABASE_ANON_KEY = "test-anon-key-bukan-asli";

const INSPECTION_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ID = "55555555-5555-4555-8555-555555555555";
const TYPE_ID = "66666666-6666-4666-8666-666666666666";
const TENANT_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_TENANT_ID = "77777777-7777-4777-8777-777777777777";
const TENANT_USER_ID = "33333333-3333-4333-8333-333333333333";
const ADMIN_USER_ID = "user-admin-uji-1";
const API_TOKEN = "bhs_live_testtoken1234567890";
const API_TOKEN_NO_PERM = "bhs_live_noperm1234567890";
const API_TOKEN_OTHER_TENANT = "bhs_live_other1234567890";
const API_KEY_ID = "88888888-8888-4888-8888-888888888888";
const STATUSES = ["draft", "in_progress", "submitted", "closed"];
const ALLOWED: Record<string, string[]> = {
  draft: ["in_progress"],
  in_progress: ["submitted"],
  submitted: ["closed"],
  closed: ["in_progress"],
};

type Row = Record<string, any>;

const state: {
  records: Row[];
  types: Row[];
  audits: Row[];
  idem: Row[];
  casFailNext: boolean;
} = { records: [], types: [], audits: [], idem: [], casFailNext: false };

function dbError(code: string, constraint?: string): Error {
  const cause = Object.assign(new Error(`pg ${code}`), { code, constraint });
  return new Error("drizzle query failed", { cause });
}

function resetInspection(status: string, overrides: Row = {}) {
  const submitted = status === "submitted" || status === "closed";
  const closed = status === "closed";
  state.records = [{
    id: INSPECTION_ID,
    tenantId: TENANT_ID,
    reference: "INS-2026-AAAAAAAA",
    typeId: TYPE_ID,
    status,
    locked: closed,
    occurredAt: new Date("2026-01-01T00:00:00.000Z"),
    notes: null,
    locationOnSite: null,
    submittedAt: submitted ? new Date("2026-01-02T00:00:00.000Z") : null,
    submittedByTenantUserId: submitted ? TENANT_USER_ID : null,
    closedAt: closed ? new Date("2026-01-03T00:00:00.000Z") : null,
    closedByTenantUserId: closed ? TENANT_USER_ID : null,
    deletedAt: null,
    ...overrides,
  }];
  state.types = [{
    id: TYPE_ID,
    tenantId: TENANT_ID,
    name: "Inspeksi harian",
    deletedAt: null,
  }];
  state.audits = [];
  state.casFailNext = false;
}

/** Ekstrak pasangan (kolom, nilai) dari kondisi drizzle secara rekursif. */
function condPairs(cond: unknown): { col: string; val: unknown }[] {
  const tokens: ({ kind: "col"; name: string } | { kind: "param"; value: unknown })[] = [];
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if ("queryChunks" in node) {
      walk(node.queryChunks);
      return;
    }
    if (
      typeof node.name === "string" &&
      ("table" in node || String(node.constructor?.name ?? "").includes("Column"))
    ) {
      tokens.push({ kind: "col", name: node.name });
      return;
    }
    if (String(node.constructor?.name ?? "") === "Param" && "value" in node) {
      tokens.push({ kind: "param", value: node.value });
    }
  };
  walk(cond);
  const out: { col: string; val: unknown }[] = [];
  let currentCol: string | null = null;
  for (const token of tokens) {
    if (token.kind === "col") currentCol = token.name;
    else if (currentCol) {
      out.push({ col: currentCol, val: token.value });
      currentCol = null;
    }
  }
  return out;
}

function matches(row: Row, where: unknown): boolean {
  const pairs = condPairs(where);
  for (const { col, val } of pairs) {
    const camel = col.replace(/_([a-z])/g, (_m, ch: string) => ch.toUpperCase());
    const key = col === "tenant_id" ? "tenantId" : col === "user_id" ? "userId" : camel;
    const actual = row[key];
    if (val instanceof Date) {
      if (actual instanceof Date ? actual.getTime() !== val.getTime() : String(actual) !== val.toISOString()) return false;
    } else if (typeof val === "boolean") {
      if (Boolean(actual) !== val) return false;
    } else if (actual !== val) {
      return false;
    }
  }
  return true;
}

function project(selection: any, rows: Row[]): Row[] {
  if (!selection || Array.isArray(selection) || typeof selection !== "object") return rows;
  return rows.map((row) => Object.fromEntries(Object.keys(selection).map((k) => [k, row[k]])));
}

/** Ekstrak pola ilike (`%...%`) dari kondisi drizzle untuk mock picker. */
function ilikeTerm(where: unknown): string | null {
  let found: string | null = null;
  const walk = (node: any) => {
    if (!node || typeof node !== "object") {
      if (typeof node === "string" && node.startsWith("%") && node.endsWith("%")) found = node.slice(1, -1);
      return;
    }
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if ("queryChunks" in node) walk(node.queryChunks);
  };
  walk(where);
  return found;
}

function selectRows(table: unknown, where: unknown, selection?: any): Row[] {
  if (table === inspectionRecords) {
    return state.records.filter((r) => r.deletedAt == null && matches(r, where));
  }
  if (table === inspectionTypes) {
    const term = ilikeTerm(where);
    return state.types.filter(
      (r) => r.deletedAt == null && matches(r, where) &&
        (term === null || String(r.name ?? "").toLowerCase().includes(term.toLowerCase())),
    );
  }
  if (table === apiIdempotencyKeys) {
    return state.idem.filter((r) => matches(r, where));
  }
  if (table === tenantUsers) {
    const pairs = condPairs(where);
    if (pairs.some((p) => p.col === "user_id" && p.val !== ADMIN_USER_ID)) return [];
    return [{ id: TENANT_USER_ID, tenantId: TENANT_ID, userId: ADMIN_USER_ID }];
  }
  if (table === apiKeys && selection && typeof selection === "object" && "tenantStatus" in selection) {
    const hash = condPairs(where).find((p) => p.col === "key_hash")?.val;
    const token = hash === createHash("sha256").update(API_TOKEN).digest("hex")
      ? API_TOKEN
      : hash === createHash("sha256").update(API_TOKEN_NO_PERM).digest("hex")
        ? API_TOKEN_NO_PERM
        : hash === createHash("sha256").update(API_TOKEN_OTHER_TENANT).digest("hex")
          ? API_TOKEN_OTHER_TENANT
          : null;
    if (!token) return [];
    const tenantId = token === API_TOKEN_OTHER_TENANT ? OTHER_TENANT_ID : TENANT_ID;
    const permissions = token === API_TOKEN_NO_PERM
      ? ["incidents.read.all"]
      : ["inspections.read.all", "inspections.manage"];
    return [{
      key: { id: API_KEY_ID, tenantId, permissions, revokedAt: null, expiresAt: null },
      tenantStatus: "active",
    }];
  }
  return [];
}

function makeQuery(selection?: any) {
  let currentTable: unknown;
  let where: unknown;
  let limit: number | undefined;
  const q: any = {
    from: (t: unknown) => {
      currentTable = t;
      return q;
    },
    innerJoin: () => q,
    where: (w: unknown) => {
      where = w;
      return q;
    },
    limit: (n?: number) => {
      limit = n;
      return q;
    },
    offset: () => q,
    orderBy: () => q,
    for: () => q,
    then: (res: any, rej: any) => {
      const rows = selectRows(currentTable, where, selection);
      return Promise.resolve(limit === undefined ? rows : rows.slice(0, limit)).then(res, rej);
    },
    catch: (rej: any) => {
      const rows = selectRows(currentTable, where, selection);
      return Promise.resolve(limit === undefined ? rows : rows.slice(0, limit)).catch(rej);
    },
  };
  return q;
}

function checkConstraints(next: Row, ignoreId?: string) {
  if (next.status === "closed" && !next.locked) {
    throw dbError("23514", "inspection_records_closed_locked_ck");
  }
  if (state.records.some((r) => r.id !== ignoreId && r.tenantId === next.tenantId && r.reference === next.reference)) {
    throw dbError("23505", "inspection_records_tenant_reference_ux");
  }
}

function applyUpdate(table: unknown, values: Row, where: unknown): Row[] {
  if (table === apiKeys) return [{}];
  if (table === apiIdempotencyKeys) {
    const out: Row[] = [];
    for (const row of state.idem) {
      if (!matches(row, where)) continue;
      Object.assign(row, values);
      out.push({ ...row });
    }
    return out;
  }
  if (table !== inspectionRecords) return [];
  const pairs = condPairs(where);
  const casStatus = pairs.find((p) => p.col === "status");
  const casLocked = pairs.find((p) => p.col === "locked");
  const out: Row[] = [];
  for (const row of state.records) {
    if (row.deletedAt != null || !matches(row, where)) continue;
    if (state.casFailNext) continue; // simulasi race: CAS miss
    if (casStatus && row.status !== casStatus.val) continue;
    if (casLocked && Boolean(row.locked) !== Boolean(casLocked.val)) continue;
    const next = { ...row, ...values };
    checkConstraints(next, row.id);
    Object.assign(row, next);
    out.push({ ...row });
  }
  return out;
}

function makeUpdate(table: unknown) {
  let values: Row = {};
  let where: unknown;
  const u: any = {
    set: (v: Row) => {
      values = v;
      return u;
    },
    where: (w: unknown) => {
      where = w;
      return u;
    },
    returning: async () => applyUpdate(table, values, where),
    then: (res: any, rej: any) => Promise.resolve(applyUpdate(table, values, where)).then(res, rej),
    catch: (rej: any) => Promise.resolve(applyUpdate(table, values, where)).catch(rej),
  };
  return u;
}

function makeInsert(table: unknown) {
  const ins: any = {
    values: (v: Row | Row[]) => {
      const list = Array.isArray(v) ? v : [v];
      const returned: Row[] = [];
      for (const row of list) {
        if (table === auditLog) {
          state.audits.push({ ...row, occurredAt: new Date() });
          returned.push({ ...row });
        } else if (table === apiIdempotencyKeys) {
          const exists = state.idem.some(
            (r) => r.apiKeyId === row.apiKeyId && r.idempotencyKey === row.idempotencyKey,
          );
          if (!exists) {
            const full: Row = { id: `idem-${state.idem.length + 1}`, ...row };
            state.idem.push(full);
            returned.push({ id: full.id });
          }
        } else if (table === inspectionRecords) {
          const full: Row = {
            id: INSPECTION_ID,
            tenantId: TENANT_ID,
            status: "draft",
            locked: false,
            notes: null,
            locationOnSite: null,
            submittedAt: null,
            submittedByTenantUserId: null,
            closedAt: null,
            closedByTenantUserId: null,
            deletedAt: null,
            ...row,
          };
          checkConstraints(full);
          state.records.push(full);
          returned.push({ ...full });
        } else {
          returned.push({ ...row });
        }
      }
      const p: any = Promise.resolve(returned);
      p.returning = async () => returned;
      p.onConflictDoNothing = () => p;
      return p;
    },
  };
  return ins;
}

const fakeDb: any = {
  select: (selection?: any) => makeQuery(selection),
  update: (t: unknown) => makeUpdate(t),
  insert: (t: unknown) => makeInsert(t),
  delete: (table: unknown) => {
    let where: unknown;
    const run = () => {
      if (table !== apiIdempotencyKeys || where === undefined) return [] as Row[];
      const removed = state.idem.filter((r) => matches(r, where));
      state.idem = state.idem.filter((r) => !matches(r, where));
      return removed;
    };
    const d: any = {
      where: (w: unknown) => {
        where = w;
        return d;
      },
      returning: async () => run(),
      then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
      catch: (rej: any) => Promise.resolve(run()).catch(rej),
    };
    return d;
  },
  transaction: async (fn: (tx: unknown) => unknown) => fn(fakeDb),
};

mock.module("./db", () => ({
  getDb: () => fakeDb,
  getAdminDb: () => fakeDb,
  withTenantDb: async (_tenantId: string, fn: (tx: unknown) => unknown) => fn(fakeDb),
  checkCentralDb: async () => ({ ok: true }),
}));

const { Hono } = await import("hono");
const { entityRoutes } = await import("../routes/v1/entity");
const { pickerRoutes } = await import("../routes/v1/picker");
const app = new Hono();
app.route("/v1/picker-options", pickerRoutes); // SEBELUM generik (pola app.ts)
app.route("/v1", entityRoutes);

function cookieFor(role: string, scope: string, userId = ADMIN_USER_ID): string {
  return createSsoSessionCookie({
    userId,
    supabaseSub: `sub-${userId}`,
    email: "admin-uji@example.test",
    name: "Admin Uji",
    role,
    scope,
  }).split(";")[0] as string;
}

const ADMIN_COOKIE = cookieFor("admin", "HSE");
const NON_HSE_COOKIE = cookieFor("admin", "KEUANGAN", "user-nonhse-1");
const ORIGIN = "http://localhost:4000";

async function req(
  method: string,
  path: string,
  body?: Record<string, unknown>,
  cookie: string | null = ADMIN_COOKIE,
  origin = ORIGIN,
  bearer?: string,
  idempotencyKey?: string,
) {
  const headers: Record<string, string> = {};
  if (origin) headers.origin = origin;
  if (cookie) headers.cookie = cookie;
  if (bearer) headers.authorization = `Bearer ${bearer}`;
  if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await app.request(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return {
    status: res.status,
    replayed: res.headers.get("Idempotency-Replayed"),
    json: (await res.json().catch(() => null)) as any,
  };
}

const patchInspection = (
  body: Record<string, unknown>,
  cookie: string | null = ADMIN_COOKIE,
  id: string = INSPECTION_ID,
  origin = ORIGIN,
) => req("PATCH", `/v1/inspections/${id}`, body, cookie, origin);

const postInspection = (body: Record<string, unknown>, cookie: string | null = ADMIN_COOKIE) =>
  req("POST", "/v1/inspections", body, cookie);

const current = () => state.records.find((r) => r.id === INSPECTION_ID) ?? null;

describe("PATCH /v1/inspections/:id — state machine SA-0034 (mock app.request)", () => {
  test("P1: draft → in_progress → 200 + submitted* tetap null + 1 audit status_change", async () => {
    resetInspection("draft");
    const r = await patchInspection({ status: "in_progress" });
    expect(r.status).toBe(200);
    expect(r.json.data.status).toBe("in_progress");
    expect(r.json.data.submittedAt).toBeNull();
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]!.action).toBe("status_change");
    expect(state.audits[0]!.entityType).toBe("inspection_record");
    expect(state.audits[0]!.before).toEqual({ status: "draft" });
    expect(state.audits[0]!.after).toEqual({ status: "in_progress" });
  });

  test("P2: in_progress → submitted → 200 + submittedAt/By terisi + 1 audit", async () => {
    resetInspection("in_progress");
    const r = await patchInspection({ status: "submitted" });
    expect(r.status).toBe(200);
    expect(r.json.data.status).toBe("submitted");
    expect(r.json.data.submittedAt).toBeTruthy();
    expect(r.json.data.submittedByTenantUserId).toBe(TENANT_USER_ID);
    expect(r.json.data.closedAt).toBeNull();
    expect(state.audits).toHaveLength(1);
  });

  test("P3/P4/P5/P6: lock → close → buka lagi → unlock (rantai lengkap D1)", async () => {
    resetInspection("submitted");

    let r = await patchInspection({ locked: true });
    expect(r.status).toBe(200);
    expect(r.json.data.locked).toBe(true);
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]!.action).toBe("lock");

    r = await patchInspection({ status: "closed" });
    expect(r.status).toBe(200);
    expect(r.json.data.status).toBe("closed");
    expect(r.json.data.locked).toBe(true);
    expect(r.json.data.closedAt).toBeTruthy();
    expect(r.json.data.closedByTenantUserId).toBe(TENANT_USER_ID);
    expect(state.audits).toHaveLength(2);
    expect(state.audits[1]!.action).toBe("status_change");

    r = await patchInspection({ status: "in_progress" }); // D1 buka lagi
    expect(r.status).toBe(200);
    expect(r.json.data.status).toBe("in_progress");
    expect(r.json.data.locked).toBe(true); // locked TETAP
    expect(r.json.data.closedAt).toBeNull();
    expect(r.json.data.closedByTenantUserId).toBeNull();
    expect(r.json.data.submittedAt).toBeTruthy(); // submitted* TETAP
    expect(state.audits).toHaveLength(3);

    r = await patchInspection({ locked: false });
    expect(r.status).toBe(200);
    expect(r.json.data.locked).toBe(false);
    expect(state.audits).toHaveLength(4);
    expect(state.audits[3]!.action).toBe("unlock");
  });

  test("P7/P8: no-op status sama & lock sama tanpa audit", async () => {
    resetInspection("draft");
    let r = await patchInspection({ status: "draft" });
    expect(r.status).toBe(200);
    expect(state.audits).toHaveLength(0);

    r = await patchInspection({ locked: true });
    expect(r.status).toBe(200);
    r = await patchInspection({ locked: true });
    expect(r.status).toBe(200);
    expect(state.audits).toHaveLength(1); // hanya lock pertama
  });

  test("P9: transisi sah + konten bersamaan saat belum locked", async () => {
    resetInspection("draft");
    const r = await patchInspection({ status: "in_progress", notes: "Catatan lapangan" });
    expect(r.status).toBe(200);
    expect(r.json.data.notes).toBe("Catatan lapangan");
    expect(state.audits).toHaveLength(1);
  });

  test("P10: dua PATCH paralel target sama → 200 dua, tepat 1 audit (CAS + re-read)", async () => {
    resetInspection("draft");
    const [a, b] = await Promise.all([
      patchInspection({ status: "in_progress" }),
      patchInspection({ status: "in_progress" }),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(state.audits).toHaveLength(1);
  });

  test("P10b: CAS gagal karena state aktual berbeda → 409 invalid_transition dari state aktual", async () => {
    resetInspection("draft");
    state.casFailNext = true;
    current()!.status = "submitted"; // request lain lebih dulu
    const r = await patchInspection({ status: "in_progress" });
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe("invalid_transition");
    expect(r.json.error.details.from).toBe("submitted");
    expect(state.audits).toHaveLength(0);
  });

  test("P13: PATCH konten tanpa status/lock (belum locked) → 200 generik, 0 audit", async () => {
    resetInspection("draft");
    const r = await patchInspection({ notes: "Catatan biasa" });
    expect(r.status).toBe(200);
    expect(r.json.data.notes).toBe("Catatan biasa");
    expect(state.audits).toHaveLength(0);
  });

  test("N1: 8 pasangan ilegal → 409 invalid_transition + details.allowed, 0 audit", async () => {
    let checked = 0;
    for (const from of STATUSES) {
      for (const to of STATUSES) {
        if (to === from || ALLOWED[from]!.includes(to)) continue;
        checked += 1;
        resetInspection(from);
        const r = await patchInspection({ status: to });
        expect(r.status).toBe(409);
        expect(r.json.error.code).toBe("invalid_transition");
        expect(r.json.error.details.from).toBe(from);
        expect(r.json.error.details.to).toBe(to);
        expect(r.json.error.details.allowed).toEqual(ALLOWED[from]);
        expect(current()?.status).toBe(from);
        expect(state.audits).toHaveLength(0);
      }
    }
    expect(checked).toBe(8);
  });

  test("N2: submitted → closed tanpa lock → 409 locked_required (bukan 500)", async () => {
    resetInspection("submitted", { locked: false });
    const r = await patchInspection({ status: "closed" });
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe("locked_required");
    expect(r.json.error.details).toEqual({ reason: "not_locked", locked: false });
    expect(current()?.status).toBe("submitted");
    expect(state.audits).toHaveLength(0);
  });

  test("N3/N4: konten & transisi+konten saat locked → 409 locked locked_content", async () => {
    resetInspection("submitted", { locked: true });
    let r = await patchInspection({ notes: "Rahasia" });
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe("locked");
    expect(r.json.error.details.reason).toBe("locked_content");
    expect(current()?.notes).toBeNull();
    expect(state.audits).toHaveLength(0);

    r = await patchInspection({ status: "closed", notes: "Rahasia" });
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe("locked");
    expect(r.json.error.details.reason).toBe("locked_content");
    expect(current()?.status).toBe("submitted");
    expect(state.audits).toHaveLength(0);
  });

  test("N5: unlock saat closed → 409 locked reason=closed", async () => {
    resetInspection("closed", { locked: true });
    const r = await patchInspection({ locked: false });
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe("locked");
    expect(r.json.error.details.reason).toBe("closed");
    expect(current()?.locked).toBe(true);
    expect(state.audits).toHaveLength(0);
  });

  test("N6: status + locked dalam satu PATCH → 400 fields:[locked]", async () => {
    resetInspection("submitted", { locked: false });
    const r = await patchInspection({ status: "closed", locked: true });
    expect(r.status).toBe(400);
    expect(r.json.error.code).toBe("invalid_request");
    expect(r.json.error.details.fields).toEqual(["locked"]);
    expect(current()?.status).toBe("submitted");
    expect(state.audits).toHaveLength(0);
  });

  test("N7/N8: field server-managed & status di luar enum → 400", async () => {
    resetInspection("draft");
    let r = await patchInspection({ submittedAt: "2026-01-01T00:00:00.000Z" });
    expect(r.status).toBe(400);
    expect(r.json.error.details.fields).toEqual(["submittedAt"]);
    r = await patchInspection({ closedByTenantUserId: TENANT_USER_ID });
    expect(r.status).toBe(400);
    expect(r.json.error.details.fields).toEqual(["closedByTenantUserId"]);
    r = await patchInspection({ status: "foo" });
    expect(r.status).toBe(400);
    expect(state.audits).toHaveLength(0);
  });

  test("N9/N10/N11: id bukan uuid 400, uuid acak 404, soft-deleted 404", async () => {
    resetInspection("draft");
    expect((await patchInspection({ status: "in_progress" }, ADMIN_COOKIE, "bukan-uuid")).status).toBe(400);
    expect((await patchInspection({ status: "in_progress" }, ADMIN_COOKIE, OTHER_ID)).status).toBe(404);
    resetInspection("draft", { deletedAt: new Date() });
    expect((await patchInspection({ status: "in_progress" })).status).toBe(404);
  });

  test("N12/N13/N14/N15: anon 401, non-HSE 403, API-key tanpa manage 403, CSRF 403", async () => {
    resetInspection("draft");
    expect((await patchInspection({ status: "in_progress" }, null)).status).toBe(401);
    expect((await patchInspection({ status: "in_progress" }, NON_HSE_COOKIE)).status).toBe(403);
    expect((await req("PATCH", `/v1/inspections/${INSPECTION_ID}`, { status: "in_progress" }, null, ORIGIN, API_TOKEN_NO_PERM)).status).toBe(403);
    expect((await patchInspection({ status: "in_progress" }, ADMIN_COOKIE, INSPECTION_ID, "https://origin.asing.test")).status).toBe(403);
    expect(current()?.status).toBe("draft");
    expect(state.audits).toHaveLength(0);
  });

  test("N21: PATCH reference duplikat milik record lain → 409 conflict fields:[reference] (23505)", async () => {
    resetInspection("draft");
    state.records.push({ ...current()!, id: OTHER_ID, reference: "INS-2026-BBBBBBBB" });
    const r = await patchInspection({ reference: "INS-2026-BBBBBBBB" });
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe("conflict");
    expect(r.json.error.details.fields).toEqual(["reference"]);
    expect(current()?.reference).toBe("INS-2026-AAAAAAAA");
  });

  test("N22: audit P1–P13 tanpa PII / notes / locationOnSite", async () => {
    resetInspection("draft");
    await patchInspection({ status: "in_progress", notes: "Catatan rahasia", locationOnSite: "Zona A-7" });
    await patchInspection({ locked: true });
    await patchInspection({ status: "submitted" });
    const serialized = JSON.stringify(state.audits);
    expect(serialized).not.toContain("Catatan rahasia");
    expect(serialized).not.toContain("Zona A-7");
    expect(serialized).not.toContain("admin-uji@example.test");
    expect(serialized).not.toContain("Admin Uji");
    expect(serialized).not.toContain("actorIp");
    expect(serialized).not.toContain("actorUserAgent");
  });
});

describe("POST /v1/inspections — create server-generated reference (mock app.request)", () => {
  test("P11/P12: create tanpa/k dengan reference klien → 201 + reference server + status draft", async () => {
    state.records = [];
    state.audits = [];
    let r = await postInspection({ typeId: TYPE_ID, occurredAt: "2026-03-01T00:00:00.000Z" });
    expect(r.status).toBe(201);
    expect(/^INS-\d{4}-[0-9A-F]{8}$/.test(String(r.json.data.reference))).toBe(true);
    expect(r.json.data.status).toBe("draft");

    r = await postInspection({ typeId: TYPE_ID, occurredAt: "2026-03-01T00:00:00.000Z", reference: "INS-KLIEN-999" });
    expect(r.status).toBe(201);
    expect(/^INS-\d{4}-[0-9A-F]{8}$/.test(String(r.json.data.reference))).toBe(true);
    expect(r.json.data.reference).not.toBe("INS-KLIEN-999");
  });

  test("N16–N19: create tanpa typeId/occurredAt, status≠draft, field managed → 400 issues (bukan 500)", async () => {
    state.records = [];
    const valid = { typeId: TYPE_ID, occurredAt: "2026-03-01T00:00:00.000Z" };
    expect((await postInspection({ occurredAt: valid.occurredAt })).json.error.details.issues).toEqual(["typeId"]);
    expect((await postInspection({ typeId: TYPE_ID })).json.error.details.issues).toEqual(["occurredAt"]);
    expect((await postInspection({ ...valid, status: "submitted" })).json.error.details.issues).toEqual(["status"]);
    expect((await postInspection({ ...valid, closedAt: "2026-01-01T00:00:00.000Z" })).json.error.details.issues).toEqual(["closedAt"]);
    expect(state.records).toHaveLength(0);
  });

  test("N20: typeId tidak ada di tenant → 400 issues:[typeId] (bukan 500 FK)", async () => {
    state.records = [];
    const r = await postInspection({
      typeId: OTHER_ID,
      occurredAt: "2026-03-01T00:00:00.000Z",
    });
    expect(r.status).toBe(400);
    expect(r.json.error.details.issues).toEqual(["typeId"]);
    expect(state.records).toHaveLength(0);
  });

  test("P14: API-key + Idempotency-Key PATCH sah lalu replay → 200 dua, audit 1", async () => {
    resetInspection("draft");
    state.idem = [];
    const path = `/v1/inspections/${INSPECTION_ID}`;
    const body = { status: "in_progress" };
    const a = await req("PATCH", path, body, null, ORIGIN, API_TOKEN, "idem-step4-1");
    const b = await req("PATCH", path, body, null, ORIGIN, API_TOKEN, "idem-step4-1");
    expect(a.status).toBe(200);
    expect(a.replayed).toBe("false");
    expect(b.status).toBe(200);
    expect(b.replayed).toBe("true");
    expect(state.audits).toHaveLength(1);
  });

  test("S1 mirrors: API-key tenant A → inspeksi tenant B → 404", async () => {
    resetInspection("draft", { tenantId: OTHER_TENANT_ID });
    state.idem = [];
    const r = await req("PATCH", `/v1/inspections/${INSPECTION_ID}`, { status: "in_progress" }, null, ORIGIN, API_TOKEN, "idem-step4-2");
    expect(r.status).toBe(404);
    expect(current()?.status).toBe("draft");
  });
});

describe("Fase B (D6) — picker inspection-types + create dari form", () => {
  test("B1: picker tenant-scoped, hanya jenis tenant sendiri (tenant lain tidak bocor)", async () => {
    resetInspection("draft");
    state.types = [
      { id: TYPE_ID, tenantId: TENANT_ID, name: "Inspeksi harian", deletedAt: null },
      { id: OTHER_ID, tenantId: OTHER_TENANT_ID, name: "Jenis tenant lain", deletedAt: null },
      { id: "44444444-4444-4444-8444-444444444444", tenantId: TENANT_ID, name: "Dihapus", deletedAt: new Date() },
    ];
    const r = await req("GET", "/v1/picker-options?lookup=inspection-types");
    expect(r.status).toBe(200);
    expect(r.json.options).toEqual([{ value: TYPE_ID, label: "Inspeksi harian" }]);
    expect(JSON.stringify(r.json)).not.toContain("Jenis tenant lain");
    expect(JSON.stringify(r.json)).not.toContain("Dihapus");

    const q = await req("GET", "/v1/picker-options?lookup=inspection-types&query=harian");
    expect(q.status).toBe(200);
    expect(q.json.options).toEqual([{ value: TYPE_ID, label: "Inspeksi harian" }]);

    const empty = await req("GET", "/v1/picker-options?lookup=inspection-types&query=tidakada");
    expect(empty.json.options).toEqual([]);
  });

  test("B2: create dari form (typeId terpilih + occurredAt) → 201 draft + reference server", async () => {
    state.records = [];
    state.audits = [];
    const r = await postInspection({
      typeId: TYPE_ID,
      occurredAt: "2026-03-01T09:30",
      locationOnSite: "Zona A",
    });
    expect(r.status).toBe(201);
    expect(r.json.data.status).toBe("draft");
    expect(r.json.data.typeId).toBe(TYPE_ID);
    expect(/^INS-\d{4}-[0-9A-F]{8}$/.test(String(r.json.data.reference))).toBe(true);
    expect(state.audits).toHaveLength(0);
  });
});
