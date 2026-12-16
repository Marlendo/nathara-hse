/**
 * SA-HSE-0028 — auto-provision workspace non-admin (D-N2 B).
 * Mock DB in-memory (pola `general-nonadmin.test.ts`) + mock exchange SSO
 * (`./flow`) untuk `runSsoExchange` sungguhan. Matriks §9 SA-0028:
 * U1–U9 (env/single/fail-closed, insert 1x, existing stop, suspended/
 * invited/removed tidak berubah, admin dilewati, klaim role tidak ditulis),
 * P1–P3/P5 (login pertama/kedua, mapping), N1 (paralel → 1 baris),
 * N4 (anon 401), SA-HSE-0030 U10–U14/P6–P9/N11–N21 (endpoint ensure +
 * observability errorCode/admin-db-missing §8). Jalankan:
 * `bun test apps/be-hono/src/lib/tenant-membership.test.ts`
 */
import { afterEach, describe, expect, mock, test } from "bun:test";
import {
  auditLog,
  people,
  tenantUsers,
  tenants,
  users,
} from "@beaconhs/db/schema";
import { createSsoFlowCookies, createSsoSessionCookie, SSO_DETECT_NEXT } from "./session";

// Env uji lokal (nilai palsu khusus test, BUKAN secret produksi).
process.env.APP_URL = "http://localhost:4000";
process.env.HSE_APP_SECRET = `test-${"x".repeat(48)}`;
process.env.SSO_AUTHORIZATION_URL = "https://sso.example.test/authorize";
process.env.SSO_TOKEN_URL = "https://sso.example.test/token";
process.env.SUPABASE_ANON_KEY = "test-anon-key-bukan-asli";
delete process.env.HSE_TENANT_SLUG;

const TENANT_ACME = "22222222-2222-4222-8222-222222222222";
const TENANT_OTHER = "22222222-2222-4222-8222-222222222223";
const STREET_TU = "33333333-3333-4333-8333-333333333333";

type Row = Record<string, any>;

const state: {
  tenants: Row[];
  tenantUsers: Row[];
  users: Row[];
  people: Row[];
  audits: Row[];
  failTenantUserInsert: boolean;
  /** SA-HSE-0030 §8.1 — error kustom untuk uji errorCode tersanitasi. */
  insertFailure: unknown;
  /** SA-HSE-0030 §8.2 — hitungan pembuatan query fakeDb (spy tanpa query). */
  dbQueries: number;
} = {
  tenants: [],
  tenantUsers: [],
  users: [],
  people: [],
  audits: [],
  failTenantUserInsert: false,
  insertFailure: null,
  dbQueries: 0,
};

let uuidCounter = 900;
function nextUuid(): string {
  uuidCounter += 1;
  return `00000000-0000-4000-8000-${String(uuidCounter).padStart(12, "0")}`;
}

function resetState() {
  state.tenants = [
    { id: TENANT_ACME, slug: "acme", name: "Acme Uji", status: "active" },
  ];
  state.tenantUsers = [];
  state.users = [];
  state.people = [];
  state.audits = [];
  state.failTenantUserInsert = false;
  state.insertFailure = null;
  state.dbQueries = 0;
  delete process.env.HSE_TENANT_SLUG;
}

afterEach(() => {
  delete process.env.HSE_TENANT_SLUG;
});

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

/** Buang fragmen SQL dari paramsOf (drizzle 0.45.4: `"", " = "`, dst). */
function cleanParams(where: unknown): unknown[] {
  return (where ? paramsOf(where) : []).filter(
    (p) =>
      !(
        typeof p === "string" &&
        (p.trim() === "" || /^[()\s=<>!]+$/.test(p) || p.trim() === "and" || p.trim() === "or")
      ),
  );
}

function selectRows(table: unknown, where: unknown): Row[] {
  const params = cleanParams(where);
  if (table === users) {
    return state.users
      .filter(
        (u) =>
          params.length === 0 ||
          params.some((p) => p === u.supabaseSub || p === u.email || p === u.id),
      )
      .map((r) => ({ ...r }));
  }
  if (table === tenants) {
    const slugParam = params.find((p) => typeof p === "string" && p !== "active");
    return state.tenants
      .filter((t) => t.status === "active")
      .filter((t) => slugParam === undefined || t.slug === slugParam)
      .map((r) => ({ ...r }));
  }
  if (table === tenantUsers) {
    return state.tenantUsers
      .filter((r) =>
        params.every((p) => p === r.userId || p === r.tenantId || p === r.id),
      )
      .map((r) => ({ ...r }));
  }
  if (table === people) {
    return state.people
      .filter((p) => !p.deletedAt)
      .filter((p) =>
        params.every((v) => v === p.tenantId || v === p.userId || v === p.id),
      )
      .map((r) => ({ ...r }));
  }
  return [];
}

