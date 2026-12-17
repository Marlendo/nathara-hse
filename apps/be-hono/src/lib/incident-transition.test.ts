/**
 * SA-HSE-0024 Step 1 — integrasi HTTP mock `app.request` untuk PATCH status
 * insiden (tanpa DB sungguhan): layer `./db` diganti DB palsu in-memory yang
 * meniru rantai query drizzle yang dipakai `entity-registry`/`idempotency`
 * (select-by-id, CAS `status = from`, insert audit, select tenantUser).
 * Jalankan: `bun test apps/be-hono/src/lib/incident-transition.test.ts`
 */
import { describe, expect, mock, test } from "bun:test";
import { auditLog, incidents, tenantUsers } from "@beaconhs/db/schema";
import { createSsoSessionCookie } from "./session";

// Env uji lokal (nilai palsu khusus test, BUKAN secret produksi).
process.env.APP_URL = "http://localhost:4000";
process.env.HSE_APP_SECRET = `test-${"x".repeat(48)}`;
process.env.SSO_AUTHORIZATION_URL = "https://sso.example.test/authorize";
process.env.SSO_TOKEN_URL = "https://sso.example.test/token";
process.env.SUPABASE_ANON_KEY = "test-anon-key-bukan-asli";

const INCIDENT_ID = "11111111-1111-4111-8111-111111111111";
const TENANT_ID = "22222222-2222-4222-8222-222222222222";
const TENANT_USER_ID = "33333333-3333-4333-8333-333333333333";
const ADMIN_USER_ID = "user-admin-uji-1";

type Row = Record<string, any>;

const state: { incident: Row | null; audits: Row[] } = { incident: null, audits: [] };

function resetIncident(status: string) {
  state.incident = {
    id: INCIDENT_ID,
    tenantId: TENANT_ID,
    reference: "INC-TEST-1",
    title: "Insiden uji",
    status,
    locked: status === "closed",
    inProgress: status !== "closed",
    closedAt: status === "closed" ? new Date("2026-01-01T00:00:00.000Z") : null,
    closedByTenantUserId: status === "closed" ? TENANT_USER_ID : null,
    deletedAt: null,
  };
  state.audits = [];
}

/** Ekstrak nilai param dari kondisi drizzle (chunk `.value`) secara rekursif. */
function paramsOf(cond: unknown): unknown[] {
  const out: unknown[] = [];
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    if ("value" in node && !("queryChunks" in node)) {
      out.push(node.value);
      return;
    }
    const chunks = node.queryChunks;
    if (Array.isArray(chunks)) chunks.forEach(walk);
  };
  walk(cond);
  return out;
}

function incidentVisible(where: unknown): boolean {
  if (!state.incident || state.incident.deletedAt) return false;
  const params = paramsOf(where).filter((v) => typeof v === "string") as string[];
  const idParam = params.find((v) => /^[0-9a-f-]{36}$/i.test(v));
  return !idParam || idParam === state.incident.id;
}

function selectRows(table: unknown, where: unknown): Row[] {
  if (table === incidents) {
    return state.incident && incidentVisible(where) ? [{ ...state.incident }] : [];
  }
  if (table === tenantUsers) {
    const params = paramsOf(where);
    // tenantId + userId sesi admin uji → baris tenantUser tetap.
    // SA-HSE §55a A1 — `tenantId` WAJIB ikut: `tenantIdFor` sekarang dipakai
    // `scopedDb` untuk membuka transaksi GUC; fake tanpa `tenantId` membuat
    // sesi dianggap tak bermapping (fail-closed 403).
    return params.includes(ADMIN_USER_ID)
      ? [{ id: TENANT_USER_ID, tenantId: TENANT_ID, userId: ADMIN_USER_ID }]
      : [];
  }
  return [];
}

function makeQuery(table: unknown) {
  let currentTable: unknown = table;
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
    returning: async () => {
      if (table !== incidents || !state.incident || !incidentVisible(where)) return [];
      const params = paramsOf(where).filter((v) => typeof v === "string") as string[];
      // CAS: bila kondisi memuat status asal (param ke-2 = `from`), harus cocok.
      const casFrom = params.length >= 2 ? params[1] : undefined;
      if (casFrom !== undefined && casFrom !== state.incident.status) return [];
      Object.assign(state.incident, values);
      return [{ ...state.incident }];
    },
    then: (res: any, rej: any) => Promise.resolve([]).then(res, rej),
    catch: (rej: any) => Promise.resolve([]).catch(rej),
  };
  return u;
}

