/**
 * SA-HSE-0026 Step 3 — integrasi HTTP mock `app.request` alur CAPA (tanpa DB
 * sungguhan): layer `./db` diganti DB palsu in-memory yang meniru rantai
 * query drizzle untuk `correctiveActions` + `tenantUsers` + `auditLog`
 * (select-by-id, CAS `status = from`, insert audit/reference).
 * D1 YA (8 edge, 12 ilegal). Verifier/owner 409 per SA §3/§4 (bukan 403);
 * close tanpa `ca.verify` 403 diuji di unit U8 (sesi uji selalu `["*"]`,
 * jalur API-key = manual staging per SA N16/N17).
 * Jalankan: `bun test apps/be-hono/src/lib/capa-transition.test.ts`
 */
import { describe, expect, mock, test } from "bun:test";
import { auditLog, correctiveActions, tenantUsers } from "@beaconhs/db/schema";
import { createSsoSessionCookie } from "./session";

// Env uji lokal (nilai palsu khusus test, BUKAN secret produksi).
process.env.APP_URL = "http://localhost:4000";
process.env.HSE_APP_SECRET = `test-${"x".repeat(48)}`;
process.env.SSO_AUTHORIZATION_URL = "https://sso.example.test/authorize";
process.env.SSO_TOKEN_URL = "https://sso.example.test/token";
process.env.SUPABASE_ANON_KEY = "test-anon-key-bukan-asli";

const CAPA_ID = "11111111-1111-4111-8111-111111111111";
const TENANT_ID = "22222222-2222-4222-8222-222222222222";
const TENANT_USER_ID = "33333333-3333-4333-8333-333333333333";
const OTHER_TENANT_USER_ID = "44444444-4444-4444-8444-444444444444";
const ADMIN_USER_ID = "user-admin-uji-1";

type Row = Record<string, any>;

const state: { capa: Row | null; audits: Row[] } = { capa: null, audits: [] };

function resetCapa(status: string, overrides: Row = {}) {
  const closed = status === "closed";
  state.capa = {
    id: CAPA_ID,
    tenantId: TENANT_ID,
    reference: "CA-TEST-1",
    title: "CAPA uji",
    description: "Deskripsi uji",
    status,
    ownerTenantUserId: null,
    verificationRequired: false,
    verificationNotes: closed ? "Catatan lama" : null,
    verifiedByTenantUserId: closed ? TENANT_USER_ID : null,
    verifiedAt: closed ? new Date("2026-01-01T00:00:00.000Z") : null,
    closedAt: closed ? new Date("2026-01-01T00:00:00.000Z") : null,
    locked: false,
    deletedAt: null,
    ...overrides,
  };
  state.audits = [];
}

/** Ekstrak nilai param dari kondisi drizzle (chunk `.value`) secara rekursif. */
function paramsOf(cond: unknown): unknown[] {
  const out: unknown[] = [];
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if ("value" in node && !("queryChunks" in node)) {
      if (Array.isArray(node.value)) out.push(...node.value);
      else out.push(node.value);
      return;
    }
    if (Array.isArray(node.queryChunks)) node.queryChunks.forEach(walk);
  };
  walk(cond);
  return out;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CA_STATUSES = ["open", "in_progress", "pending_verification", "closed", "cancelled"];

function capaVisible(where: unknown): boolean {
  if (!state.capa || state.capa.deletedAt) return false;
  const params = paramsOf(where).filter(
    (v): v is string => typeof v === "string" && UUID_RE.test(v),
  );
  return params.length === 0 || params.includes(state.capa.id);
}

function selectRows(table: unknown, where: unknown): Row[] {
  if (table === correctiveActions) {
    return state.capa && capaVisible(where) ? [{ ...state.capa }] : [];
  }
  if (table === tenantUsers) {
    // tenantIdFor + resolveActorTenantUserId: sesi admin uji → baris tetap.
    return paramsOf(where).includes(ADMIN_USER_ID)
      ? [{ id: TENANT_USER_ID, tenantId: TENANT_ID, userId: ADMIN_USER_ID }]
      : [];
  }
  return [];
}

function makeQuery(selection?: any) {
  let currentTable: unknown;
  let where: unknown;
  const q: any = {
    from: (t: unknown) => {
      currentTable = t;
      return q;
    },
    where: (w: unknown) => {
      where = w;
      return q;
    },
    limit: async (n?: number) => selectRows(currentTable, where).slice(0, n ?? 50),
    offset: () => q,
    then: (res: any, rej: any) => Promise.resolve(selectRows(currentTable, where)).then(res, rej),
    catch: (rej: any) => Promise.resolve(selectRows(currentTable, where)).catch(rej),
  };
  return q;
}