function makeQuery() {
  let currentTable: unknown;
  let where: unknown;
  let limitN: number | undefined;
  const q: any = {
    from: (t: unknown) => {
      currentTable = t;
      return q;
    },
    where: (w: unknown) => {
      where = w;
      return q;
    },
    leftJoin: () => q,
    orderBy: () => q,
    limit: (n?: number) => {
      limitN = n;
      return q;
    },
    offset: () => q,
    for: () => q,
    then: (res: any, rej: any) =>
      Promise.resolve(selectRows(currentTable, where).slice(0, limitN ?? 50)).then(res, rej),
    catch: (rej: any) =>
      Promise.resolve(selectRows(currentTable, where).slice(0, limitN ?? 50)).catch(rej),
  };
  return q;
}

function makeInsert(table: unknown) {
  let pending: Row[] = [];
  let executed = false;
  let result: Row[] = [];
  const execute = (): Row[] => {
    if (executed) return result;
    executed = true;
    result = pending
      .map((row) => {
        if (table === auditLog) {
          state.audits.push({ ...row });
          return { ...row };
        }
        if (table === users) {
          const full = { ...row };
          state.users.push(full);
          return full;
        }
        if (table === tenantUsers) {
          if (state.insertFailure) throw state.insertFailure;
          if (state.failTenantUserInsert) throw new Error("insert gagal uji");
          const conflict = state.tenantUsers.some(
            (r) => r.tenantId === row.tenantId && r.userId === row.userId,
          );
          if (conflict) return null;
          const full = { ...row, id: row.id ?? nextUuid() };
          state.tenantUsers.push(full);
          return full;
        }
        const full = { ...row, id: (row as Row).id ?? nextUuid() };
        return full;
      })
      .filter((r): r is Row => r !== null);
    return result;
  };
  const ins: any = {
    values: (v: Row | Row[]) => {
      pending = Array.isArray(v) ? v : [v];
      return ins;
    },
    onConflictDoNothing: () => ins,
    returning: async () => execute(),
    then: (res: any, rej: any) => Promise.resolve().then(execute).then(res, rej),
    catch: (rej: any) => Promise.resolve().then(execute).catch(rej),
  };
  return ins;
}

function makeUpdate(table: unknown) {
  let values: Row = {};
  let where: unknown;
  const apply = (): Row[] => {
    const params = cleanParams(where);
    if (table === users) {
      const row = state.users.find((u) => params.includes(u.id));
      if (!row) return [];
      Object.assign(row, values);
      return [{ ...row }];
    }
    return [];
  };
  const u: any = {
    set: (v: Row) => {
      values = v;
      return u;
    },
    where: (w: unknown) => {
      where = w;
      return u;
    },
    returning: async () => apply(),
    then: (res: any, rej: any) => Promise.resolve().then(apply).then(res, rej),
    catch: (rej: any) => Promise.resolve().then(apply).catch(rej),
  };
  return u;
}

const fakeDb: any = {
  select: () => {
    state.dbQueries += 1;
    return makeQuery();
  },
  update: (t: unknown) => {
    state.dbQueries += 1;
    return makeUpdate(t);
  },
  insert: (t: unknown) => {
    state.dbQueries += 1;
    return makeInsert(t);
  },
  transaction: async (fn: (tx: unknown) => unknown) => fn(fakeDb),
};

mock.module("./db", () => ({
  getDb: () => fakeDb,
  getAdminDb: () => fakeDb,
  // SA-HSE-0030 §8.2 — logika env-only yang sama dengan db.ts asli.
  hasAdminDatabaseUrl: () => Boolean(process.env.SUPERADMIN_DATABASE_URL?.trim()),
  checkCentralDb: async () => ({ ok: true }),
}));

// Exchange SSO di-mock: klaim diatur per-test lewat `exchangeResult`.
let exchangeResult: any = null;
mock.module("./flow", () => ({
  buildAuthorizeUrl: () => "https://sso.example.test/authorize",
  createNonce: () => "nonce-uji",
  createPkcePair: () => ({ verifier: "verifier-uji", challenge: "challenge-uji" }),
  createState: () => "state-uji",
  exchangeAuthCode: async () => exchangeResult,
  exchangeAuthCodeForGeneral: async () => exchangeResult,
}));

const { Hono } = await import("hono");
const { runSsoExchange } = await import("../routes/auth");
const { generalRoutes } = await import("../routes/v1/general");
const { ensureTenantMembership } = await import("./tenant-membership");

const app = new Hono();
app.post("/exchange", async (c) => {
  const q = c.req.query();
  return runSsoExchange(c, q.code ?? "code-uji", q.state ?? "");
});
app.route("/v1/general", generalRoutes);

let stateCounter = 0;
function flowCookieHeader(): { state: string; cookie: string } {
  stateCounter += 1;
  const state = `state-uji-${stateCounter}`;
  const cookies = createSsoFlowCookies({
    state,
    nonce: `nonce-${stateCounter}`,
    verifier: `verifier-${stateCounter}`,
    next: SSO_DETECT_NEXT,
  });
  return { state, cookie: cookies.map((c) => c.split(";")[0]).join("; ") };
}

