/**
 * SA-HSE §55a A1 — regresi RLS untuk jalur `/v1/:entity` dengan DB palsu yang
 * BENAR-BENAR meniru FORCE RLS role `hse_app`:
 *
 *  - `withTenantDb` menjalankan `set_config('app.tenant_id', ..., true)` di
 *    dalam transaksi yang sama dengan query (bukan mock `fn(fakeDb)` polos).
 *  - select/update/insert/delete mengembalikan 0 baris bila GUC belum diset
 *    (persis seperti Postgres FORCE RLS tanpa `app.tenant_id`).
 *  - `getAdminDb()` = BYPASSRLS: dipakai HANYA untuk mapping tenant sesi
 *    (`tenantIdFor`) & lookup API-key, bukan data bisnis.
 *
 * Skenario inti: 2 insiden tenant sendiri (termasuk INC-2026-11159EA4) tetap
 * terbaca admin, insiden tenant lain tak muncul/detail 404, tenant tak
 * ter-map fail-closed, regresi PATCH/CAPA/HIRA/DELETE, API-key hanya tenant
 * miliknya. Jalankan: `bun test apps/be-hono/src/lib/entity-rls.test.ts`
 */
import { createHash, randomUUID } from "node:crypto";
import { describe, expect, mock, test } from "bun:test";
import { sql } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  apiIdempotencyKeys,
  apiKeys,
  auditLog,
  correctiveActions,
  hazidAssessmentSignatures,
  hazidAssessments,
  incidents,
  tenantUsers,
  tenants,
} from "@beaconhs/db/schema";
import { createSsoSessionCookie } from "./session";

// Env uji lokal (nilai palsu khusus test, BUKAN secret produksi).
process.env.APP_URL = "http://localhost:4000";
process.env.HSE_APP_SECRET = `test-${"x".repeat(48)}`;
process.env.SSO_AUTHORIZATION_URL = "https://sso.example.test/authorize";
process.env.SSO_TOKEN_URL = "https://sso.example.test/token";
process.env.SUPABASE_ANON_KEY = "test-anon-key-bukan-asli";

const TENANT_A = "22222222-2222-4222-8222-222222222222";
const TENANT_B = "33333333-3333-4333-8333-333333333333";
const ADMIN_USER = "user-admin-rls";
const UNMAPPED_USER = "user-unmapped-rls";
const TU_A = "44444444-4444-4444-8444-444444444444";
const INC1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const INC2 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const INC3 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
const CAPA1 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const HAZ1 = "cccccccc-cccc-4ccc-8ccc-ccccccccccc1";
const API_KEY_ID = "dddddddd-dddd-4ddd-8ddd-ddddddddddd1";
const API_TOKEN = "bhs_live_rlskey123456789";

type Row = Record<string, any>;
type Ctx = { guc: string | null; bypass?: boolean };

const state: {
  incidents: Row[];
  correctiveActions: Row[];
  hazardAssessments: Row[];
  hazidSignatures: Row[];
  tenantUsers: Row[];
  tenants: Row[];
  apiKeys: Row[];
  apiIdempotencyKeys: Row[];
  audits: Row[];
} = {
  incidents: [],
  correctiveActions: [],
  hazardAssessments: [],
  hazidSignatures: [],
  tenantUsers: [],
  tenants: [],
  apiKeys: [],
  apiIdempotencyKeys: [],
  audits: [],
};

const TABLES = new Map<any, keyof typeof state>([
  [incidents, "incidents"],
  [correctiveActions, "correctiveActions"],
  [hazidAssessments, "hazardAssessments"],
  [hazidAssessmentSignatures, "hazidSignatures"],
  [tenantUsers, "tenantUsers"],
  [tenants, "tenants"],
  [apiKeys, "apiKeys"],
  [apiIdempotencyKeys, "apiIdempotencyKeys"],
  [auditLog, "audits"],
]);

/** Jejak urutan operasi — dipakai test membuktikan GUC mendahului query. */
const events: string[] = [];

