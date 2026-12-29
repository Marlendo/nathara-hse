/**
 * SA-HSE-0031 — keanggotaan HSE MANUAL-ONLY (keputusan human).
 *
 * Login/exchange SSO TIDAK PERNAH membuat/mengaktifkan `tenant_users`:
 * akun SSO hanya diprovision sebagai `users` (tampil di halaman Karyawan
 * lewat LEFT JOIN `admin-org.ts` — diuji di `admin-org.test.ts`), dan admin
 * menambahkan anggota secara eksplisit dari halaman Organisasi
 * (POST `/v1/admin/tenants/:id/members`). Jalur otomatis SA-0028
 * (provisioning keanggotaan saat login) dan endpoint SA-0030
 * DIMATIKAN/dihapus — test helper lama dihapus, diganti assert manual-only:
 * exchange non-admin → 0 baris `tenant_users`; workspace 403
 * `mapping_missing` sampai admin menambahkan; `suspended` tidak pernah
 * diaktifkan otomatis oleh login; setelah POST members → `active` dan
 * `/me/mapping` `mapped:true`.
 *
 * Mock DB in-memory (pola `general-nonadmin.test.ts`) + mock exchange SSO
 * (`./flow`) untuk `runSsoExchange` sungguhan. Jalankan:
 * `bun test apps/be-hono/src/lib/tenant-membership.test.ts`
 */
import { describe, expect, mock, test } from "bun:test";
import {
  auditLog,
  people,
  tenantUsers,
  tenants,
  users,
} from "@beaconhs/db/schema";
import {
  createSsoFlowCookies,
  createSsoSessionCookie,
  SSO_DETECT_NEXT,
} from "./session";

// Env uji lokal (nilai palsu khusus test, BUKAN secret produksi).
process.env.APP_URL = "http://localhost:4000";
process.env.HSE_APP_SECRET = `test-${"x".repeat(48)}`;
process.env.SSO_AUTHORIZATION_URL = "https://sso.example.test/authorize";
process.env.SSO_TOKEN_URL = "https://sso.example.test/token";
process.env.SUPABASE_ANON_KEY = "test-anon-key-bukan-asli";
process.env.SUPERADMIN_DATABASE_URL = "postgresql://test:test@localhost:5432/test";

const TENANT_ACME = "22222222-2222-4222-8222-222222222222";
const ADMIN_USER = "user-admin-uji-1";
const SUSPENDED_TU = "33333333-3333-4333-8333-333333333333";

type Row = Record<string, any>;

const state: {
  tenants: Row[];
  tenantUsers: Row[];
  users: Row[];
  people: Row[];
  audits: Row[];
} = {
  tenants: [],
  tenantUsers: [],
  users: [],
  people: [],
  audits: [],
};

let uuidCounter = 900;
function nextUuid(): string {
  uuidCounter += 1;
  return `00000000-0000-4000-8000-${String(uuidCounter).padStart(12, "0")}`;
}