async function doExchange(claims: Row, email: string) {
  exchangeResult = { claims, email };
  const flow = flowCookieHeader();
  const res = await app.request(
    `/exchange?code=code-uji&state=${encodeURIComponent(flow.state)}`,
    {
      method: "POST",
      headers: { cookie: flow.cookie, origin: "http://localhost:4000" },
    },
  );
  const setCookies: string[] =
    typeof (res.headers as any).getSetCookie === "function"
      ? (res.headers as any).getSetCookie()
      : [res.headers.get("set-cookie") ?? ""];
  const sessionCookie =
    setCookies
      .map((s) => s.split(";")[0] ?? s)
      .find((s) => s.startsWith("hse-session=")) ?? null;
  return {
    status: res.status,
    json: (await res.json().catch(() => null)) as any,
    sessionCookie,
  };
}

function rowsFor(userId: string): Row[] {
  return state.tenantUsers.filter((r) => r.userId === userId);
}

describe("SA-0028 U1–U4 — resolusi tenant (env slug / single / fail-closed)", () => {
  test("U1 env slug cocok 1 tenant aktif → tenantSource env", async () => {
    resetState();
    process.env.HSE_TENANT_SLUG = "acme";
    const r = await ensureTenantMembership("user-u1", { source: "login" });
    expect(r.status).toBe("active");
    if (r.status === "active") {
      expect(r.tenantId).toBe(TENANT_ACME);
      expect(r.tenantSource).toBe("env");
    }
    expect(rowsFor("user-u1")).toHaveLength(1);
  });

  test("U2 env slug tidak ada → tenant-none; slug ganda aktif → tenant-ambiguous; tanpa insert", async () => {
    resetState();
    process.env.HSE_TENANT_SLUG = "tidak-ada";
    const none = await ensureTenantMembership("user-u2", { source: "login" });
    expect(none).toEqual({ status: "unmapped", reason: "tenant-none" });
    expect(rowsFor("user-u2")).toHaveLength(0);

    resetState();
    state.tenants = [
      { id: TENANT_ACME, slug: "acme", name: "A", status: "active" },
      { id: TENANT_OTHER, slug: "acme", name: "B", status: "active" },
    ];
    process.env.HSE_TENANT_SLUG = "acme";
    const amb = await ensureTenantMembership("user-u2b", { source: "login" });
    expect(amb).toEqual({ status: "unmapped", reason: "tenant-ambiguous" });
    expect(rowsFor("user-u2b")).toHaveLength(0);
    expect(state.audits).toHaveLength(0);
  });

  test("U3 tanpa env, tepat 1 aktif (suspended diabaikan) → single", async () => {
    resetState();
    state.tenants.push({ id: TENANT_OTHER, slug: "lama", name: "L", status: "suspended" });
    const r = await ensureTenantMembership("user-u3", { source: "login" });
    expect(r.status).toBe("active");
    if (r.status === "active") expect(r.tenantSource).toBe("single");
    expect(rowsFor("user-u3")[0]!.tenantId).toBe(TENANT_ACME);
  });

  test("U4 tanpa env, 0 atau 2+ aktif → fail-closed tanpa insert", async () => {
    resetState();
    state.tenants = [];
    const zero = await ensureTenantMembership("user-u4", { source: "login" });
    expect(zero).toEqual({ status: "unmapped", reason: "tenant-none" });

    resetState();
    state.tenants.push({ id: TENANT_OTHER, slug: "kedua", name: "B", status: "active" });
    const many = await ensureTenantMembership("user-u4b", { source: "login" });
    expect(many).toEqual({ status: "unmapped", reason: "tenant-ambiguous" });
    expect(state.tenantUsers).toHaveLength(0);
    expect(state.audits).toHaveLength(0);
  });
});