function reset() {
  events.length = 0;
  state.tenantUsers = [
    { id: TU_A, tenantId: TENANT_A, userId: ADMIN_USER, status: "active", removedAt: null },
  ];
  state.tenants = [
    { id: TENANT_A, status: "active" },
    { id: TENANT_B, status: "active" },
  ];
  state.apiKeys = [
    {
      id: API_KEY_ID,
      keyHash: createHash("sha256").update(API_TOKEN).digest("hex"),
      tenantId: TENANT_B,
      permissions: ["incidents.read.all"],
      builderTemplateIds: [],
      revokedAt: null,
      expiresAt: null,
      lastUsedAt: null,
    },
  ];
  state.incidents = [
    {
      id: INC1,
      tenantId: TENANT_A,
      reference: "INC-2026-11159EA4",
      title: "Insiden tenant A — temuan §55a",
      description: null,
      status: "reported",
      locked: false,
      inProgress: true,
      closedAt: null,
      closedByTenantUserId: null,
      deletedAt: null,
    },
    {
      id: INC2,
      tenantId: TENANT_A,
      reference: "INC-2026-A2",
      title: "Insiden tenant A kedua",
      description: null,
      status: "reported",
      locked: false,
      inProgress: true,
      closedAt: null,
      closedByTenantUserId: null,
      deletedAt: null,
    },
    {
      id: INC3,
      tenantId: TENANT_B,
      reference: "INC-2026-OTHER",
      title: "Insiden tenant lain",
      description: null,
      status: "reported",
      locked: false,
      inProgress: true,
      closedAt: null,
      closedByTenantUserId: null,
      deletedAt: null,
    },
  ];
  state.correctiveActions = [
    {
      id: CAPA1,
      tenantId: TENANT_A,
      reference: "CA-RLS-1",
      title: "CAPA tenant A",
      status: "open",
      verificationRequired: false,
      ownerTenantUserId: TU_A,
      deletedAt: null,
    },
  ];
  state.hazardAssessments = [
    {
      id: HAZ1,
      tenantId: TENANT_A,
      reference: "HIRA-RLS-1",
      reviewStatus: "pending",
      signingRevision: 3,
      signingFrozenAt: new Date("2026-01-01T00:00:00.000Z"),
      locked: false,
      deletedAt: null,
    },
  ];
  state.hazidSignatures = [
    {
      id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1",
      tenantId: TENANT_A,
      assessmentId: HAZ1,
      revision: 3,
      signatureAttachmentId: "ffffffff-ffff-4fff-8fff-fffffffffff1",
    },
  ];
  state.apiIdempotencyKeys = [];
  state.audits = [];
}

/** Kumpulkan semua nilai parameter dari kondisi drizzle (chunk `.value`). */
function condValues(cond: unknown): unknown[] {
  const out: unknown[] = [];
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if ("value" in node && !("queryChunks" in node)) {
      out.push(node.value);
      return;
    }
    if (Array.isArray(node.queryChunks)) node.queryChunks.forEach(walk);
  };
  walk(cond);
  return out;
}

/**
 * SA-0033 P3 — kenali predikat SQL `status=active` pada mock: pending +
 * locked=false + frozen IS NULL + deleted IS NULL, tanpa `in_progress`
 * (milik `draft`). Meniru `hazidStatusFilter("active", ...)`.
 */
function isActiveWhere(where: unknown): boolean {
  try {
    const sql = String(
      (where as any)?.toQuery?.({
        escapeName: (n: any) => (typeof n === "string" ? n : String(n?.name ?? n)),
        escapeParam: (_p: unknown, i: number) => `$${i}`,
        escapeString: (s: string) => `'${s}'`,
        casing: (dialect as any).casing,
      })?.sql ?? "",
    );
    return (
      /locked\s*=\s*\$/.test(sql) &&
      /signing_frozen_at"?\s+is\s+null/.test(sql) &&
      !/\bin_progress\b/.test(sql)
    );
  } catch {
    return false;
  }
}

/** Evaluasi WHERE sederhana: tiap param harus cocok dengan field baris. */
function matches(where: unknown, row: Row): boolean {
  if (!where) return true;
  if (row.deletedAt) return false; // semua query registry memakai deletedFilter
  for (const value of condValues(where)) {
    if (typeof value !== "string") continue;
    if (value.startsWith("%") && value.endsWith("%")) {
      const term = value.slice(1, -1).toLowerCase();
      const hit = Object.values(row).some(
        (v) => typeof v === "string" && v.toLowerCase().includes(term),
      );
      if (!hit) return false;
      continue;
    }
    const hit = Object.values(row).some((v) => String(v) === value);
    if (!hit) return false;
  }
  if (
    isActiveWhere(where) &&
    (row.reviewStatus !== "pending" || row.locked === true || Boolean(row.signingFrozenAt))
  ) {
    return false;
  }
  return true;
}