function resetState() {
  failDisplayRoleSync = false;
  tenantUsersInsertCalls = 0;
  state.tenants = [
    { id: TENANT_ACME, slug: "acme", name: "Acme Uji", status: "active" },
  ];
  state.tenantUsers = [];
  state.users = [];
  state.people = [];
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

function selectRows(table: unknown, where: unknown, selection?: any): Row[] {
  const params = cleanParams(where);
  // Proyeksi E1 karyawan (GET /v1/admin/employees): LEFT JOIN user → tenant_users
  // pada tenant tunggal (TENANT_ACME) dengan field `tu*` + `tuDisplayRole`.
  if (table === users && selection && "tuId" in selection) {
    return state.users.map((u) => {
      const tu = state.tenantUsers.find(
        (t) => t.userId === u.id && t.tenantId === TENANT_ACME,
      );
      return {
        userId: u.id,
        name: u.name,
        email: u.email,
        isSuperAdmin: u.isSuperAdmin ?? false,
        firstSeenAt: u.createdAt,
        tuId: tu?.id ?? null,
        tuTenantId: tu?.tenantId ?? null,
        tuStatus: tu?.status ?? null,
        displayName: tu?.displayName ?? null,
        tuDisplayRole: tu?.displayRole ?? null,
        joinedAt: tu?.joinedAt ?? null,
        invitedAt: tu?.invitedAt ?? null,
        removedAt: tu?.removedAt ?? null,
      };
    });
  }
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
    // Cocokkan slug ATAU id: `getTenantRow` admin-org mencari by id, test
    // lama resolusi-tenant mencari by slug — keduanya param string pertama.
    const keyParam = params.find((p) => typeof p === "string" && p !== "active");
    return state.tenants
      .filter((t) => t.status === "active")
      .filter((t) => keyParam === undefined || t.slug === keyParam || t.id === keyParam)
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

function makeQuery(selection?: any) {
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
    innerJoin: () => q,
    orderBy: () => q,
    limit: (n?: number) => {
      limitN = n;
      return q;
    },
    offset: () => q,
    for: () => q,
    then: (res: any, rej: any) =>
      Promise.resolve(selectRows(currentTable, where, selection).slice(0, limitN ?? 50)).then(res, rej),
    catch: (rej: any) =>
      Promise.resolve(selectRows(currentTable, where, selection).slice(0, limitN ?? 50)).catch(rej),
  };
  return q;
}

function makeInsert(table: unknown) {
  if (table === tenantUsers) tenantUsersInsertCalls += 1;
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

/** Teks SQL dari kondisi drizzle (untuk memeriksa predikat `removed_at is null`). */
function sqlTextOf(cond: unknown): string {
  const chunks: string[] = [];
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node.queryChunks)) node.queryChunks.forEach(walk);
    else if (Array.isArray(node.value)) chunks.push(node.value.join(""));
    else if (node.name && node.table) chunks.push(String(node.name));
  };
  walk(cond);
  return chunks.join("");
}

// SA-0039 N-39-6: simulasi kegagalan UPDATE sync (DB down) pada exchange.
let failDisplayRoleSync = false;
// SA-0039: bukti NOL INSERT ke tenant_users saat exchange (manual-only SA-0031).
let tenantUsersInsertCalls = 0;