describe("SA-0028 U5–U7/N1 — insert idempoten, existing STOP, race-safe", () => {
  test("U5 user tanpa baris → INSERT 1 aktif + audit 1x; bentuk baris tanpa role/scope; users tidak disentuh", async () => {
    resetState();
    state.users = [
      { id: "user-u5", email: "u5@example.test", supabaseSub: "sub-u5", isSuperAdmin: false },
    ];
    const usersBefore = JSON.stringify(state.users);
    const r = await ensureTenantMembership("user-u5", {
      source: "login",
      displayName: `  ${"N".repeat(300)}  `,
    });
    expect(r.status).toBe("active");
    expect(rowsFor("user-u5")).toHaveLength(1);
    const row = rowsFor("user-u5")[0]!;
    expect(row.status).toBe("active");
    expect(row.joinedAt instanceof Date).toBe(true);
    expect(row.displayName).toHaveLength(200);
    expect(row.role).toBeUndefined();
    expect(row.scope).toBeUndefined();
    expect(row.isSuperAdmin).toBeUndefined();
    expect(row.invitedAt ?? null).toBeNull();
    expect(row.removedAt ?? null).toBeNull();
    expect(JSON.stringify(state.users)).toBe(usersBefore);
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]!.action).toBe("tenant.membership.auto_provisioned");
    expect(state.audits[0]!.entityId).toBe(row.id);
    expect(state.audits[0]!.metadata.tenantSource).toBe("single");
  });

  test("U6 baris aktif existing → no-op tanpa audit create; login kedua tetap 1 baris/1 audit", async () => {
    resetState();
    await ensureTenantMembership("user-u6", { source: "login" });
    const again = await ensureTenantMembership("user-u6", { source: "login" });
    expect(again.status).toBe("active");
    if (again.status === "active") expect(again.tenantSource).toBe("existing");
    expect(rowsFor("user-u6")).toHaveLength(1);
    expect(state.audits).toHaveLength(1);
  });

  test("U7 suspended/invited/removed → inactive, tidak insert/update/reactivate, tanpa audit DB", async () => {
    resetState();
    const cases: Array<[string, Row]> = [
      ["user-susp", { status: "suspended", removedAt: null }],
      ["user-inv", { status: "invited", removedAt: null }],
      ["user-rem", { status: "active", removedAt: new Date("2026-01-01T00:00:00.000Z") }],
    ];
    for (const [userId, patch] of cases) {
      state.tenantUsers = [
        { id: STREET_TU, tenantId: TENANT_ACME, userId, joinedAt: null, displayName: null, invitedAt: null, ...patch },
      ];
      const before = JSON.stringify(state.tenantUsers);
      const r = await ensureTenantMembership(userId, { source: "login" });
      expect(r.status).toBe("inactive");
      expect(JSON.stringify(state.tenantUsers)).toBe(before);
      expect(state.audits).toHaveLength(0);
    }
  });

  test("N1 dua ensure paralel → tepat 1 baris + 1 audit", async () => {
    resetState();
    const [a, b] = await Promise.all([
      ensureTenantMembership("user-paralel", { source: "login" }),
      ensureTenantMembership("user-paralel", { source: "login" }),
    ]);
    expect(a.status).toBe("active");
    expect(b.status).toBe("active");
    expect(rowsFor("user-paralel")).toHaveLength(1);
    expect(state.audits).toHaveLength(1);
  });

  test("insert gagal → unmapped insert-failed, helper tidak throw (login tidak gagal)", async () => {
    resetState();
    state.failTenantUserInsert = true;
    const r = await ensureTenantMembership("user-gagal", { source: "login" });
    expect(r).toEqual({ status: "unmapped", reason: "insert-failed" });
    expect(rowsFor("user-gagal")).toHaveLength(0);
  });
});