function makeInsert(table: unknown) {
  const ins: any = {
    values: (v: Row) => {
      if (table === auditLog) state.audits.push({ ...v });
      const p: any = Promise.resolve([{ ...v }]);
      p.returning = async () => [{ ...v }];
      p.onConflictDoNothing = () => p;
      return p;
    },
  };
  return ins;
}

const fakeDb: any = {
  select: () => makeQuery(undefined),
  update: (t: unknown) => makeUpdate(t),
  insert: (t: unknown) => makeInsert(t),
  delete: () => {
    const d: any = {
      where: () => d,
      returning: async () => [],
      then: (res: any, rej: any) => Promise.resolve([]).then(res, rej),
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

async function patchIncident(
  body: Record<string, unknown>,
  cookie: string | null,
  id: string = INCIDENT_ID,
  origin = "http://localhost:4000",
) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    origin,
  };
  if (cookie) headers.cookie = cookie;
  const res = await app.request(`/v1/incidents/${id}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}

const STATUSES = ["reported", "under_investigation", "pending_review", "closed", "reopened"] as const;
const EDGES: Record<string, string> = {
  reported: "under_investigation",
  under_investigation: "pending_review",
  pending_review: "closed",
  closed: "reopened",
  reopened: "under_investigation",
};

describe("PATCH /v1/incidents/:id — state machine SA-0024 (mock app.request)", () => {
  test("P1–P5: rantai 5 edge sah → 200 + side-effect + 1 audit per transisi", async () => {
    resetIncident("reported");

    let r = await patchIncident({ status: "under_investigation" }, ADMIN_COOKIE); // P1
    expect(r.status).toBe(200);
    expect(r.json.data.status).toBe("under_investigation");
    expect(r.json.data.locked).toBe(false);
    expect(r.json.data.inProgress).toBe(true);
    expect(state.audits).toHaveLength(1);

    r = await patchIncident({ status: "pending_review" }, ADMIN_COOKIE); // P2
    expect(r.status).toBe(200);
    expect(state.audits).toHaveLength(2);

    r = await patchIncident({ status: "closed" }, ADMIN_COOKIE); // P3
    expect(r.status).toBe(200);
    expect(r.json.data.status).toBe("closed");
    expect(r.json.data.closedAt).toBeTruthy();
    expect(r.json.data.closedByTenantUserId).toBe(TENANT_USER_ID);
    expect(r.json.data.locked).toBe(true);
    expect(r.json.data.inProgress).toBe(false);
    expect(state.audits).toHaveLength(3);

    r = await patchIncident({ status: "reopened" }, ADMIN_COOKIE); // P4
    expect(r.status).toBe(200);
    expect(r.json.data.closedAt).toBeNull();
    expect(r.json.data.closedByTenantUserId).toBeNull();
    expect(r.json.data.locked).toBe(false);
    expect(r.json.data.inProgress).toBe(true);
    expect(state.audits).toHaveLength(4);

    r = await patchIncident({ status: "under_investigation" }, ADMIN_COOKIE); // P5
    expect(r.status).toBe(200);
    expect(state.audits).toHaveLength(5);

    // N18: audit tanpa PII (email/nama/IP/UA/token/cookie tidak ikut).
    const serialized = JSON.stringify(state.audits);
    expect(serialized).not.toContain("admin-uji@example.test");
    expect(serialized).not.toContain("Admin Uji");
    expect(serialized).not.toContain("actorIp");
    expect(serialized).not.toContain("actorUserAgent");
    for (const audit of state.audits) {
      expect(audit.entityType).toBe("incident");
      expect(audit.entityId).toBe(INCIDENT_ID);
      expect(audit.action).toBe("status_change");
      expect(Object.keys(audit.before)).toEqual(["status"]);
      expect(Object.keys(audit.after)).toEqual(["status"]);
    }
  });

  test("P6: status sama → 200 no-op tanpa audit (field lain tetap diterapkan)", async () => {
    resetIncident("under_investigation");
    const r = await patchIncident({ status: "under_investigation" }, ADMIN_COOKIE);
    expect(r.status).toBe(200);
    expect(r.json.data.status).toBe("under_investigation");
    expect(state.audits).toHaveLength(0);

    const r2 = await patchIncident({ status: "under_investigation", title: "Judul baru" }, ADMIN_COOKIE);
    expect(r2.status).toBe(200);
    expect(r2.json.data.title).toBe("Judul baru");
    expect(state.audits).toHaveLength(0);
  });

  test("P7: transisi sah + field lain berubah bersamaan", async () => {
    resetIncident("reported");
    const r = await patchIncident({ status: "under_investigation", title: "x" }, ADMIN_COOKIE);
    expect(r.status).toBe(200);
    expect(r.json.data.status).toBe("under_investigation");
    expect(r.json.data.title).toBe("x");
    expect(state.audits).toHaveLength(1);
  });

  test("N1–N8 dkk: 15 pasangan ilegal → 409 invalid_transition + details.allowed", async () => {
    let checked = 0;
    for (const from of STATUSES) {
      for (const to of STATUSES) {
        if (to === from || EDGES[from] === to) continue;
        checked += 1;
        resetIncident(from);
        const r = await patchIncident({ status: to }, ADMIN_COOKIE);
        expect(r.status).toBe(409);
        expect(r.json.error.code).toBe("invalid_transition");
        expect(r.json.error.details.from).toBe(from);
        expect(r.json.error.details.to).toBe(to);
        expect(r.json.error.details.allowed).toEqual([EDGES[from]]);
        expect(state.incident?.status).toBe(from);
        expect(state.audits).toHaveLength(0); // N19: penolakan tanpa audit_log
      }
    }
    expect(checked).toBe(15);
  });

  test("N17: dua PATCH paralel target sama → keduanya 200, tepat 1 audit", async () => {
    resetIncident("reported");
    const [a, b] = await Promise.all([
      patchIncident({ status: "under_investigation" }, ADMIN_COOKIE),
      patchIncident({ status: "under_investigation" }, ADMIN_COOKIE),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(state.audits).toHaveLength(1);
  });

  test("N9: status di luar enum → 400 invalid_request", async () => {
    resetIncident("reported");
    const r = await patchIncident({ status: "foo" }, ADMIN_COOKIE);
    expect(r.status).toBe(400);
    expect(state.audits).toHaveLength(0);
  });

  test("N11: uuid acak → 404 not_found", async () => {
    resetIncident("reported");
    const r = await patchIncident(
      { status: "under_investigation" },
      ADMIN_COOKIE,
      "99999999-9999-4999-8999-999999999999",
    );
    expect(r.status).toBe(404);
    expect(state.audits).toHaveLength(0);
  });

  test("N14: sesi non-admin/HSE → 403, status tidak berubah", async () => {
    resetIncident("reported");
    const r = await patchIncident({ status: "under_investigation" }, NON_HSE_COOKIE);
    expect(r.status).toBe(403);
    expect(state.incident?.status).toBe("reported");
    expect(state.audits).toHaveLength(0);
  });

  test("N15: tanpa sesi/key → 401", async () => {
    resetIncident("reported");
    const r = await patchIncident({ status: "under_investigation" }, null);
    expect(r.status).toBe(401);
    expect(state.incident?.status).toBe("reported");
    expect(state.audits).toHaveLength(0);
  });

  test("N10: id bukan uuid → 400 invalid_request", async () => {
    resetIncident("reported");
    const r = await patchIncident({ status: "under_investigation" }, ADMIN_COOKIE, "bukan-uuid");
    expect(r.status).toBe(400);
    expect(state.audits).toHaveLength(0);
  });

  test("N12: insiden soft-deleted → 404 not_found", async () => {
    resetIncident("reported");
    if (state.incident) state.incident.deletedAt = new Date();
    const r = await patchIncident({ status: "under_investigation" }, ADMIN_COOKIE);
    expect(r.status).toBe(404);
    expect(state.audits).toHaveLength(0);
  });

  test("N16: sesi + Origin asing → 403 (CSRF existing)", async () => {
    resetIncident("reported");
    const r = await patchIncident(
      { status: "under_investigation" },
      ADMIN_COOKIE,
      INCIDENT_ID,
      "https://evil.example",
    );
    expect(r.status).toBe(403);
    expect(state.incident?.status).toBe("reported");
    expect(state.audits).toHaveLength(0);
  });

  test("N20: PATCH tanpa status → 200 jalur generik lama, tanpa audit transisi", async () => {
    resetIncident("reported");
    const r = await patchIncident({ locked: true }, ADMIN_COOKIE);
    expect(r.status).toBe(200);
    expect(r.json.data.locked).toBe(true);
    expect(r.json.data.status).toBe("reported");
    expect(state.audits).toHaveLength(0);
  });
});