/** FORCE RLS: tanpa `app.tenant_id` (dan tanpa bypass) → nol baris. */
function rlsRows(key: keyof typeof state, ctx: Ctx | null): Row[] {
  const rows = state[key] ?? [];
  if (ctx?.bypass) return rows;
  if (!ctx?.guc) return [];
  return rows.filter((r) => r.tenantId === ctx.guc);
}

const dialect = new PgDialect();

function makeSelect(key: keyof typeof state | null, selection: unknown, ctx: Ctx | null) {
  let current = key;
  let where: unknown;
  let limit: number | undefined;
  let apiKeyJoin = false;
  const q: any = {
    from: (t: any) => {
      current = TABLES.get(t) ?? current;
      return q;
    },
    innerJoin: (t: any) => {
      apiKeyJoin = TABLES.get(t) === "tenants";
      return q;
    },
    where: (w: unknown) => {
      where = w;
      return q;
    },
    limit: (n: number) => {
      limit = n;
      return q;
    },
    offset: () => q,
    orderBy: () => q,
    for: () => q,
    then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    catch: (rej: any) => Promise.resolve(run()).catch(rej),
  };
  function run(): Row[] {
    const k = current ?? "incidents";
    events.push(`select:${k}`);
    let rows = rlsRows(k, ctx).filter((r) => matches(where, r));
    if (typeof limit === "number") rows = rows.slice(0, limit);
    if (selection && typeof selection === "object") {
      const sel = selection as Record<string, unknown>;
      if ("c" in sel) return [{ c: rows.length }];
      if (k === "apiKeys" && apiKeyJoin && "key" in sel) {
        const hash = condValues(where).find(
          (v) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v),
        );
        const keyRow = rows.find((r) => r.keyHash === hash);
        if (!keyRow) return [];
        const tenantRow = state.tenants.find((t) => t.id === keyRow.tenantId);
        return [{ key: keyRow, tenantStatus: tenantRow?.status ?? null }];
      }
      if ("signatureAttachmentId" in sel) {
        return rows.map((r) => ({ signatureAttachmentId: r.signatureAttachmentId }));
      }
      if ("tenantId" in sel) return rows.map((r) => ({ tenantId: r.tenantId }));
      if ("id" in sel) return rows.map((r) => ({ id: r.id }));
    }
    return rows.map((r) => ({ ...r }));
  }
  return q;
}

function makeUpdate(key: keyof typeof state, ctx: Ctx | null) {
  let values: Row = {};
  let where: unknown;
  const result: Row[] = [];
  const u: any = {
    set: (v: Row) => {
      values = v;
      return u;
    },
    where: (w: unknown) => {
      where = w;
      return u;
    },
    returning: (selection?: unknown) => {
      events.push(`update:${key}`);
      if (!ctx?.guc && !ctx?.bypass) return [];
      const rows = rlsRows(key, ctx).filter((r) => matches(where, r));
      for (const row of rows) {
        Object.assign(row, values);
        result.push(
          selection && typeof selection === "object" && "id" in selection
            ? { id: row.id }
            : { ...row },
        );
      }
      return result;
    },
    then: (res: any, rej: any) => Promise.resolve(result).then(res, rej),
    catch: (rej: any) => Promise.resolve(result).catch(rej),
  };
  return u;
}

function makeInsert(key: keyof typeof state, ctx: Ctx | null) {
  const ins: any = {
    values: (v: Row) => {
      events.push(`insert:${key}`);
      if (!ctx?.guc && !ctx?.bypass) {
        const blocked: any = Promise.resolve([] as Row[]);
        blocked.returning = async () => [];
        blocked.onConflictDoNothing = () => blocked;
        return blocked;
      }
      const row = { id: v.id ?? randomUUID(), ...v };
      state[key].push(row); // INSERT dijalankan saat `.values()` (di-await caller)
      const p: any = Promise.resolve([{ ...row }]);
      p.returning = async () => [{ ...row }];
      p.onConflictDoNothing = () => p;
      return p;
    },
  };
  return ins;
}