describe("SA-0028 exchange — P1/P2/P3/P5/U8/U9/N4", () => {
  test("P1 login umum pertama → 1 baris aktif; P3 /me/mapping mapped:true dengan cookie sesi", async () => {
    resetState();
    const ex = await doExchange(
      { sub: "sub-umum-1", name: "Budi Umum", role: "user", scope: "UMUM" },
      "umum1@example.test",
    );
    expect(ex.status).toBe(200);
    expect(ex.sessionCookie).toBeTruthy();
    const createdUser = state.users.find((u) => u.supabaseSub === "sub-umum-1")!;
    expect(createdUser).toBeTruthy();
    expect(createdUser.isSuperAdmin).toBe(false);
    const rows = rowsFor(createdUser.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("active");
    expect(rows[0]!.tenantId).toBe(TENANT_ACME);
    expect(rows[0]!.displayName).toBe("Budi Umum");
    expect(state.audits).toHaveLength(1);

    const mapping = await app.request("/v1/general/me/mapping", {
      headers: { cookie: ex.sessionCookie as string, origin: "http://localhost:4000" },
    });
    expect(mapping.status).toBe(200);
    const body = (await mapping.json()) as any;
    expect(body.mapped).toBe(true);
    expect(body.tenantUserId).toBe(rows[0]!.id);
  });

  test("P2 login kedua → tetap 1 baris, tanpa audit create kedua", async () => {
    resetState();
    const claims = { sub: "sub-umum-2", name: "Sari Umum", role: "user", scope: "UMUM" };
    expect((await doExchange(claims, "umum2@example.test")).status).toBe(200);
    expect((await doExchange(claims, "umum2@example.test")).status).toBe(200);
    const createdUser = state.users.find((u) => u.supabaseSub === "sub-umum-2")!;
    expect(rowsFor(createdUser.id)).toHaveLength(1);
    expect(state.audits).toHaveLength(1);
  });

  test("U8/P5 admin/HSE existing → helper dilewati: users/tenant_users tidak berubah, tanpa audit", async () => {
    resetState();
    state.users = [
      { id: "user-admin-ada", email: "admin@example.test", supabaseSub: "sub-admin", isSuperAdmin: true, name: "Admin Ada" },
    ];
    state.tenantUsers = [
      { id: STREET_TU, tenantId: TENANT_ACME, userId: "user-admin-ada", status: "active", removedAt: null },
    ];
    const usersBefore = JSON.stringify(state.users);
    const tuBefore = JSON.stringify(state.tenantUsers);
    const ex = await doExchange(
      { sub: "sub-admin", name: "Admin Ada", role: "admin", scope: "HSE" },
      "admin@example.test",
    );
    expect(ex.status).toBe(200);
    expect(JSON.stringify(state.users)).toBe(usersBefore);
    expect(JSON.stringify(state.tenantUsers)).toBe(tuBefore);
    expect(state.audits).toHaveLength(0);
  });

  test("admin/HSE BARU lewat detect → tidak dibuatkan tenant_users oleh helper", async () => {
    resetState();
    const ex = await doExchange(
      { sub: "sub-admin-baru", name: "Admin Baru", role: "admin", scope: "HSE" },
      "adminbaru@example.test",
    );
    expect(ex.status).toBe(200);
    expect(state.tenantUsers).toHaveLength(0);
    expect(state.audits).toHaveLength(0);
  });

  test("U9 klaim aneh (superuser/HSE, admin saja) → member tanpa penulisan role; is_super_admin tetap false", async () => {
    resetState();
    const ex1 = await doExchange(
      { sub: "sub-aneh-1", name: "Aneh Satu", role: "superuser", scope: "HSE" },
      "aneh1@example.test",
    );
    expect(ex1.status).toBe(200);
    const u1 = state.users.find((u) => u.supabaseSub === "sub-aneh-1")!;
    expect(u1.isSuperAdmin).toBe(false);
    const r1 = rowsFor(u1.id);
    expect(r1).toHaveLength(1);
    expect(r1[0]!.role).toBeUndefined();
    expect(r1[0]!.scope).toBeUndefined();

    const ex2 = await doExchange(
      { sub: "sub-aneh-2", name: "Aneh Dua", role: "admin", scope: "LAINNYA" },
      "aneh2@example.test",
    );
    expect(ex2.status).toBe(200);
    const u2 = state.users.find((u) => u.supabaseSub === "sub-aneh-2")!;
    expect(u2.isSuperAdmin).toBe(false);
    expect(rowsFor(u2.id)).toHaveLength(1);
    expect(rowsFor(u2.id)[0]!.role).toBeUndefined();
  });

  test("D-N2a env slug menang atas 2 tenant aktif; tanpa env + 2 tenant → login tetap 200, tanpa insert (fail-closed)", async () => {
    resetState();
    state.tenants.push({ id: TENANT_OTHER, slug: "lain", name: "Lain", status: "active" });
    process.env.HSE_TENANT_SLUG = "acme";
    const exEnv = await doExchange(
      { sub: "sub-env", name: "Env User", role: "user", scope: "UMUM" },
      "env@example.test",
    );
    expect(exEnv.status).toBe(200);
    const uEnv = state.users.find((u) => u.supabaseSub === "sub-env")!;
    expect(rowsFor(uEnv.id)[0]!.tenantId).toBe(TENANT_ACME);

    resetState();
    state.tenants.push({ id: TENANT_OTHER, slug: "lain", name: "Lain", status: "active" });
    const exAmb = await doExchange(
      { sub: "sub-amb", name: "Amb User", role: "user", scope: "UMUM" },
      "amb@example.test",
    );
    expect(exAmb.status).toBe(200);
    expect(exAmb.sessionCookie).toBeTruthy();
    const uAmb = state.users.find((u) => u.supabaseSub === "sub-amb")!;
    expect(rowsFor(uAmb.id)).toHaveLength(0);
    expect(state.audits).toHaveLength(0);
  });

  test("N4 anon GET /v1/general/me/mapping → 401", async () => {
    resetState();
    const res = await app.request("/v1/general/me/mapping", {
      headers: { origin: "http://localhost:4000" },
    });
    expect(res.status).toBe(401);
  });
});

/* ---------- SA-HSE-0030 — ensure-membership (U10–U14, P6–P9, N11–N21) ---- */

function sessionCookieFor(
  userId: string,
  opts: { role?: string; scope?: string; email?: string; name?: string } = {},
): string {
  return createSsoSessionCookie({
    userId,
    supabaseSub: `sub-${userId}`,
    email: opts.email ?? `${userId}@example.test`,
    name: opts.name ?? "Pengguna Uji",
    role: opts.role ?? "user",
    scope: opts.scope ?? "UMUM",
  }).split(";")[0] as string;
}

const ENSURE_ORIGIN = "http://localhost:4000";

async function ensureRequest(cookie: string | null, origin = ENSURE_ORIGIN) {
  const headers: Record<string, string> = { origin };
  if (cookie) headers.cookie = cookie;
  const res = await app.request("/v1/general/me/ensure-membership", {
    method: "POST",
    headers,
  });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}

async function captureConsoleLog(run: () => Promise<void>): Promise<string> {
  const lines: string[] = [];
  const original = console.log;
  console.log = (...args: unknown[]) => {
    lines.push(args.map(String).join(" "));
  };
  try {
    await run();
  } finally {
    console.log = original;
  }
  return lines.join("\n");
}

describe("SA-HSE-0030 U10–U14 — helper ensureTenantMembership(source=ensure)", () => {
  test("U10 tanpa baris → 1 baris aktif + audit 1x metadata.source=ensure", async () => {
    resetState();
    const r = await ensureTenantMembership("user-u10", {
      source: "ensure",
      displayName: "Sepuluh Uji",
    });
    expect(r.status).toBe("active");
    expect(rowsFor("user-u10")).toHaveLength(1);
    expect(rowsFor("user-u10")[0]!.status).toBe("active");
    expect(rowsFor("user-u10")[0]!.displayName).toBe("Sepuluh Uji");
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]!.metadata.source).toBe("ensure");
  });

  test("U11 ensure kedua → tenantSource existing; tetap 1 baris / 1 audit", async () => {
    resetState();
    const first = await ensureTenantMembership("user-u11", { source: "ensure" });
    const second = await ensureTenantMembership("user-u11", { source: "ensure" });
    expect(first.status).toBe("active");
    expect(second.status).toBe("active");
    if (second.status === "active") expect(second.tenantSource).toBe("existing");
    if (first.status === "active" && second.status === "active") {
      expect(second.tenantUserId).toBe(first.tenantUserId);
    }
    expect(rowsFor("user-u11")).toHaveLength(1);
    expect(state.audits).toHaveLength(1);
  });

  test("U12 suspended/invited/removed → inactive; baris tidak berubah; tanpa audit DB", async () => {
    resetState();
    const cases: Array<[string, Row]> = [
      ["user-u12-susp", { status: "suspended", removedAt: null }],
      ["user-u12-inv", { status: "invited", removedAt: null }],
      ["user-u12-rem", { status: "active", removedAt: new Date("2026-01-01T00:00:00.000Z") }],
    ];
    for (const [userId, patch] of cases) {
      state.tenantUsers = [
        { id: STREET_TU, tenantId: TENANT_ACME, userId, joinedAt: null, displayName: null, invitedAt: null, ...patch },
      ];
      const before = JSON.stringify(state.tenantUsers);
      const r = await ensureTenantMembership(userId, { source: "ensure" });
      expect(r.status).toBe("inactive");
      expect(JSON.stringify(state.tenantUsers)).toBe(before);
      expect(state.audits).toHaveLength(0);
    }
  });

  test("U13 tenant 0 / 2+ aktif → unmapped tenant-none/tenant-ambiguous; tanpa insert", async () => {
    resetState();
    state.tenants = [];
    expect(await ensureTenantMembership("user-u13", { source: "ensure" })).toEqual({
      status: "unmapped",
      reason: "tenant-none",
    });
    resetState();
    state.tenants.push({ id: TENANT_OTHER, slug: "kedua", name: "B", status: "active" });
    expect(await ensureTenantMembership("user-u13b", { source: "ensure" })).toEqual({
      status: "unmapped",
      reason: "tenant-ambiguous",
    });
    expect(state.tenantUsers).toHaveLength(0);
    expect(state.audits).toHaveLength(0);
  });

  test("U14 insert error → unmapped insert-failed; helper tidak throw", async () => {
    resetState();
    state.failTenantUserInsert = true;
    const r = await ensureTenantMembership("user-u14", { source: "ensure" });
    expect(r).toEqual({ status: "unmapped", reason: "insert-failed" });
    expect(rowsFor("user-u14")).toHaveLength(0);
  });
});