function makeUpdate(table: unknown) {
  let values: Row = {};
  let where: unknown;
  const apply = (): Row[] => {
    if (table === tenantUsers && failDisplayRoleSync) {
      throw new Error("simulasi kegagalan UPDATE display_role");
    }
    const params = cleanParams(where);
    if (table === users) {
      const row = state.users.find((u) => params.includes(u.id));
      if (!row) return [];
      Object.assign(row, values);
      return [{ ...row }];
    }
    if (table === tenantUsers) {
      // SA-0039: UPDATE mengenai SEMUA baris milik user_id dan menghormati
      // predikat `removed_at IS NULL` (bukan baris pertama saja).
      const requireAlive = /removed_at\s+is\s+null/i.test(sqlTextOf(where));
      const matched = state.tenantUsers.filter(
        (r) =>
          (params.includes(r.id) || params.includes(r.userId)) &&
          (!requireAlive || r.removedAt == null),
      );
      for (const row of matched) Object.assign(row, values);
      return matched.map((r) => ({ ...r }));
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
    catch: (rej: any) => Promise.resolve(apply()).catch(rej),
  };
  return u;
}

const fakeDb: any = {
  select: (selection?: any) => makeQuery(selection),
  update: (t: unknown) => makeUpdate(t),
  insert: (t: unknown) => makeInsert(t),
  transaction: async (fn: (tx: unknown) => unknown) => fn(fakeDb),
};

mock.module("./db", () => ({
  getDb: () => fakeDb,
  getAdminDb: () => fakeDb,
  withTenantDb: async (_tenantId: string, fn: (tx: unknown) => unknown) => fn(fakeDb),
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
const { adminOrgRoutes } = await import("../routes/v1/admin-org");

const app = new Hono();
app.post("/exchange", async (c) => {
  const q = c.req.query();
  return runSsoExchange(c, q.code ?? "code-uji", q.state ?? "");
});
app.route("/v1/general", generalRoutes);
app.route("/v1/admin", adminOrgRoutes);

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

const ADMIN_COOKIE = createSsoSessionCookie({
  userId: ADMIN_USER,
  supabaseSub: "sub-admin-uji",
  email: "admin@example.test",
  name: "Admin Uji",
  role: "admin",
  scope: "HSE",
}).split(";")[0] as string;

const validIncident = {
  type: "injury",
  severity: "first_aid_only",
  title: "Insiden uji manual-only",
  occurredAt: "2026-02-01T08:00:00.000Z",
  location: "Site B",
  description: "Kejadian uji",
};

async function mappingFor(sessionCookie: string) {
  const res = await app.request("/v1/general/me/mapping", {
    headers: { cookie: sessionCookie, origin: "http://localhost:4000" },
  });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}

async function postIncident(sessionCookie: string) {
  const res = await app.request("/v1/general/incidents", {
    method: "POST",
    headers: {
      cookie: sessionCookie,
      origin: "http://localhost:4000",
      "content-type": "application/json",
    },
    body: JSON.stringify(validIncident),
  });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}

describe("SA-0031 manual-only — exchange/login tidak membuat tenant_users", () => {
  test("login umum pertama: users terprovision, tenant_users 0 baris, tanpa audit membership; mapping unmapped; workspace 403 mapping_missing", async () => {
    resetState();
    const ex = await doExchange(
      { sub: "sub-umum-1", name: "Budi Umum", role: "user", scope: "UMUM" },
      "umum1@example.test",
    );
    expect(ex.status).toBe(200);
    expect(ex.sessionCookie).toBeTruthy();
    // Akun SSO tetap terbaca sebagai `users` (calon tampil di Karyawan).
    const createdUser = state.users.find((u) => u.supabaseSub === "sub-umum-1")!;
    expect(createdUser).toBeTruthy();
    expect(createdUser.isSuperAdmin).toBe(false);
    // MANUAL-ONLY: login TIDAK membuat baris keanggotaan apa pun.
    expect(rowsFor(createdUser.id)).toHaveLength(0);
    expect(state.tenantUsers).toHaveLength(0);
    expect(state.audits).toHaveLength(0);

    const mapping = await mappingFor(ex.sessionCookie as string);
    expect(mapping.status).toBe(200);
    expect(mapping.json.mapped).toBe(false);
    expect(mapping.json.status).toBe("unmapped");
    expect(mapping.json.tenantUserId).toBeNull();

    // Workspace tetap tertutup sampai admin menambahkan (403 mapping_missing).
    const create = await postIncident(ex.sessionCookie as string);
    expect(create.status).toBe(403);
    expect(create.json.error.details.reason).toBe("mapping_missing");
    expect(create.json.error.message).toBe(
      "Akun Anda belum terhubung ke organisasi HSE. Hubungi admin HSE agar ditambahkan.",
    );
  });

  test("login kedua tetap 0 baris tenant_users (tidak ada provisioning tersembunyi saat login)", async () => {
    resetState();
    const claims = { sub: "sub-umum-2", name: "Sari Umum", role: "user", scope: "UMUM" };
    expect((await doExchange(claims, "umum2@example.test")).status).toBe(200);
    expect((await doExchange(claims, "umum2@example.test")).status).toBe(200);
    const createdUser = state.users.find((u) => u.supabaseSub === "sub-umum-2")!;
    expect(rowsFor(createdUser.id)).toHaveLength(0);
    expect(state.audits).toHaveLength(0);
  });

  test("suspended TIDAK pernah diaktifkan otomatis oleh login; mapping inactive 403", async () => {
    resetState();
    state.users = [
      { id: "user-susp", email: "susp@example.test", supabaseSub: "sub-susp", isSuperAdmin: false, name: "Susp Uji" },
    ];
    state.tenantUsers = [
      {
        id: SUSPENDED_TU, tenantId: TENANT_ACME, userId: "user-susp",
        status: "suspended", displayName: "Susp Uji", joinedAt: null,
        invitedAt: null, removedAt: null,
      },
    ];
    const before = JSON.stringify(state.tenantUsers);
    const ex = await doExchange(
      { sub: "sub-susp", name: "Susp Uji", role: "user", scope: "UMUM" },
      "susp@example.test",
    );
    expect(ex.status).toBe(200);
    // SA-0039: hanya label display_role tersync; status suspended TIDAK berubah,
    // tidak ada baris baru/diaktifkan (SA-0031 utuh).
    expect(state.tenantUsers).toHaveLength(1);
    expect(state.tenantUsers[0]!.status).toBe("suspended");
    expect(state.tenantUsers[0]!.displayRole).toBe("member");
    const stripDisplay = (rows: Row[]) =>
      JSON.stringify(
        rows.map(({ displayRole: _ignored, updatedAt: _updated, ...rest }) => rest),
      );
    const beforeWithoutDisplay = stripDisplay(JSON.parse(before));
    expect(stripDisplay(state.tenantUsers)).toBe(beforeWithoutDisplay);
    expect(state.audits).toHaveLength(0);

    const mapping = await mappingFor(ex.sessionCookie as string);
    expect(mapping.json.mapped).toBe(false);
    expect(mapping.json.status).toBe("inactive");

    const create = await postIncident(ex.sessionCookie as string);
    expect(create.status).toBe(403);
    expect(create.json.error.details.reason).toBe("mapping_inactive");
  });

  test("admin/HSE existing → users/tenant_users tidak berubah; admin BARU → tidak dibuatkan tenant_users oleh login", async () => {
    resetState();
    state.users = [
      { id: "user-admin-ada", email: "admin@example.test", supabaseSub: "sub-admin", isSuperAdmin: true, name: "Admin Ada" },
    ];
    state.tenantUsers = [
      { id: SUSPENDED_TU, tenantId: TENANT_ACME, userId: "user-admin-ada", status: "active", removedAt: null },
    ];
    const usersBefore = JSON.stringify(state.users);
    const tuBefore = JSON.stringify(state.tenantUsers);
    const ex = await doExchange(
      { sub: "sub-admin", name: "Admin Ada", role: "admin", scope: "HSE" },
      "admin@example.test",
    );
    expect(ex.status).toBe(200);
    expect(JSON.stringify(state.users)).toBe(usersBefore);
    // SA-0039: hanya display_role berubah menjadi 'admin'; status/baris lain utuh.
    expect(state.tenantUsers).toHaveLength(1);
    expect(state.tenantUsers[0]!.status).toBe("active");
    expect(state.tenantUsers[0]!.displayRole).toBe("admin");
    const stripDisplay = (rows: Row[]) =>
      JSON.stringify(
        rows.map(({ displayRole: _ignored, updatedAt: _updated, ...rest }) => rest),
      );
    expect(stripDisplay(state.tenantUsers)).toBe(stripDisplay(JSON.parse(tuBefore)));
    expect(state.audits).toHaveLength(0);

    resetState();
    const exNew = await doExchange(
      { sub: "sub-admin-baru", name: "Admin Baru", role: "admin", scope: "HSE" },
      "adminbaru@example.test",
    );
    expect(exNew.status).toBe(200);
    expect(state.tenantUsers).toHaveLength(0);
    expect(state.audits).toHaveLength(0);
  });

  test("klaim aneh (superuser/HSE, admin saja) → login umum tanpa tenant_users; is_super_admin tetap false", async () => {
    resetState();
    const ex1 = await doExchange(
      { sub: "sub-aneh-1", name: "Aneh Satu", role: "superuser", scope: "HSE" },
      "aneh1@example.test",
    );
    expect(ex1.status).toBe(200);
    const u1 = state.users.find((u) => u.supabaseSub === "sub-aneh-1")!;
    expect(u1.isSuperAdmin).toBe(false);
    expect(rowsFor(u1.id)).toHaveLength(0);

    const ex2 = await doExchange(
      { sub: "sub-aneh-2", name: "Aneh Dua", role: "admin", scope: "LAINNYA" },
      "aneh2@example.test",
    );
    expect(ex2.status).toBe(200);
    const u2 = state.users.find((u) => u.supabaseSub === "sub-aneh-2")!;
    expect(u2.isSuperAdmin).toBe(false);
    expect(rowsFor(u2.id)).toHaveLength(0);
    expect(state.tenantUsers).toHaveLength(0);
  });

  test("tenant ambigu tidak lagi relevan di login: tetap 200 dan 0 baris (tanpa resolusi tenant saat login)", async () => {
    resetState();
    state.tenants.push({ id: "22222222-2222-4222-8222-222222222223", slug: "lain", name: "Lain", status: "active" });
    const exEnv = await doExchange(
      { sub: "sub-env", name: "Env User", role: "user", scope: "UMUM" },
      "env@example.test",
    );
    expect(exEnv.status).toBe(200);
    expect(exEnv.sessionCookie).toBeTruthy();
    const uEnv = state.users.find((u) => u.supabaseSub === "sub-env")!;
    expect(rowsFor(uEnv.id)).toHaveLength(0);

    resetState();
    state.tenants.push({ id: "22222222-2222-4222-8222-222222222223", slug: "lain", name: "Lain", status: "active" });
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

  test("admin tambah anggota dari Organisasi (POST members) → active; setelah itu mapping mapped:true", async () => {
    resetState();
    state.users.push({
      id: ADMIN_USER, email: "admin@example.test", supabaseSub: "sub-admin-uji",
      isSuperAdmin: true, name: "Admin Uji",
    });
    const ex = await doExchange(
      { sub: "sub-umum-3", name: "Tiga Umum", role: "user", scope: "UMUM" },
      "umum3@example.test",
    );
    expect(ex.status).toBe(200);
    const createdUser = state.users.find((u) => u.supabaseSub === "sub-umum-3")!;
    expect(rowsFor(createdUser.id)).toHaveLength(0);
    expect((await mappingFor(ex.sessionCookie as string)).json.mapped).toBe(false);

    // Aksi admin eksplisit satu-satunya jalur membuat keanggotaan.
    const added = await app.request(`/v1/admin/tenants/${TENANT_ACME}/members`, {
      method: "POST",
      headers: {
        cookie: ADMIN_COOKIE,
        origin: "http://localhost:4000",
        "content-type": "application/json",
      },
      body: JSON.stringify({ userId: createdUser.id }),
    });
    const addedJson = (await added.json().catch(() => null)) as any;
    expect(added.status).toBe(201);
    expect(addedJson.data.status).toBe("active");
    expect(addedJson.data.joinedAt).toBeTruthy();
    expect(addedJson.data.userId).toBe(createdUser.id);
    const rows = rowsFor(createdUser.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.status).toBe("active");
    expect(rows[0]!.role).toBeUndefined();
    expect(rows[0]!.scope).toBeUndefined();
    expect(rows[0]!.displayRole).toBeUndefined(); // NULL sampai login pertama orangnya
    expect(state.audits.map((a) => a.action)).toContain("tenant.member.added");

    const mapping = await mappingFor(ex.sessionCookie as string);
    expect(mapping.status).toBe(200);
    expect(mapping.json.mapped).toBe(true);
    expect(mapping.json.status).toBe("active");
    expect(mapping.json.tenantUserId).toBe(addedJson.data.tenantUserId);
  });

  test("N4 anon GET /v1/general/me/mapping → 401", async () => {
    resetState();
    const res = await app.request("/v1/general/me/mapping", {
      headers: { origin: "http://localhost:4000" },
    });
    expect(res.status).toBe(401);
  });
});

describe("SA-0039 — sync DISPLAY-ONLY display_role dari klaim SSO saat login", () => {
  async function employeesFor(cookie: string) {
    const res = await app.request("/v1/admin/employees", {
      headers: { cookie, origin: "http://localhost:4000" },
    });
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  }

  async function adminTenantsFor(cookie: string) {
    const res = await app.request("/v1/admin/tenants", {
      headers: { cookie, origin: "http://localhost:4000" },
    });
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  }

  function seedMember(userId: string, displayRole?: string | null, extra: Row = {}) {
    const user: Row = {
      id: userId,
      email: `${userId}@example.test`,
      supabaseSub: `sub-${userId}`,
      isSuperAdmin: false,
      name: "User 39 Uji",
    };
    state.users.push(user);
    const row: Row = {
      id: `tu-${userId}`,
      tenantId: TENANT_ACME,
      userId,
      status: "active",
      joinedAt: null,
      invitedAt: null,
      removedAt: null,
      ...extra,
    };
    if (displayRole !== undefined) row.displayRole = displayRole;
    state.tenantUsers.push(row);
    return { user, row };
  }

  test("P-39-1/P-39-2/P-39-3/P-39-4: admin→'admin', non-admin→'member', downgrade & upgrade overwrite", async () => {
    resetState();
    const { row: member } = seedMember("user-39", null);
    expect(tenantUsersInsertCalls).toBe(0);

    // Upgrade: NULL → admin (klaim exact admin+HSE).
    const exAdmin = await doExchange(
      { sub: "sub-user-39", name: "User 39", role: "admin", scope: "HSE" },
      "user-39@example.test",
    );
    expect(exAdmin.status).toBe(200);
    expect(exAdmin.sessionCookie).toBeTruthy();
    expect(member.displayRole).toBe("admin");
    expect(member.status).toBe("active");
    expect(tenantUsersInsertCalls).toBe(0); // NOL INSERT

    // Downgrade: admin → member (klaim non-admin terbaru).
    const exMember = await doExchange(
      { sub: "sub-user-39", name: "User 39", role: "user", scope: "UMUM" },
      "user-39@example.test",
    );
    expect(exMember.status).toBe(200);
    expect(member.displayRole).toBe("member");
    expect(member.status).toBe("active");
    expect(tenantUsersInsertCalls).toBe(0);

    // Upgrade lagi lewat jalur detect/general (klaim admin+HSE, bukan cabang).
    const exAdminAgain = await doExchange(
      { sub: "sub-user-39", name: "User 39", role: "admin", scope: "HSE" },
      "user-39@example.test",
    );
    expect(exAdminAgain.status).toBe(200);
    expect(member.displayRole).toBe("admin");
    expect(tenantUsersInsertCalls).toBe(0);

    // Proyeksi Karyawan mengikuti display_role (bukan isSuperAdmin / role_assignments).
    const employees = await employeesFor(ADMIN_COOKIE);
    expect(employees.status).toBe(200);
    const row = employees.json.data.find((r: any) => r.userId === "user-39");
    expect(row.role).toBe("admin");
    expect(row.name).toBe("User 39 Uji"); // regresi nama bersih 44578095
    expect(JSON.stringify(employees.json)).not.toContain("isSuperAdmin");
    expect(JSON.stringify(employees.json)).not.toContain("displayRole");
  });

  test("P-39-5: baris NULL interim → fallback lama; login berikutnya mengisi kanonis", async () => {
    resetState();
    const { row: member } = seedMember("user-39-interim", undefined);
    const interim = await employeesFor(ADMIN_COOKIE);
    expect(interim.json.data.find((r: any) => r.userId === "user-39-interim").role).toBeNull();

    const ex = await doExchange(
      { sub: "sub-user-39-interim", name: "Interim", role: "admin", scope: "HSE" },
      "user-39-interim@example.test",
    );
    expect(ex.status).toBe(200);
    expect(member.displayRole).toBe("admin");
    const after = await employeesFor(ADMIN_COOKIE);
    expect(after.json.data.find((r: any) => r.userId === "user-39-interim").role).toBe("admin");
  });

  test("N-39-1/N-39-2: display_role BUKAN otorisasi (dua arah)", async () => {
    resetState();
    const fakeAdmin = seedMember("user-fake-admin", "admin").user;
    const realAdmin = seedMember("user-real-admin", "member").user;

    // Arah 1: tersimpan 'admin' tapi klaim sesi non-admin → A1 403.
    const nonAdminCookie = createSsoSessionCookie({
      userId: fakeAdmin.id,
      supabaseSub: fakeAdmin.supabaseSub,
      email: fakeAdmin.email,
      name: "Fake Admin",
      role: "user",
      scope: "UMUM",
    }).split(";")[0] as string;
    expect((await adminTenantsFor(nonAdminCookie)).status).toBe(403);
    expect((await employeesFor(nonAdminCookie)).status).toBe(403);

    // Arah 2: tersimpan 'member' tapi klaim sesi admin+HSE → A1 200.
    const adminCookie = createSsoSessionCookie({
      userId: realAdmin.id,
      supabaseSub: realAdmin.supabaseSub,
      email: realAdmin.email,
      name: "Real Admin",
      role: "admin",
      scope: "HSE",
    }).split(";")[0] as string;
    expect((await adminTenantsFor(adminCookie)).status).toBe(200);
    expect((await employeesFor(adminCookie)).status).toBe(200);
  });

  test("N-39-3: login tanpa baris tenant_users → 200 + cookie, 0 baris baru", async () => {
    resetState();
    const ex = await doExchange(
      { sub: "sub-tanpa-tu", name: "Tanpa TU", role: "admin", scope: "HSE" },
      "tanpa-tu@example.test",
    );
    expect(ex.status).toBe(200);
    expect(ex.sessionCookie).toBeTruthy();
    expect(state.tenantUsers).toHaveLength(0);
    expect(tenantUsersInsertCalls).toBe(0);
  });

  test("N-39-5: baris removed_at terisi TIDAK ter-update", async () => {
    resetState();
    const { row: removed } = seedMember("user-removed", "admin", {
      removedAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    const before = JSON.stringify(removed);
    const ex = await doExchange(
      { sub: "sub-user-removed", name: "Removed", role: "user", scope: "UMUM" },
      "user-removed@example.test",
    );
    expect(ex.status).toBe(200);
    expect(JSON.stringify(removed)).toBe(before);
    expect(tenantUsersInsertCalls).toBe(0);
  });

  test("N-39-6: sync gagal (UPDATE throw) → exchange tetap 200 + cookie; log tersanitasi tanpa PII", async () => {
    resetState();
    const { row: member } = seedMember("user-failsync", "admin");
    failDisplayRoleSync = true;
    const warns: string[] = [];
    const origWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warns.push(args.join(" "));
    };
    try {
      const ex = await doExchange(
        { sub: "sub-user-failsync", name: "Fail Sync", role: "user", scope: "UMUM" },
        "failsync@example.test",
      );
      expect(ex.status).toBe(200);
      expect(ex.sessionCookie).toBeTruthy();
      expect(member.displayRole).toBe("admin"); // UPDATE tidak terjadi
    } finally {
      console.warn = origWarn;
    }
    expect(warns.join("\n")).toContain("employee-role-sync");
    expect(warns.join("\n")).toContain("update-failed");
    const joined = warns.join("\n");
    expect(joined).not.toContain("failsync@example.test");
    expect(joined).not.toContain("sub-user-failsync");
    expect(joined).not.toContain("user-failsync");
    expect(joined).not.toContain("Fail Sync");
    expect(joined).not.toContain("simulasi kegagalan");
  });

  test("N-39-7: anonim → 401; tidak ada tulis apa pun", async () => {
    resetState();
    const res = await app.request("/v1/admin/employees", {
      headers: { origin: "http://localhost:4000" },
    });
    expect(res.status).toBe(401);
    expect(state.tenantUsers).toHaveLength(0);
    expect(state.users).toHaveLength(0);
    expect(tenantUsersInsertCalls).toBe(0);
  });
});