function makeDelete(key: keyof typeof state, ctx: Ctx | null) {
  let where: unknown;
  const d: any = {
    where: (w: unknown) => {
      where = w;
      return d;
    },
    returning: () => {
      events.push(`delete:${key}`);
      if (!ctx?.guc && !ctx?.bypass) return [];
      const doomed = rlsRows(key, ctx).filter((r) => matches(where, r));
      for (const row of doomed) {
        const i = state[key].indexOf(row);
        if (i >= 0) state[key].splice(i, 1);
      }
      return doomed.map((r) => ({ id: r.id }));
    },
    then: (res: any, rej: any) => Promise.resolve([]).then(res, rej),
    catch: (rej: any) => Promise.resolve([]).catch(rej),
  };
  return d;
}

function makeDb(ctx: Ctx) {
  const db: any = {
    select: (selection?: unknown) => makeSelect(null, selection, ctx),
    update: (t: any) => makeUpdate(TABLES.get(t) ?? "incidents", ctx),
    insert: (t: any) => makeInsert(TABLES.get(t) ?? "audits", ctx),
    delete: (t: any) => makeDelete(TABLES.get(t) ?? "incidents", ctx),
    execute: async (query: unknown) => {
      const rendered = dialect.sqlToQuery(query as never);
      if (rendered.sql.includes("set_config('app.tenant_id'")) {
        ctx.guc = String(rendered.params[0]);
        events.push(`set_config:${ctx.guc}`);
      }
      return [];
    },
    transaction: async (fn: (tx: any) => Promise<unknown>) => {
      const txCtx: Ctx = { guc: null };
      const tx = makeDb(txCtx);
      events.push("begin");
      try {
        const out = await fn(tx);
        events.push("commit");
        return out;
      } catch (err) {
        events.push("rollback");
        throw err;
      }
    },
  };
  return db;
}

const db = makeDb({ guc: null });
// BYPASSRLS — HANYA identitas/mapping sesi & API-key (bukan data bisnis).
const adminDb = makeDb({ guc: null, bypass: true });

mock.module("./db", () => ({
  getDb: () => db,
  getAdminDb: () => adminDb,
  // Implementasi ASLI withTenantDb: SET LOCAL GUC di transaksi yang sama.
  withTenantDb: async (
    tenantId: string,
    fn: (tx: any) => Promise<unknown>,
    database: any = db,
  ) =>
    database.transaction(async (tx: any) => {
      await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
      return fn(tx);
    }),
  checkCentralDb: async () => ({ ok: true }),
}));

const { Hono } = await import("hono");
const { entityRoutes } = await import("../routes/v1/entity");
const app = new Hono();
app.route("/v1", entityRoutes);

function cookieFor(userId: string, role = "admin", scope = "HSE"): string {
  return createSsoSessionCookie({
    userId,
    supabaseSub: `sub-${userId}`,
    email: `${userId}@example.test`,
    name: "Admin RLS",
    role,
    scope,
  }).split(";")[0] as string;
}
const ADMIN_COOKIE = cookieFor(ADMIN_USER);
const UNMAPPED_COOKIE = cookieFor(UNMAPPED_USER);
const GENERAL_COOKIE = cookieFor("user-general-rls", "user", "UMUM");

async function req(
  method: "GET" | "PATCH" | "DELETE",
  path: string,
  opts: { cookie?: string; apiKey?: string; body?: Record<string, unknown> } = {},
) {
  const headers: Record<string, string> = { origin: "http://localhost:4000" };
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.apiKey) headers.authorization = `Bearer ${opts.apiKey}`;
  if (opts.body) headers["content-type"] = "application/json";
  const res = await app.request(path, {
    method,
    headers,
    ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
  });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}