describe("SA-HSE-0030 observability §8 — errorCode tersanitasi + admin-db-missing", () => {
  test("errorCode SQLSTATE valid 42501 tercatat; message/path TIDAK bocor ke log", async () => {
    resetState();
    state.insertFailure = Object.assign(new Error("gagal rahasia /home/x"), { code: "42501" });
    let result: Awaited<ReturnType<typeof ensureTenantMembership>> | null = null;
    const log = await captureConsoleLog(async () => {
      result = await ensureTenantMembership("user-err-valid", { source: "ensure" });
    });
    expect(result).toEqual({ status: "unmapped", reason: "insert-failed" });
    expect(log).toContain("reason=insert-failed");
    expect(log).toContain("errorCode=42501");
    expect(log).not.toContain("gagal rahasia");
    expect(log).not.toContain("/home/x");
  });

  test("errorCode non-SQLSTATE → errorCode=unknown; string mentah TIDAK di log", async () => {
    resetState();
    state.insertFailure = Object.assign(new Error("pesan /home/x rahasia"), {
      code: "pesan /home/x",
    });
    let result: Awaited<ReturnType<typeof ensureTenantMembership>> | null = null;
    const log = await captureConsoleLog(async () => {
      result = await ensureTenantMembership("user-err-aneh", { source: "ensure" });
    });
    expect(result).toEqual({ status: "unmapped", reason: "insert-failed" });
    expect(log).toContain("errorCode=unknown");
    expect(log).not.toContain("pesan /home/x");
    expect(log).not.toContain("/home/x");
    expect(log).not.toContain("rahasia");
  });

  test("production tanpa SUPERADMIN_DATABASE_URL → admin-db-missing, insert-failed, TANPA query", async () => {
    resetState();
    const prevEnv = process.env.NODE_ENV;
    const prevUrl = process.env.SUPERADMIN_DATABASE_URL;
    process.env.NODE_ENV = "production";
    delete process.env.SUPERADMIN_DATABASE_URL;
    try {
      state.dbQueries = 0;
      let result: Awaited<ReturnType<typeof ensureTenantMembership>> | null = null;
      const log = await captureConsoleLog(async () => {
        result = await ensureTenantMembership("user-nodb", { source: "ensure" });
      });
      expect(result).toEqual({ status: "unmapped", reason: "insert-failed" });
      expect(log).toContain("reason=admin-db-missing");
      expect(state.dbQueries).toBe(0);
      expect(rowsFor("user-nodb")).toHaveLength(0);
      expect(state.audits).toHaveLength(0);
    } finally {
      if (prevEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevEnv;
      if (prevUrl === undefined) delete process.env.SUPERADMIN_DATABASE_URL;
      else process.env.SUPERADMIN_DATABASE_URL = prevUrl;
    }
  });
});

describe("SA-HSE-0030 P6–P9 — endpoint ensure (sesi lama, idempoten, mapping, admin)", () => {
  test("P6 sesi sebelum tenant ada → POST ensure cookie lama: 200 mapped, 1 baris aktif, 1 audit ensure", async () => {
    resetState();
    state.tenants = [];
    const ex = await doExchange(
      { sub: "sub-lama-p6", name: "Lama P6", role: "user", scope: "UMUM" },
      "lama6@example.test",
    );
    expect(ex.status).toBe(200);
    expect(ex.sessionCookie).toBeTruthy();
    const legacyUser = state.users.find((u) => u.supabaseSub === "sub-lama-p6")!;
    expect(rowsFor(legacyUser.id)).toHaveLength(0);

    state.tenants = [{ id: TENANT_ACME, slug: "acme", name: "Acme Uji", status: "active" }];
    const res = await ensureRequest(ex.sessionCookie as string);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({
      mapped: true,
      status: "active",
      tenantUserId: rowsFor(legacyUser.id)[0]!.id,
    });
    expect(rowsFor(legacyUser.id)).toHaveLength(1);
    expect(rowsFor(legacyUser.id)[0]!.status).toBe("active");
    expect(rowsFor(legacyUser.id)[0]!.displayName).toBe("Lama P6");
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]!.metadata.source).toBe("ensure");
  });

  test("P7 POST ensure ulang → 200 idempoten: tenantUserId sama, 1 baris, 1 audit", async () => {
    resetState();
    const cookie = sessionCookieFor("user-p7");
    const first = await ensureRequest(cookie);
    const second = await ensureRequest(cookie);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.json.tenantUserId).toBe(first.json.tenantUserId);
    expect(second.json.mapped).toBe(true);
    expect(second.json.status).toBe("active");
    expect(rowsFor("user-p7")).toHaveLength(1);
    expect(state.audits).toHaveLength(1);
  });

  test("P8 GET /me/mapping setelah ensure → mapped:true, tenantUserId sama", async () => {
    resetState();
    const cookie = sessionCookieFor("user-p8");
    const ensured = await ensureRequest(cookie);
    expect(ensured.status).toBe(200);
    const res = await app.request("/v1/general/me/mapping", {
      headers: { cookie, origin: ENSURE_ORIGIN },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.mapped).toBe(true);
    expect(body.status).toBe("active");
    expect(body.tenantUserId).toBe(ensured.json.tenantUserId);
    expect(body.tenantUserId).toBe(rowsFor("user-p8")[0]!.id);
  });

  test("P9 sesi admin/HSE tanpa baris → 403 admin_use_a1; 0 baris; 0 audit", async () => {
    resetState();
    const cookie = sessionCookieFor("user-p9-admin", { role: "admin", scope: "HSE" });
    const res = await ensureRequest(cookie);
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe("forbidden");
    expect(res.json.error.details.reason).toBe("admin_use_a1");
    expect(res.json.error.message).toBe(
      "Akun admin/HSE menggunakan modul admin, bukan ruang kerja non-admin.",
    );
    expect(rowsFor("user-p9-admin")).toHaveLength(0);
    expect(state.audits).toHaveLength(0);
  });
});