function applyUpdate(table: unknown, values: Row, where: unknown): Row[] {
  if (table !== correctiveActions || !state.capa || !capaVisible(where)) return [];
  const params = paramsOf(where);
  // CAS: bila kondisi memuat status asal, harus cocok dengan status sekarang.
  const casFrom = params.find(
    (v): v is string => typeof v === "string" && CA_STATUSES.includes(v),
  );
  if (casFrom !== undefined && casFrom !== state.capa.status) return [];
  Object.assign(state.capa, values);
  return [{ ...state.capa }];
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
      const inserted: Row[] = list.map((row) => {
        if (table === auditLog) {
          state.audits.push({ ...row });
          return { ...row };
        }
        if (table === correctiveActions) {
          const full: Row = {
            id: CAPA_ID,
            status: "open",
            verificationRequired: false,
            verificationNotes: null,
            verifiedByTenantUserId: null,
            verifiedAt: null,
            closedAt: null,
            locked: false,
            deletedAt: null,
            ...row,
          };
          state.capa = full;
          return { ...full };
        }
        return { ...row };
      });
      const p: any = Promise.resolve(inserted);
      p.returning = async () => inserted;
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
  delete: () => {
    const d: any = {
      where: () => d,
      returning: async () => [],
      then: (res: any, rej: any) => Promise.resolve([]).then(res, rej),
      catch: (rej: any) => Promise.resolve([]).catch(rej),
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

// App uji: Hono + route entitas yang sama dengan aplikasi asli (`/v1`).
const { Hono } = await import("hono");
const { entityRoutes } = await import("../routes/v1/entity");
const app = new Hono();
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
) {
  const headers: Record<string, string> = { origin };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  const res = await app.request(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}

const patchCapa = (
  body: Record<string, unknown>,
  cookie: string | null = ADMIN_COOKIE,
  id: string = CAPA_ID,
  origin = ORIGIN,
) => req("PATCH", `/v1/corrective-actions/${id}`, body, cookie, origin);

const postCapa = (body: Record<string, unknown>, cookie: string | null = ADMIN_COOKIE) =>
  req("POST", `/v1/corrective-actions`, body, cookie);

const ALLOWED: Record<string, string[]> = {
  open: ["in_progress", "cancelled"],
  in_progress: ["pending_verification", "cancelled"],
  pending_verification: ["closed", "in_progress", "cancelled"],
  closed: ["open"],
  cancelled: [],
};

describe("PATCH /v1/corrective-actions/:id — state machine SA-0026 (mock app.request)", () => {
  test("P1–P5 + D1: rantai 8 edge... tiap edge → 200 + side-effect + 1 audit per transisi", async () => {
    resetCapa("open");

    let r = await patchCapa({ status: "in_progress" }); // P1 open→in_progress
    expect(r.status).toBe(200);
    expect(r.json.data.status).toBe("in_progress");
    expect(state.audits).toHaveLength(1);

    r = await patchCapa({ status: "pending_verification" }); // P2
    expect(r.status).toBe(200);
    expect(state.audits).toHaveLength(2);

    r = await patchCapa({
      status: "in_progress", // D1 kembalikan hasil pemeriksaan
      verificationNotes: "Perbaiki lagi",
    });
    expect(r.status).toBe(200);
    expect(r.json.data.status).toBe("in_progress");
    expect(r.json.data.verificationNotes).toBe("Perbaiki lagi");
    expect(state.audits).toHaveLength(3);

    r = await patchCapa({ status: "pending_verification" });
    expect(r.status).toBe(200);
    expect(state.audits).toHaveLength(4);

    r = await patchCapa({ status: "closed" }); // P3 verificationRequired=false
    expect(r.status).toBe(200);
    expect(r.json.data.status).toBe("closed");
    expect(r.json.data.verifiedAt).toBeTruthy();
    expect(r.json.data.closedAt).toBeTruthy();
    expect(r.json.data.verifiedByTenantUserId).toBe(TENANT_USER_ID);
    expect(state.audits).toHaveLength(5);

    r = await patchCapa({ status: "open" }); // P4 buka lagi → reset
    expect(r.status).toBe(200);
    expect(r.json.data.status).toBe("open");
    expect(r.json.data.verifiedByTenantUserId).toBeNull();
    expect(r.json.data.verifiedAt).toBeNull();
    expect(r.json.data.closedAt).toBeNull();
    expect(r.json.data.verificationNotes).toBeNull();
    expect(state.audits).toHaveLength(6);

    r = await patchCapa({ status: "cancelled" }); // P5 open→cancelled
    expect(r.status).toBe(200);
    expect(r.json.data.status).toBe("cancelled");
    expect(state.audits).toHaveLength(7);

    // Edge cancelled tersisa: in_progress→cancelled + pending→cancelled.
    resetCapa("in_progress");
    r = await patchCapa({ status: "cancelled" });
    expect(r.status).toBe(200);
    expect(state.audits).toHaveLength(1);

    resetCapa("pending_verification");
    r = await patchCapa({ status: "cancelled" });
    expect(r.status).toBe(200);
    expect(state.audits).toHaveLength(1);
  });

  test("P6: status sama → 200 no-op tanpa audit (field lain tetap diterapkan)", async () => {
    resetCapa("in_progress");
    const r = await patchCapa({ status: "in_progress" });
    expect(r.status).toBe(200);
    expect(r.json.data.status).toBe("in_progress");
    expect(state.audits).toHaveLength(0);

    const r2 = await patchCapa({ status: "in_progress", title: "Judul baru" });
    expect(r2.status).toBe(200);
    expect(r2.json.data.title).toBe("Judul baru");
    expect(state.audits).toHaveLength(0);
  });

  test("P7: transisi sah + field lain berubah bersamaan", async () => {
    resetCapa("open");
    const r = await patchCapa({ status: "in_progress", title: "x" });
    expect(r.status).toBe(200);
    expect(r.json.data.status).toBe("in_progress");
    expect(r.json.data.title).toBe("x");
    expect(state.audits).toHaveLength(1);
  });

  test("P8: dua PATCH paralel target sama → keduanya 200, tepat 1 audit", async () => {
    resetCapa("open");
    const [a, b] = await Promise.all([
      patchCapa({ status: "in_progress" }),
      patchCapa({ status: "in_progress" }),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(state.audits).toHaveLength(1);
  });

  test("P11: verificationRequired + owner beda → close 200 verifier terisi", async () => {
    resetCapa("pending_verification", {
      verificationRequired: true,
      ownerTenantUserId: OTHER_TENANT_USER_ID,
    });
    const r = await patchCapa({ status: "closed" });
    expect(r.status).toBe(200);
    expect(r.json.data.verifiedByTenantUserId).toBe(TENANT_USER_ID);
    expect(r.json.data.verifiedAt).toBeTruthy();
    expect(state.audits).toHaveLength(1);
  });

  test("P12: PATCH field lain tanpa status → 200 jalur generik, tanpa audit", async () => {
    resetCapa("open");
    const r = await patchCapa({ title: "Hanya judul" });
    expect(r.status).toBe(200);
    expect(r.json.data.title).toBe("Hanya judul");
    expect(state.audits).toHaveLength(0);
  });

  test("P13: verificationNotes saat close tersimpan di kolom, TIDAK di audit; N18 audit tanpa PII", async () => {
    resetCapa("pending_verification");
    const r = await patchCapa({ status: "closed", verificationNotes: "Catatan rahasia pemeriksa" });
    expect(r.status).toBe(200);
    expect(r.json.data.verificationNotes).toBe("Catatan rahasia pemeriksa");
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]!.entityType).toBe("corrective_action");
    expect(state.audits[0]!.entityId).toBe(CAPA_ID);
    expect(state.audits[0]!.action).toBe("status_change");
    expect(state.audits[0]!.before).toEqual({ status: "pending_verification" });
    expect(state.audits[0]!.after).toEqual({ status: "closed" });
    const serialized = JSON.stringify(state.audits);
    expect(serialized).not.toContain("Catatan rahasia pemeriksa");
    expect(serialized).not.toContain("admin-uji@example.test");
    expect(serialized).not.toContain("Admin Uji");
    expect(serialized).not.toContain("actorIp");
    expect(serialized).not.toContain("actorUserAgent");
  });

  test("N1: 12 pasangan ilegal (D1 lolos) → 409 invalid_transition + details.allowed, 0 audit", async () => {
    let checked = 0;
    for (const from of CA_STATUSES) {
      for (const to of CA_STATUSES) {
        if (to === from || ALLOWED[from]!.includes(to)) continue;
        checked += 1;
        resetCapa(from);
        const r = await patchCapa({ status: to });
        expect(r.status).toBe(409);
        expect(r.json.error.code).toBe("invalid_transition");
        expect(r.json.error.details.from).toBe(from);
        expect(r.json.error.details.to).toBe(to);
        expect(r.json.error.details.allowed).toEqual(ALLOWED[from]);
        expect(state.capa?.status).toBe(from);
        expect(state.audits).toHaveLength(0);
      }
    }
    expect(checked).toBe(12);
  });

  test("N2: status di luar enum → 400", async () => {
    resetCapa("open");
    const r = await patchCapa({ status: "foo" });
    expect(r.status).toBe(400);
    expect(state.audits).toHaveLength(0);
  });

  test("N3/N4/N5: id bukan uuid → 400; uuid acak → 404; soft-deleted → 404", async () => {
    resetCapa("open");
    expect((await patchCapa({ status: "in_progress" }, ADMIN_COOKIE, "bukan-uuid")).status).toBe(400);
    expect(
      (await patchCapa({ status: "in_progress" }, ADMIN_COOKIE, "99999999-9999-4999-8999-999999999999")).status,
    ).toBe(404);
    if (state.capa) state.capa.deletedAt = new Date();
    expect((await patchCapa({ status: "in_progress" })).status).toBe(404);
    expect(state.audits).toHaveLength(0);
  });

  test("N6/N7/N8: non-HSE → 403; anon → 401; Origin asing → 403 (tanpa perubahan)", async () => {
    resetCapa("open");
    expect((await patchCapa({ status: "in_progress" }, NON_HSE_COOKIE)).status).toBe(403);
    expect(state.capa?.status).toBe("open");

    resetCapa("open");
    expect((await patchCapa({ status: "in_progress" }, null)).status).toBe(401);
    expect(state.capa?.status).toBe("open");

    resetCapa("open");
    const csrf = await patchCapa({ status: "in_progress" }, ADMIN_COOKIE, CAPA_ID, "https://evil.example");
    expect(csrf.status).toBe(403);
    expect(state.capa?.status).toBe("open");
    expect(state.audits).toHaveLength(0);
  });

  test("N9–N11: PATCH field server-managed → 400 {fields:[…]}", async () => {
    resetCapa("pending_verification");
    const by = await patchCapa({ verifiedByTenantUserId: TENANT_USER_ID });
    expect(by.status).toBe(400);
    expect(by.json.error.code).toBe("invalid_request");
    expect(by.json.error.details.fields).toEqual(["verifiedByTenantUserId"]);

    const at = await patchCapa({ verifiedAt: "2026-01-01T00:00:00.000Z" });
    expect(at.status).toBe(400);
    expect(at.json.error.details.fields).toEqual(["verifiedAt"]);

    const closedAt = await patchCapa({ closedAt: "2026-01-01T00:00:00.000Z" });
    expect(closedAt.status).toBe(400);
    expect(closedAt.json.error.details.fields).toEqual(["closedAt"]);
    expect(state.capa?.status).toBe("pending_verification");
    expect(state.audits).toHaveLength(0);
  });

  test("N15: verificationRequired + sesi close sebagai owner → 409 verifier_is_owner", async () => {
    resetCapa("pending_verification", {
      verificationRequired: true,
      ownerTenantUserId: TENANT_USER_ID,
    });
    const r = await patchCapa({ status: "closed" });
    expect(r.status).toBe(409);
    expect(r.json.error.code).toBe("verifier_is_owner");
    expect(r.json.error.details).toEqual({ reason: "owner_is_verifier" });
    expect(state.capa?.status).toBe("pending_verification");
    expect(state.audits).toHaveLength(0);
  });
});

describe("POST /v1/corrective-actions — kontrak create SA-0026 (mock app.request)", () => {
  test("P9: tanpa reference → 201 server generate CA-<tahun>-<8hex>", async () => {
    resetCapa("open");
    const r = await postCapa({ title: "CAPA baru" });
    expect(r.status).toBe(201);
    expect(/^CA-\d{4}-[0-9A-F]{8}$/.test(String(r.json.data.reference))).toBe(true);
    expect(r.json.data.title).toBe("CAPA baru");
    expect(r.json.data.tenantId).toBe(TENANT_ID);
  });

  test("P10: status open eksplisit → 201", async () => {
    resetCapa("open");
    const r = await postCapa({ title: "CAPA baru", status: "open" });
    expect(r.status).toBe(201);
    expect(r.json.data.status).toBe("open");
    expect(/^CA-\d{4}-[0-9A-F]{8}$/.test(String(r.json.data.reference))).toBe(true);
  });

  test("N12–N14: status≠open → 400 [status]; verifiedAt → 400 [verifiedAt]; tanpa title → 400 [title]", async () => {
    resetCapa("open");
    const st = await postCapa({ title: "x", status: "closed" });
    expect(st.status).toBe(400);
    expect(st.json.error.code).toBe("invalid_request");
    expect(st.json.error.details.issues).toEqual(["status"]);

    const managed = await postCapa({ title: "x", verifiedAt: "2026-01-01T00:00:00.000Z" });
    expect(managed.status).toBe(400);
    expect(managed.json.error.details.issues).toEqual(["verifiedAt"]);

    const noTitle = await postCapa({ description: "tanpa judul" });
    expect(noTitle.status).toBe(400);
    expect(noTitle.json.error.details.issues).toEqual(["title"]);
  });

  test("guard POST: non-HSE → 403; anon → 401", async () => {
    resetCapa("open");
    expect((await postCapa({ title: "x" }, NON_HSE_COOKIE)).status).toBe(403);
    expect((await postCapa({ title: "x" }, null)).status).toBe(401);
  });
});