describe("§55a A1 — RLS /v1/:entity dengan FORCE RLS hse_app", () => {
  test("list admin 200: 2 insiden tenant sendiri termasuk INC-2026-11159EA4; GUC sebelum query", async () => {
    reset();
    const r = await req("GET", "/v1/incidents", { cookie: ADMIN_COOKIE });
    expect(r.status).toBe(200);
    expect(r.json.data).toHaveLength(2);
    const refs = r.json.data.map((row: any) => row.reference);
    expect(refs).toContain("INC-2026-11159EA4");
    expect(refs).not.toContain("INC-2026-OTHER");

    const iSet = events.indexOf(`set_config:${TENANT_A}`);
    const iSelect = events.findIndex((e) => e === "select:incidents");
    expect(iSet).toBeGreaterThan(-1);
    expect(iSelect).toBeGreaterThan(iSet);
    expect(events.filter((e) => e === "begin")).toHaveLength(1);
    expect(events.at(-1)).toBe("commit");
  });

  test("filter status server-side aditif: ?status= menyaring baris & total, tenant tetap scoped", async () => {
    reset();
    state.incidents[1]!.status = "closed"; // INC2 → beda status dari INC1
    const all = await req("GET", "/v1/incidents", { cookie: ADMIN_COOKIE });
    expect(all.json.data).toHaveLength(2); // tanpa param → perilaku lama

    const reported = await req("GET", "/v1/incidents?status=reported", { cookie: ADMIN_COOKIE });
    expect(reported.status).toBe(200);
    expect(reported.json.data.map((row: any) => row.id)).toEqual([INC1]);
    expect(reported.json.total).toBe(1);

    const closed = await req("GET", "/v1/incidents?status=closed", { cookie: ADMIN_COOKIE });
    expect(closed.json.data.map((row: any) => row.id)).toEqual([INC2]);
    expect(closed.json.data.map((row: any) => row.id)).not.toContain(INC3); // tenant lain tetap tak muncul

    const none = await req("GET", "/v1/incidents?status=tidak_ada", { cookie: ADMIN_COOKIE });
    expect(none.json.data).toEqual([]);
    expect(none.json.total).toBe(0);
  });

  test("SA-0033 P3/C-P4: admin HIRA `?status=active` + item `active` (A1 tidak dilonggarkan)", async () => {
    reset();
    // HAZ1 awalnya frozen → pending tapi TIDAK aktif (D33-8=A).
    const frozen = await req("GET", "/v1/hazard-assessments?status=active", { cookie: ADMIN_COOKIE });
    expect(frozen.status).toBe(200);
    expect(frozen.json.data).toHaveLength(0);

    // Unfrozen pending → aktif, dan item list menyertakan `active: boolean`.
    state.hazardAssessments[0]!.signingFrozenAt = null;
    const active = await req("GET", "/v1/hazard-assessments?status=active", { cookie: ADMIN_COOKIE });
    expect(active.json.data.map((row: any) => row.id)).toEqual([HAZ1]);
    expect(active.json.data[0].active).toBe(true);
    expect(active.json.data[0].state).toBe("pending");

    // Locked / approved → tidak aktif.
    state.hazardAssessments[0]!.locked = true;
    expect((await req("GET", "/v1/hazard-assessments?status=active", { cookie: ADMIN_COOKIE })).json.data).toHaveLength(0);
    state.hazardAssessments[0]!.locked = false;
    state.hazardAssessments[0]!.reviewStatus = "approved";
    expect((await req("GET", "/v1/hazard-assessments?status=active", { cookie: ADMIN_COOKIE })).json.data).toHaveLength(0);

    const all = await req("GET", "/v1/hazard-assessments", { cookie: ADMIN_COOKIE });
    expect(all.json.data[0].active).toBe(false); // approved → tidak aktif
    // A1 tetap admin-only: non-admin tidak bisa membaca list HIRA.
    expect((await req("GET", "/v1/hazard-assessments?status=active", { cookie: GENERAL_COOKIE })).status).toBe(403);
  });

  test("detail admin 200; baris tenant lain tak muncul & detail 404", async () => {
    reset();
    const own = await req("GET", `/v1/incidents/${INC1}`, { cookie: ADMIN_COOKIE });
    expect(own.status).toBe(200);
    expect(own.json.data.reference).toBe("INC-2026-11159EA4");
    // Field aditif pelapor: insiden tanpa reportedByTenantUserId → null
    // (FE menampilkan "Admin HSE"), tanpa field sensitif apa pun.
    expect(own.json.data.reportedByName).toBeNull();
    expect(own.json.data.reportedByEmail).toBeNull();
    expect(own.json.data.supabaseSub).toBeUndefined();

    const list = await req("GET", "/v1/incidents", { cookie: ADMIN_COOKIE });
    expect(list.json.data.map((row: any) => row.id)).not.toContain(INC3);

    const other = await req("GET", `/v1/incidents/${INC3}`, { cookie: ADMIN_COOKIE });
    expect(other.status).toBe(404);
    expect(other.json.error.code).toBe("not_found");
  });

  test("fail-closed bila tenantIdFor null: list kosong, detail 404, write 403 tanpa query", async () => {
    reset();
    const list = await req("GET", "/v1/incidents", { cookie: UNMAPPED_COOKIE });
    expect(list.status).toBe(200);
    expect(list.json.data).toEqual([]);
    expect(list.json.total).toBe(0);

    const detail = await req("GET", `/v1/incidents/${INC1}`, { cookie: UNMAPPED_COOKIE });
    expect(detail.status).toBe(404);

    const write = await req("PATCH", `/v1/incidents/${INC1}`, {
      cookie: UNMAPPED_COOKIE,
      body: { status: "under_investigation" },
    });
    expect(write.status).toBe(403);
    expect(write.json.error.code).toBe("forbidden");

    // Tidak ada transaksi/GUC yang dibuka untuk permintaan tenant-null.
    expect(events.filter((e) => e === "begin")).toHaveLength(0);
    expect(events.filter((e) => e.startsWith("set_config:"))).toHaveLength(0);
    expect(events.filter((e) => e.startsWith("update:") || e.startsWith("insert:"))).toHaveLength(0);
  });

  test("regresi PATCH insiden: 200 + tepat 1 audit, CAS & audit dalam 1 transaksi GUC", async () => {
    reset();
    const r = await req("PATCH", `/v1/incidents/${INC1}`, {
      cookie: ADMIN_COOKIE,
      body: { status: "under_investigation" },
    });
    expect(r.status).toBe(200);
    expect(r.json.data.status).toBe("under_investigation");
    expect(state.audits).toHaveLength(1);

    const iSet = events.indexOf(`set_config:${TENANT_A}`);
    const iUpdate = events.indexOf("update:incidents");
    const iAudit = events.indexOf("insert:audits");
    const iCommit = events.indexOf("commit");
    expect(iSet).toBeGreaterThan(-1);
    expect(iUpdate).toBeGreaterThan(iSet);
    expect(iAudit).toBeGreaterThan(iUpdate);
    expect(iCommit).toBeGreaterThan(iAudit);
    expect(events.filter((e) => e === "begin")).toHaveLength(1);
  });

  test("regresi PATCH CAPA + review HIRA: 200 + audit, GUC aktif di tx yang sama", async () => {
    reset();
    const capa = await req("PATCH", `/v1/corrective-actions/${CAPA1}`, {
      cookie: ADMIN_COOKIE,
      body: { status: "in_progress" },
    });
    expect(capa.status).toBe(200);
    expect(capa.json.data.status).toBe("in_progress");
    expect(state.audits).toHaveLength(1);
    expect(events.indexOf("insert:audits")).toBeGreaterThan(events.indexOf(`set_config:${TENANT_A}`));

    reset();
    const hazid = await req("PATCH", `/v1/hazard-assessments/${HAZ1}`, {
      cookie: ADMIN_COOKIE,
      body: { reviewStatus: "approved" },
    });
    expect(hazid.status).toBe(200);
    expect(hazid.json.data.reviewStatus).toBe("approved");
    expect(state.audits).toHaveLength(1);
    expect(events.indexOf("insert:audits")).toBeGreaterThan(events.indexOf(`set_config:${TENANT_A}`));
    expect(events.filter((e) => e === "begin")).toHaveLength(1);
  });

  test("regresi DELETE admin 200: soft-delete berjalan dengan GUC tenant", async () => {
    reset();
    const r = await req("DELETE", `/v1/incidents/${INC2}`, { cookie: ADMIN_COOKIE });
    expect(r.status).toBe(200);
    expect(r.json.data.deleted).toBe(true);
    expect(state.incidents.find((row) => row.id === INC2)?.deletedAt).toBeTruthy();
    expect(events.indexOf("update:incidents")).toBeGreaterThan(events.indexOf(`set_config:${TENANT_A}`));
  });

  test("API-key hanya melihat tenant miliknya (bukan tenant admin)", async () => {
    reset();
    const r = await req("GET", "/v1/incidents", { apiKey: API_TOKEN });
    expect(r.status).toBe(200);
    expect(r.json.data).toHaveLength(1);
    expect(r.json.data[0].reference).toBe("INC-2026-OTHER");
    expect(r.json.data.map((row: any) => row.reference)).not.toContain("INC-2026-11159EA4");
    expect(events).toContain(`set_config:${TENANT_B}`);
    expect(events).not.toContain(`set_config:${TENANT_A}`);
  });
});