describe("SA-HSE-0030 N11–N21 — endpoint ensure negatif", () => {
  test("N11 tanpa cookie → 401; tanpa query provisioning", async () => {
    resetState();
    state.dbQueries = 0;
    const res = await ensureRequest(null);
    expect(res.status).toBe(401);
    expect(state.dbQueries).toBe(0);
    expect(state.tenantUsers).toHaveLength(0);
    expect(state.audits).toHaveLength(0);
  });

  test("N12 cookie invalid → 401", async () => {
    resetState();
    const res = await ensureRequest("hse-session=invalid.invalid.invalid");
    expect(res.status).toBe(401);
    expect(state.tenantUsers).toHaveLength(0);
  });

  test("N13 Origin evil → 403 CSRF; tanpa insert", async () => {
    resetState();
    const res = await ensureRequest(sessionCookieFor("user-n13"), "https://evil.example");
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe("forbidden");
    expect(res.json.error.message).toBe("Origin tidak diizinkan.");
    expect(rowsFor("user-n13")).toHaveLength(0);
    expect(state.audits).toHaveLength(0);
  });

  test("N14 baris suspended → 403 mapping_inactive; tidak diaktifkan", async () => {
    resetState();
    state.tenantUsers = [
      { id: STREET_TU, tenantId: TENANT_ACME, userId: "user-n14", status: "suspended", removedAt: null, joinedAt: null, displayName: null, invitedAt: null },
    ];
    const before = JSON.stringify(state.tenantUsers);
    const res = await ensureRequest(sessionCookieFor("user-n14"));
    expect(res.status).toBe(403);
    expect(res.json.error.details.reason).toBe("mapping_inactive");
    expect(res.json.error.message).toBe(
      "Keanggotaan Anda di organisasi HSE tidak aktif. Hubungi admin HSE.",
    );
    expect(JSON.stringify(state.tenantUsers)).toBe(before);
    expect(state.audits).toHaveLength(0);
  });

  test("N15 baris removed_at → 403 mapping_inactive; tidak diaktifkan", async () => {
    resetState();
    state.tenantUsers = [
      {
        id: STREET_TU,
        tenantId: TENANT_ACME,
        userId: "user-n15",
        status: "active",
        removedAt: new Date("2026-01-01T00:00:00.000Z"),
        joinedAt: null,
        displayName: null,
        invitedAt: null,
      },
    ];
    const before = JSON.stringify(state.tenantUsers);
    const res = await ensureRequest(sessionCookieFor("user-n15"));
    expect(res.status).toBe(403);
    expect(res.json.error.details.reason).toBe("mapping_inactive");
    expect(JSON.stringify(state.tenantUsers)).toBe(before);
    expect(state.audits).toHaveLength(0);
  });

  test("N16 tenant ambigu → 403 mapping_missing (bukan 500); alasan internal tidak bocor; tanpa insert", async () => {
    resetState();
    state.tenants.push({ id: TENANT_OTHER, slug: "lain", name: "Lain", status: "active" });
    const res = await ensureRequest(sessionCookieFor("user-n16"));
    expect(res.status).toBe(403);
    expect(res.json.error.details.reason).toBe("mapping_missing");
    expect(res.json.error.message).toBe(
      "Akun Anda belum dapat dihubungkan ke organisasi HSE. Hubungi admin HSE.",
    );
    expect(JSON.stringify(res.json)).not.toContain("tenant-ambiguous");
    expect(JSON.stringify(res.json)).not.toContain("tenant-none");
    expect(rowsFor("user-n16")).toHaveLength(0);
    expect(state.audits).toHaveLength(0);
  });

  test("N17 insert gagal → 503 service_unavailable (D-30a); tanpa baris", async () => {
    resetState();
    state.failTenantUserInsert = true;
    const res = await ensureRequest(sessionCookieFor("user-n17"));
    expect(res.status).toBe(503);
    expect(res.json.error.code).toBe("service_unavailable");
    expect(res.json.error.message).toBe(
      "Layanan sementara tidak dapat menghubungkan akun. Coba lagi; bila tetap, hubungi admin HSE.",
    );
    expect(rowsFor("user-n17")).toHaveLength(0);
    expect(state.audits).toHaveLength(0);
  });

  test("N18 baris existing di tenant lain (nonaktif) → 403; tidak membuat baris kedua", async () => {
    resetState();
    state.tenantUsers = [
      { id: STREET_TU, tenantId: TENANT_OTHER, userId: "user-n18", status: "suspended", removedAt: null, joinedAt: null, displayName: null, invitedAt: null },
    ];
    const res = await ensureRequest(sessionCookieFor("user-n18"));
    expect(res.status).toBe(403);
    expect(res.json.error.details.reason).toBe("mapping_inactive");
    expect(rowsFor("user-n18")).toHaveLength(1);
    expect(rowsFor("user-n18")[0]!.tenantId).toBe(TENANT_OTHER);
  });

  test("N19 dua POST ensure paralel → tepat 1 baris, 1 audit, respons konsisten", async () => {
    resetState();
    const cookie = sessionCookieFor("user-n19");
    const [a, b] = await Promise.all([ensureRequest(cookie), ensureRequest(cookie)]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(a.json.mapped).toBe(true);
    expect(b.json.mapped).toBe(true);
    expect(a.json.tenantUserId).toBe(b.json.tenantUserId);
    expect(rowsFor("user-n19")).toHaveLength(1);
    expect(state.audits).toHaveLength(1);
  });

  test("N20 sesi tanpa email → 403 identity dari requireGeneralPrincipal; handler tidak jalan", async () => {
    resetState();
    const res = await ensureRequest(sessionCookieFor("user-n20", { email: "" }));
    expect(res.status).toBe(403);
    expect(res.json.error.details.reason).toBe("email-missing");
    expect(rowsFor("user-n20")).toHaveLength(0);
    expect(state.audits).toHaveLength(0);
  });

  test("N21 Origin bukan URL valid → 403 CSRF; tanpa insert", async () => {
    resetState();
    const res = await ensureRequest(sessionCookieFor("user-n21"), "bukan-url-valid");
    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe("forbidden");
    expect(rowsFor("user-n21")).toHaveLength(0);
    expect(state.audits).toHaveLength(0);
  });
});
