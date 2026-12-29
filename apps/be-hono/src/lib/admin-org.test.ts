/**
 * SA-HSE-0029 — integrasi HTTP mock `app.request` endpoint admin Organisasi +
 * Karyawan (tanpa DB sungguhan): layer `./db` diganti DB palsu in-memory.
 * `getAdminDb()` = fake penuh; `getDb()` = BUTA untuk `tenant_users`/`people`
 * (meniru FORCE RLS `hse_app` tanpa `app.tenant_id`, §6.8) — sehingga mapping
 * G1 yang kini memakai `getAdminDb()` terbukti melihat keanggotaan.
 * Matriks: anon 401, non-admin 403, tenant pertama 201, tenant kedua 409,
 * slug immutable 400, arsip+anggota aktif 409, tambah anggota active,
 * member tenant lain 404, employees tanpa field sensitif, RLS mapping G1.
 * Regresi LEFT JOIN E1: mock cabang karyawan MENGHORMATI WHERE produksi
 * (termasuk semantik NULL: `tenant_users.tenant_id = $x` menolak baris
 * non-anggota) — jadi predikat tenant di WHERE akan menggagalkan test,
 * bukan lolos diam-diam. Query tertangkap juga di-assert via `toSQL()`.
 * Jalankan: `bun test apps/be-hono/src/lib/admin-org.test.ts`
 */
import { describe, expect, mock, test } from "bun:test";
import { getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import {
  auditLog,
  people,
  roleAssignments,
  roles,
  tenantUsers,
  tenants,
  users,
} from "@beaconhs/db/schema";
import { createSsoSessionCookie } from "./session";

// Env uji lokal (nilai palsu khusus test, BUKAN secret produksi).
process.env.APP_URL = "http://localhost:4000";
process.env.HSE_APP_SECRET = `test-${"x".repeat(48)}`;
process.env.SSO_AUTHORIZATION_URL = "https://sso.example.test/authorize";
process.env.SSO_TOKEN_URL = "https://sso.example.test/token";
process.env.SUPABASE_ANON_KEY = "test-anon-key-bukan-asli";
process.env.SUPERADMIN_DATABASE_URL = "postgresql://test:test@localhost:5432/test";

const ADMIN_USER = "user-admin-uji-1";
const BUDI_USER = "user-budi-uji-1";
const SARI_USER = "user-sari-uji-1";
const OTHER_TENANT = "12121212-1212-4121-8121-121212121212";
const OTHER_MEMBER = "34343434-3434-4343-8343-343434343434";
const PERSON_BUDI = "55555555-5555-4555-8555-555555555555";
const RANDOM_UUID = "99999999-9999-4999-8999-999999999999";

type Row = Record<string, any>;

const state: {
  tenants: Row[];
  tenantUsers: Row[];
  users: Row[];
  people: Row[];
  audits: Row[];
  roles: Row[];
  roleAssignments: Row[];
} = {
  tenants: [],
  tenantUsers: [],
  users: [],
  people: [],
  audits: [],
  roles: [],
  roleAssignments: [],
};

const D1 = new Date("2026-01-01T01:00:00.000Z");
const D2 = new Date("2026-01-02T01:00:00.000Z");
const D3 = new Date("2026-01-03T01:00:00.000Z");

function resetState() {
  state.tenants = [];
  state.tenantUsers = [];
  state.audits = [];
  state.roles = [];
  state.roleAssignments = [];
  state.users = [
    { id: ADMIN_USER, name: "Admin Uji", email: "admin@example.test", supabaseSub: "sub-secret-admin", isSuperAdmin: true, createdAt: D3, updatedAt: D3 },
    { id: BUDI_USER, name: "Budi Uji", email: "budi@example.test", supabaseSub: "sub-secret-budi", isSuperAdmin: false, createdAt: D2, updatedAt: D2 },
    { id: SARI_USER, name: "Sari Uji", email: "sari@example.test", supabaseSub: "sub-secret-sari", isSuperAdmin: false, createdAt: D1, updatedAt: D1 },
  ];
  state.people = [
    { id: PERSON_BUDI, tenantId: RANDOM_UUID, userId: BUDI_USER, deletedAt: null, firstName: "Budi", lastName: "Uji" },
  ];
}

/** Ekstrak nilai param dari kondisi drizzle (pola general-nonadmin.test). */
function paramsOf(cond: unknown): unknown[] {
  const out: unknown[] = [];
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if ("value" in node && !("queryChunks" in node)) {
      // Param asli bernilai skalar; StringChunk (teks SQL) bernilai array →
      // dilewati agar "(" / " = " / " and " tidak ikut menjadi filter.
      if (!Array.isArray(node.value)) out.push(node.value);
      return;
    }
    if (Array.isArray(node.queryChunks)) node.queryChunks.forEach(walk);
  };
  walk(cond);
  return out;
}

/** Nilai param semantik dari kondisi drizzle (buang chunk teks SQL). */
function meaningfulParams(where: unknown): string[] {
  return paramsOf(where).filter(
    (v): v is string =>
      typeof v === "string" &&
      v.trim() !== "" &&
      !/^\s*(=|<>|!=|>=|<=|>|<|and|or|ilike|is|not|null|true|false)\s*$/i.test(v) &&
      !v.includes(" = "),
  );
}

function sourceRows(table: unknown): Row[] {
  if (table === tenants) return state.tenants;
  if (table === tenantUsers) return state.tenantUsers;
  if (table === users) return state.users;
  if (table === people) return state.people;
  if (table === auditLog) return state.audits;
  if (table === roles) return state.roles;
  if (table === roleAssignments) return state.roleAssignments;
  return [];
}

function projectRow(row: Row, selection?: any): Row {
  if (!selection || typeof selection !== "object") return { ...row };
  const out: Row = {};
  for (const key of Object.keys(selection)) {
    out[key] = row[key] ?? null;
  }
  return out;
}

/* ----- Evaluator WHERE E1: hormati semantik SQL (termasuk NULL) -----
 * Mock lama mengabaikan WHERE cabang karyawan, sehingga bug predikat
 * `tenant_users.tenant_id = :tenantId` di WHERE (menetralisir LEFT JOIN:
 * baris non-anggota punya tenant_id NULL → `NULL = $x` UNKNOWN → ditolak)
 * lolos dari test. Evaluator ini menafsirkan kondisi drizzle produksi
 * terhadap baris hasil JOIN: `=` dengan salah satu sisi NULL = false,
 * `is null`/`is not null` sesuai nilai, `ilike` pola LIKE escaped. */
const EMPLOYEE_COLUMN_FIELDS = new Map<any, string>([
  [users.id, "userId"],
  [users.name, "name"],
  [users.email, "email"],
  [users.createdAt, "firstSeenAt"],
  [tenantUsers.id, "tuId"],
  [tenantUsers.tenantId, "tuTenantId"],
  [tenantUsers.status, "tuStatus"],
  [tenantUsers.displayRole, "tuDisplayRole"],
  [tenantUsers.joinedAt, "joinedAt"],
  [tenantUsers.invitedAt, "invitedAt"],
  [tenantUsers.removedAt, "removedAt"],
]);

function columnField(col: any): string | null {
  const direct = EMPLOYEE_COLUMN_FIELDS.get(col);
  if (direct) return direct;
  try {
    const key = `${getTableName(col.table)}.${col.keyAsName ?? col.name}`;
    const byTableKey: Record<string, string> = {
      "user.id": "userId",
      "user.name": "name",
      "user.email": "email",
      "user.createdAt": "firstSeenAt",
      "user.created_at": "firstSeenAt",
      "tenant_users.id": "tuId",
      "tenant_users.tenantId": "tuTenantId",
      "tenant_users.tenant_id": "tuTenantId",
      "tenant_users.status": "tuStatus",
      "tenant_users.joinedAt": "joinedAt",
      "tenant_users.joined_at": "joinedAt",
      "tenant_users.invitedAt": "invitedAt",
      "tenant_users.invited_at": "invitedAt",
      "tenant_users.removedAt": "removedAt",
      "tenant_users.removed_at": "removedAt",
    };
    return byTableKey[key] ?? null;
  } catch {
    return null;
  }
}

function columnValue(col: any, row: Row): unknown {
  const field = columnField(col);
  return field ? (row[field] ?? null) : null;
}

type SqlTok =
  | { k: "col"; col: any }
  | { k: "param"; v: unknown }
  | { k: "text"; t: string };

function flattenSql(node: any, out: SqlTok[] = []): SqlTok[] {
  // RHS `ilike` berupa string mentah langsung di queryChunks (bukan Param).
  if (typeof node === "string" || typeof node === "number") {
    if (node !== "") out.push({ k: "param", v: node });
    return out;
  }
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node.queryChunks)) {
    for (const chunk of node.queryChunks) flattenSql(chunk, out);
    return out;
  }
  if ("value" in node) {
    if (Array.isArray(node.value)) {
      const t = node.value.join("");
      if (t) out.push({ k: "text", t });
    } else {
      out.push({ k: "param", v: node.value });
    }
    return out;
  }
  if ("table" in node && "name" in node) {
    out.push({ k: "col", col: node });
    return out;
  }
  return out;
}

function escapeRegExpChar(ch: string): string {
  return /[.*+?^${}()|[\]\\]/.test(ch) ? `\\${ch}` : ch;
}

function likeMatches(value: unknown, pattern: unknown): boolean {
  if (value == null || pattern == null) return false;
  const pat = String(pattern);
  let re = "^";
  for (let i = 0; i < pat.length; i++) {
    const ch = pat[i]!;
    if (ch === "\\" && i + 1 < pat.length) re += escapeRegExpChar(pat[++i]!);
    else if (ch === "%") re += ".*";
    else if (ch === "_") re += ".";
    else re += escapeRegExpChar(ch);
  }
  return new RegExp(`${re}$`, "is").test(String(value));
}

function matchesWhere(where: unknown, row: Row): boolean {
  if (!where) return true;
  const toks = flattenSql(where).filter((t) => !(t.k === "text" && t.t.trim() === ""));
  let pos = 0;
  const peek = (): SqlTok | undefined => toks[pos];
  const isText = (t: SqlTok | undefined, needle: string): boolean =>
    !!t && t.k === "text" && t.t.trim() === needle;

  function parseOr(): boolean {
    let v = parseAnd();
    while (isText(peek(), "or")) {
      pos++;
      const r = parseAnd();
      v = v || r;
    }
    return v;
  }
  function parseAnd(): boolean {
    let v = parsePrimary();
    while (isText(peek(), "and")) {
      pos++;
      const r = parsePrimary();
      v = v && r;
    }
    return v;
  }
  function parsePrimary(): boolean {
    if (isText(peek(), "(")) {
      pos++;
      const v = parseOr();
      if (isText(peek(), ")")) pos++;
      return v;
    }
    const t = peek();
    if (!t || t.k !== "col") {
      throw new Error(`mock WHERE: token tak dikenal ${JSON.stringify(t)}`);
    }
    pos++;
    const lhs = columnValue(t.col, row);
    const opTok = peek();
    if (!opTok || opTok.k !== "text") throw new Error("mock WHERE: operator hilang");
    const op = opTok.t.trim().toLowerCase();
    pos++;
    if (op === "is null") return lhs == null;
    if (op === "is not null") return lhs != null;
    const rhsTok = toks[pos++];
    if (!rhsTok) throw new Error("mock WHERE: RHS hilang");
    const rhs =
      rhsTok.k === "col" ? columnValue(rhsTok.col, row) : rhsTok.k === "param" ? rhsTok.v : null;
    if (op === "=") {
      // SQL: NULL = x adalah UNKNOWN → WHERE menolak baris (inti regresi).
      if (lhs == null || rhs == null) return false;
      return String(lhs) === String(rhs);
    }
    if (op === "ilike") return likeMatches(lhs, rhs);
    throw new Error(`mock WHERE: operator tak didukung ${op}`);
  }

  const result = parseOr();
  if (pos !== toks.length) throw new Error("mock WHERE: sisa token tak terurai");
  return result;
}

/** Query E1 produksi terakhir yang tertangkap mock (join + where asli). */
let lastEmployeesQuery: {
  selection: any;
  joins: { kind: string; table: unknown; cond: unknown }[];
  where: unknown;
} | null = null;

const sqlMockDb: any = drizzle.mock();

/** Render query E1 tertangkap menjadi SQL via drizzle.mock().toSQL(). */
function employeesToSQL(): { sql: string; params: unknown[] } {
  if (!lastEmployeesQuery) throw new Error("query karyawan belum tertangkap mock");
  let q: any = sqlMockDb.select(lastEmployeesQuery.selection).from(users);
  for (const join of lastEmployeesQuery.joins) {
    q =
      join.kind === "inner"
        ? q.innerJoin(join.table, join.cond)
        : q.leftJoin(join.table, join.cond);
  }
  if (lastEmployeesQuery.where) q = q.where(lastEmployeesQuery.where);
  return q.toSQL() as { sql: string; params: unknown[] };
}

type CapturedJoin = { kind: string; table: unknown; cond: unknown };

function executeSelect(
  table: unknown,
  where: unknown,
  selection: any,
  limitN?: number,
  offsetN = 0,
  joins: CapturedJoin[] = [],
): Row[] {
  // E1 LEFT JOIN: base `user` + proyeksi keanggotaan (key `tuId`).
  // Tenant diambil dari ON-clause join pertama (bukan WHERE): di query
  // produksi tenant ditegakkan di ON (`tenant_users.tenant_id = $tenant`),
  // sedangkan WHERE kini hanya berisi q/status. Baris hasil JOIN lalu
  // difilter evaluator WHERE (semantik NULL) sebelum limit/offset.
  if (table === users && selection && "tuId" in selection) {
    lastEmployeesQuery = {
      selection,
      joins: joins.map((j) => ({ ...j })),
      where,
    };
    const joinCond = joins[0]?.cond;
    const joinParams = joinCond ? paramsOf(joinCond) : [];
    const tenantId =
      (joinParams.find((v): v is string => typeof v === "string") as string | undefined) ??
      null;
    const rows = state.users.map((u) => {
      const tu = tenantId
        ? state.tenantUsers.find((t) => t.userId === u.id && t.tenantId === tenantId)
        : state.tenantUsers.find((t) => t.userId === u.id);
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
    const filtered = where ? rows.filter((r) => matchesWhere(where, r)) : rows;
    return filtered.slice(offsetN, offsetN + (limitN ?? filtered.length));
  }
  // E5 INNER JOIN: base `tenant_users` + nama/email user (key `name`).
  if (table === tenantUsers && selection && "name" in selection) {
    const rows = state.tenantUsers
      .map((tu) => {
        const u = state.users.find((x) => x.id === tu.userId);
        if (!u) return null;
        return {
          tenantId: tu.tenantId,
          tenantUserId: tu.id,
          userId: u.id,
          status: tu.status,
          joinedAt: tu.joinedAt ?? null,
          invitedAt: tu.invitedAt ?? null,
          removedAt: tu.removedAt ?? null,
          createdAt: tu.createdAt ?? null,
          name: u.name,
          email: u.email,
        };
      })
      .filter(Boolean) as Row[];
    return rows.slice(offsetN, offsetN + (limitN ?? rows.length));
  }
  // Tabel tunggal: filter generik "setiap param string ada di nilai baris".
  // Chunk teks SQL ("", " = ", operator) dibuang — hanya nilai param semantik.
  const params = meaningfulParams(where);
  const filtered = sourceRows(table).filter((row) =>
    params.every((p) =>
      Object.values(row).some((v) => v !== null && v !== undefined && String(v) === p),
    ),
  );
  const projected = filtered.map((row) => projectRow(row, selection));
  return projected.slice(offsetN, offsetN + (limitN ?? projected.length));
}

function makeQuery(selection?: any, blind = false) {
  let currentTable: unknown;
  let where: unknown;
  let limitN: number | undefined;
  let offsetN = 0;
  const joins: CapturedJoin[] = [];
  const run = () =>
    blind && (currentTable === tenantUsers || currentTable === people)
      ? []
      : executeSelect(currentTable, where, selection, limitN, offsetN, joins);
  const q: any = {
    from: (t: unknown) => {
      currentTable = t;
      return q;
    },
    leftJoin: (t: unknown, cond: unknown) => {
      joins.push({ kind: "left", table: t, cond });
      return q;
    },
    innerJoin: (t: unknown, cond: unknown) => {
      joins.push({ kind: "inner", table: t, cond });
      return q;
    },
    where: (w: unknown) => {
      where = w;
      return q;
    },
    orderBy: () => q,
    limit: (n?: number) => {
      limitN = n;
      return q;
    },
    offset: (n?: number) => {
      if (typeof n === "number") offsetN = n;
      return q;
    },
    for: () => q,
    then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    catch: (rej: any) => Promise.resolve(run()).catch(rej),
  };
  return q;
}

function makeInsert(table: unknown) {
  return {
    values: (v: Row | Row[]) => {
      const list = (Array.isArray(v) ? v : [v]).map((row) => {
        const full = {
          createdAt: new Date(),
          updatedAt: new Date(),
          ...row,
        };
        const rows = sourceRows(table);
        if (rows !== state.audits || table === auditLog) rows.push(full);
        return full;
      });
      const p: any = Promise.resolve(list);
      p.returning = async () => list;
      p.onConflictDoNothing = () => {
        const q: any = Promise.resolve(list);
        q.returning = async () => list;
        return q;
      };
      return p;
    },
  };
}

function makeUpdate(table: unknown) {
  let values: Row = {};
  let where: unknown;
  const apply = (): Row[] => {
    const params = meaningfulParams(where);
    const row = sourceRows(table).find((r) =>
      params.every((p) =>
        Object.values(r).some((val) => val !== null && val !== undefined && String(val) === p),
      ),
    );
    if (!row) return [];
    Object.assign(row, values);
    return [{ ...row }];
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
    then: (res: any, rej: any) => Promise.resolve(apply()).then(res, rej),
    catch: (rej: any) => Promise.resolve(apply()).catch(rej),
  };
  return u;
}

const fakeDb: any = {
  select: (selection?: any) => makeQuery(selection, false),
  insert: (t: unknown) => makeInsert(t),
  update: (t: unknown) => makeUpdate(t),
  transaction: async (fn: (tx: unknown) => unknown) => fn(fakeDb),
};

// `getDb()` meniru FORCE RLS tanpa `app.tenant_id` (§6.8): tenant_users/people
// selalu kosong. Bukti fix: mapping G1 (kini `getAdminDb()`) tetap melihat.
const blindDb: any = {
  select: (selection?: any) => makeQuery(selection, true),
  insert: (t: unknown) => makeInsert(t),
  update: (t: unknown) => makeUpdate(t),
  transaction: async (fn: (tx: unknown) => unknown) => fn(blindDb),
};

mock.module("./db", () => ({
  getDb: () => blindDb,
  getAdminDb: () => fakeDb,
  withTenantDb: async (_tenantId: string, fn: (tx: unknown) => unknown) => fn(blindDb),
  checkCentralDb: async () => ({ ok: true }),
}));

const { Hono } = await import("hono");
const { adminOrgRoutes } = await import("../routes/v1/admin-org");
const { generalRoutes } = await import("../routes/v1/general");
const { clampPagination, derivedStatus, escapeLike, slugifyName } =
  await import("./admin-org");

const app = new Hono();
app.route("/v1/admin", adminOrgRoutes);
app.route("/v1/general", generalRoutes);

function cookieFor(userId: string, role = "user", scope = "UMUM", name = "Pengguna Uji"): string {
  return createSsoSessionCookie({
    userId,
    supabaseSub: `sub-${userId}`,
    email: `${userId}@example.test`,
    name,
    role,
    scope,
  }).split(";")[0] as string;
}

const ADMIN_COOKIE = cookieFor(ADMIN_USER, "admin", "HSE", "Admin Uji");
const BUDI_COOKIE = cookieFor(BUDI_USER);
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

async function setupTenant() {
  resetState();
  const created = await req("POST", "/v1/admin/tenants", {
    name: "Nathara",
    slug: "nathara",
    addSelf: true,
  });
  expect(created.status).toBe(201);
  const tenantId = String(created.json.data.id);
  const members = await req("GET", `/v1/admin/tenants/${tenantId}/members`);
  expect(members.status).toBe(200);
  const adminMemberId = String(members.json.data[0].tenantUserId);
  return { tenantId, adminMemberId };
}

describe("admin-org helpers murni (U1–U4)", () => {
  test("derivedStatus: removed menang; none untuk null", () => {
    expect(derivedStatus({ status: "active", removedAt: null })).toBe("active");
    expect(derivedStatus({ status: "active", removedAt: new Date() })).toBe("removed");
    expect(derivedStatus({ status: "invited", removedAt: null })).toBe("invited");
    expect(derivedStatus({ status: "suspended", removedAt: null })).toBe("suspended");
    expect(derivedStatus(null)).toBe("none");
  });

  test("slugify + escapeLike + clampPagination", () => {
    expect(slugifyName("Nathara HSE")).toBe("nathara-hse");
    expect(slugifyName("  Nathara   Indonesia ")).toBe("nathara-indonesia");
    expect(slugifyName("!!!")).toBe("");
    expect(escapeLike("a%b_c\\d")).toBe("a\\%b\\_c\\\\d");
    expect(clampPagination("0", "-1")).toEqual({ limit: 1, offset: 0 });
    expect(clampPagination("101", "5")).toEqual({ limit: 100, offset: 5 });
    expect(clampPagination("abc", null)).toEqual({ limit: 25, offset: 0 });
    expect(clampPagination(null, null)).toEqual({ limit: 25, offset: 0 });
  });
});

describe("guard A1 (N1/N2/N10/N15)", () => {
  test("anon → 401; non-admin → 403; CSRF asing → 403; admin DB kosong → 503", async () => {
    resetState();
    expect((await req("GET", "/v1/admin/tenants", undefined, null)).status).toBe(401);
    expect((await req("GET", "/v1/admin/employees", undefined, null)).status).toBe(401);
    expect(
      (await req("POST", "/v1/admin/tenants", { name: "Nathara" }, null)).status,
    ).toBe(401);

    expect((await req("GET", "/v1/admin/tenants", undefined, BUDI_COOKIE)).status).toBe(403);
    expect(
      (await req("POST", "/v1/admin/tenants", { name: "Nathara" }, BUDI_COOKIE)).status,
    ).toBe(403);

    const csrf = await req(
      "POST",
      "/v1/admin/tenants",
      { name: "Nathara" },
      ADMIN_COOKIE,
      "https://evil.example",
    );
    expect(csrf.status).toBe(403);
    expect(state.tenants).toHaveLength(0);

    const saved = process.env.SUPERADMIN_DATABASE_URL;
    delete process.env.SUPERADMIN_DATABASE_URL;
    try {
      const unavailable = await req("GET", "/v1/admin/tenants");
      expect(unavailable.status).toBe(503);
      expect(unavailable.json.error.code).toBe("admin_db_unavailable");
    } finally {
      process.env.SUPERADMIN_DATABASE_URL = saved;
    }
  });
});

describe("tenant lifecycle + karyawan + anggota (P1–P6, N3–N9, N12–N13)", () => {
  test("alur lengkap sesuai matriks SA-0029", async () => {
    resetState();

    // E3 — buat tenant pertama + self aktif + audit tanpa PII.
    const created = await req("POST", "/v1/admin/tenants", {
      name: "Nathara",
      slug: "nathara",
      addSelf: true,
    });
    expect(created.status).toBe(201);
    expect(created.json.data.slug).toBe("nathara");
    expect(created.json.data.memberCount).toBe(1);
    expect(created.json.data.activeMemberCount).toBe(1);
    const tenantId = String(created.json.data.id);
    expect(state.tenantUsers).toHaveLength(1);
    expect(state.tenantUsers[0]!.userId).toBe(ADMIN_USER);
    expect(state.tenantUsers[0]!.status).toBe("active");
    expect(state.audits.map((a) => a.action)).toContain("tenant.created");
    expect(state.audits.map((a) => a.action)).toContain("tenant.member.added");
    const auditJson = JSON.stringify(state.audits);
    expect(auditJson).not.toContain("@example.test");
    expect(auditJson).not.toContain("sub-secret");
    expect(auditJson).not.toContain("Admin Uji");

    // Tenant kedua → 409 tenant_exists (D-ORG-2).
    const second = await req("POST", "/v1/admin/tenants", { name: "Kedua" });
    expect(second.status).toBe(409);
    expect(second.json.error.code).toBe("tenant_exists");

    // E2 — daftar tenant.
    const list = await req("GET", "/v1/admin/tenants");
    expect(list.status).toBe(200);
    expect(list.json.total).toBe(1);
    expect(list.json.data[0].memberCount).toBe(1);

    // E4 — slug immutable 400; nama 200; arsip dengan anggota aktif 409 (D-ORG-4).
    expect(
      (await req("PATCH", `/v1/admin/tenants/${tenantId}`, { slug: "baru" })).status,
    ).toBe(400);
    const renamed = await req("PATCH", `/v1/admin/tenants/${tenantId}`, {
      name: "Nathara HSE",
    });
    expect(renamed.status).toBe(200);
    expect(renamed.json.data.name).toBe("Nathara HSE");
    expect(renamed.json.data.slug).toBe("nathara");
    const archive = await req("PATCH", `/v1/admin/tenants/${tenantId}`, {
      status: "archived",
    });
    expect(archive.status).toBe(409);
    expect(archive.json.error.code).toBe("tenant_has_active_members");

    // E1 — karyawan tanpa field sensitif (N12) + filter status/q (N13).
    const employees = await req("GET", "/v1/admin/employees");
    expect(employees.status).toBe(200);
    expect(employees.json.total).toBe(3);
    const employeesJson = JSON.stringify(employees.json);
    expect(employeesJson).not.toContain("sub-secret");
    expect(employeesJson).not.toContain("supabaseSub");
    expect(employeesJson).not.toContain("isSuperAdmin");
    expect(employeesJson).not.toContain("password");
    const adminRow = employees.json.data.find((r: any) => r.userId === ADMIN_USER);
    expect(adminRow.membership.status).toBe("active");
    expect(adminRow.membership.tenantName).toBe("Nathara HSE");
    const budiRow = employees.json.data.find((r: any) => r.userId === BUDI_USER);
    expect(budiRow.membership).toBeNull();
    const noneOnly = await req("GET", "/v1/admin/employees?status=none");
    expect(noneOnly.json.total).toBe(2);
    expect((await req("GET", "/v1/admin/employees?q=%25_")).status).toBe(200);

    // E5 — anggota awal hanya admin; tenant tak ada 404; param rusak 400.
    const members = await req("GET", `/v1/admin/tenants/${tenantId}/members`);
    expect(members.status).toBe(200);
    expect(members.json.total).toBe(1);
    const adminMemberId = String(members.json.data[0].tenantUserId);
    expect((await req("GET", `/v1/admin/tenants/${RANDOM_UUID}/members`)).status).toBe(404);
    expect((await req("GET", "/v1/admin/tenants/bukan-uuid/members")).status).toBe(400);

    // E6 — tambah Budi → active langsung (D-ORG-1 A); duplikat 409; asing 404/400.
    const addedBudi = await req("POST", `/v1/admin/tenants/${tenantId}/members`, {
      userId: BUDI_USER,
    });
    expect(addedBudi.status).toBe(201);
    expect(addedBudi.json.data.status).toBe("active");
    expect(addedBudi.json.data.joinedAt).toBeTruthy();
    const budiMemberId = String(addedBudi.json.data.tenantUserId);
    expect(
      (await req("POST", `/v1/admin/tenants/${tenantId}/members`, { userId: BUDI_USER })).status,
    ).toBe(409);
    expect(
      (await req("POST", `/v1/admin/tenants/${tenantId}/members`, { userId: "user-tidak-ada" })).status,
    ).toBe(404);
    expect(
      (
        await req("POST", `/v1/admin/tenants/${tenantId}/members`, {
          userId: SARI_USER,
          tenantId,
        })
      ).status,
    ).toBe(400);

    // §6.8 — mapping G1 kini melihat anggota (getDb buta RLS di fake ini).
    state.people[0]!.tenantId = tenantId;
    const mapping = await req("GET", "/v1/general/me/mapping", undefined, BUDI_COOKIE);
    expect(mapping.status).toBe(200);
    expect(mapping.json.mapped).toBe(true);
    expect(mapping.json.tenantUserId).toBe(budiMemberId);

    // E7 — suspend Budi → mapping inactive; aktifkan kembali → mapped.
    const suspended = await req(
      "PATCH",
      `/v1/admin/tenants/${tenantId}/members/${budiMemberId}`,
      { status: "suspended" },
    );
    expect(suspended.status).toBe(200);
    expect(suspended.json.data.status).toBe("suspended");
    const mappingInactive = await req("GET", "/v1/general/me/mapping", undefined, BUDI_COOKIE);
    expect(mappingInactive.json.mapped).toBe(false);
    expect(mappingInactive.json.status).toBe("inactive");
    expect(
      (
        await req("PATCH", `/v1/admin/tenants/${tenantId}/members/${budiMemberId}`, {
          status: "active",
        })
      ).status,
    ).toBe(200);

    // E8 — keluarkan Budi (soft) → tambah lagi 409 removed → PATCH reaktivasi 200.
    const removed = await req(
      "DELETE",
      `/v1/admin/tenants/${tenantId}/members/${budiMemberId}`,
    );
    expect(removed.status).toBe(200);
    expect(removed.json.data.status).toBe("removed");
    expect(removed.json.data.removedAt).toBeTruthy();
    expect(
      (await req("POST", `/v1/admin/tenants/${tenantId}/members`, { userId: BUDI_USER })).status,
    ).toBe(409);
    const reactivated = await req(
      "PATCH",
      `/v1/admin/tenants/${tenantId}/members/${budiMemberId}`,
      { status: "active" },
    );
    expect(reactivated.status).toBe(200);
    expect(reactivated.json.data.removedAt).toBeNull();

    // Anti self-lockout (N7).
    expect(
      (
        await req("PATCH", `/v1/admin/tenants/${tenantId}/members/${adminMemberId}`, {
          status: "suspended",
        })
      ).status,
    ).toBe(409);
    expect(
      (await req("DELETE", `/v1/admin/tenants/${tenantId}/members/${adminMemberId}`)).status,
    ).toBe(409);
  });

  test("member milik tenant lain → 404 (N9); anggota aktif terakhir → 409 last_member", async () => {
    const { tenantId } = await setupTenant();

    state.tenants.push({
      id: OTHER_TENANT, slug: "lain", name: "Lain", status: "active",
      createdAt: new Date(), updatedAt: new Date(),
    });
    state.tenantUsers.push({
      id: OTHER_MEMBER, tenantId: OTHER_TENANT, userId: SARI_USER,
      status: "active", joinedAt: new Date(), invitedAt: null, removedAt: null,
      createdAt: new Date(), updatedAt: new Date(),
    });
    const crossTenant = await req(
      "PATCH",
      `/v1/admin/tenants/${tenantId}/members/${OTHER_MEMBER}`,
      { status: "suspended" },
    );
    expect(crossTenant.status).toBe(404);

    // Hanya Budi aktif (admin bukan anggota) → DELETE Budi = last_member.
    resetState();
    state.tenants.push({
      id: tenantId, slug: "nathara", name: "Nathara", status: "active",
      createdAt: new Date(), updatedAt: new Date(),
    });
    const onlyMember = "66666666-6666-4666-8666-666666666666";
    state.tenantUsers.push({
      id: onlyMember, tenantId, userId: BUDI_USER,
      status: "active", joinedAt: new Date(), invitedAt: null, removedAt: null,
      createdAt: new Date(), updatedAt: new Date(),
    });
    const last = await req("DELETE", `/v1/admin/tenants/${tenantId}/members/${onlyMember}`);
    expect(last.status).toBe(409);
    expect(last.json.error.code).toBe("last_member");
  });
});

describe("E1 regresi LEFT JOIN: belum anggota tetap muncul (SA-0029 §5.1/§6.2)", () => {
  test("2 user + 1 tenant: default total=2 membership null; status none/active/suspended; q non-anggota; toSQL WHERE tanpa tenant_users.tenant_id", async () => {
    resetState();
    // Tepat 2 user untuk skenario regresi: admin (anggota aktif) + Budi (tanpa baris tenant_users).
    state.users = state.users.filter((u) => u.id === ADMIN_USER || u.id === BUDI_USER);
    const created = await req("POST", "/v1/admin/tenants", {
      name: "Nathara",
      slug: "nathara",
      addSelf: true,
    });
    expect(created.status).toBe(201);
    const tenantId = String(created.json.data.id);

    // Default: total=2 — non-anggota muncul dengan membership null ("Belum anggota").
    const all = await req("GET", "/v1/admin/employees");
    expect(all.status).toBe(200);
    expect(all.json.total).toBe(2);
    expect(all.json.data.find((r: any) => r.userId === ADMIN_USER).membership?.status).toBe("active");
    expect(all.json.data.find((r: any) => r.userId === BUDI_USER).membership).toBeNull();

    // status=none → hanya non-anggota.
    const none = await req("GET", "/v1/admin/employees?status=none");
    expect(none.json.total).toBe(1);
    expect(none.json.data[0].userId).toBe(BUDI_USER);
    expect(none.json.data[0].membership).toBeNull();

    // toSQL() dari query produksi yang tertangkap mock (request status=none):
    // predikat tenant HANYA di ON-clause LEFT JOIN, tidak ada di WHERE —
    // di WHERE ia akan menolak baris NULL dan menetralisir LEFT JOIN.
    const { sql } = employeesToSQL();
    const whereIdx = sql.indexOf(" where ");
    expect(whereIdx).toBeGreaterThan(-1);
    expect(sql.slice(0, whereIdx)).toContain('"tenant_users"."tenant_id" =');
    const whereClause = sql.slice(whereIdx);
    expect(whereClause).toContain('"tenant_users"."id" is null');
    expect(whereClause).not.toContain('"tenant_users"."tenant_id" =');

    // status=active → hanya anggota aktif.
    const active = await req("GET", "/v1/admin/employees?status=active");
    expect(active.json.total).toBe(1);
    expect(active.json.data[0].userId).toBe(ADMIN_USER);

    // status=suspended → kosong saat belum ada anggota suspended.
    expect((await req("GET", "/v1/admin/employees?status=suspended")).json.total).toBe(0);

    // q menyasar NON-anggota tetap ketemu (dengan membership null).
    const qNonMember = await req("GET", "/v1/admin/employees?q=budi");
    expect(qNonMember.json.total).toBe(1);
    expect(qNonMember.json.data[0].userId).toBe(BUDI_USER);
    expect(qNonMember.json.data[0].membership).toBeNull();

    // q menyasar anggota tetap membawa membership-nya.
    const qMember = await req("GET", "/v1/admin/employees?q=admin");
    expect(qMember.json.total).toBe(1);
    expect(qMember.json.data[0].membership?.status).toBe("active");

    // Budi menjadi anggota suspended: status=suspended ketemu Budi,
    // status=none kosong, default tetap total=2.
    state.tenantUsers.push({
      id: "77777777-7777-4777-8777-777777777777",
      tenantId,
      userId: BUDI_USER,
      status: "suspended",
      joinedAt: new Date(),
      invitedAt: null,
      removedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const suspended = await req("GET", "/v1/admin/employees?status=suspended");
    expect(suspended.json.total).toBe(1);
    expect(suspended.json.data[0].userId).toBe(BUDI_USER);
    expect(suspended.json.data[0].membership?.status).toBe("suspended");
    expect((await req("GET", "/v1/admin/employees?status=none")).json.total).toBe(0);
    expect((await req("GET", "/v1/admin/employees")).json.total).toBe(2);
  });
});

describe("E1 — proyeksi peran karyawan (display-only, tanpa migrasi)", () => {
  test("role_assignments → roles.key dipakai; tanpa penugasan → null; nama bersih utuh", async () => {
    resetState();
    const created = await req("POST", "/v1/admin/tenants", {
      name: "Nathara",
      slug: "nathara",
      addSelf: true,
    });
    const tenantId = String(created.json.data.id);
    const addedBudi = await req("POST", `/v1/admin/tenants/${tenantId}/members`, {
      userId: BUDI_USER,
    });
    expect(addedBudi.status).toBe(201);

    const adminTu = state.tenantUsers.find((t) => t.userId === ADMIN_USER)!;
    const budiTu = state.tenantUsers.find((t) => t.userId === BUDI_USER)!;
    state.roles = [
      { id: "role-admin", key: "admin" },
      { id: "role-member", key: "member" },
    ];
    state.roleAssignments = [
      { tenantId, tenantUserId: adminTu.id, roleKey: "admin" },
      { tenantId, tenantUserId: budiTu.id, roleKey: "member" },
    ];

    const res = await req("GET", "/v1/admin/employees");
    expect(res.status).toBe(200);
    const byId = (id: string) => res.json.data.find((r: any) => r.userId === id);
    expect(byId(ADMIN_USER).role).toBe("admin");
    expect(byId(BUDI_USER).role).toBe("member");
    expect(byId(SARI_USER).role).toBeNull();
    expect(byId(ADMIN_USER).name).toBe("Admin Uji");
    expect(JSON.stringify(res.json)).not.toContain("isSuperAdmin");
  });

  test("tanpa baris role_assignments: superadmin → admin, lainnya → null", async () => {
    resetState();
    const created = await req("POST", "/v1/admin/tenants", {
      name: "Nathara",
      slug: "nathara",
      addSelf: true,
    });
    expect(created.status).toBe(201);
    const res = await req("GET", "/v1/admin/employees");
    const byId = (id: string) => res.json.data.find((r: any) => r.userId === id);
    expect(byId(ADMIN_USER).role).toBe("admin");
    expect(byId(BUDI_USER).role).toBeNull();
  });

  test("SA-0039: display_role menang atas role_assignments + isSuperAdmin; NULL → fallback lama; nama bersih utuh", async () => {
    resetState();
    const created = await req("POST", "/v1/admin/tenants", {
      name: "Nathara",
      slug: "nathara",
      addSelf: true,
    });
    const tenantId = String(created.json.data.id);
    await req("POST", `/v1/admin/tenants/${tenantId}/members`, { userId: BUDI_USER });

    const adminTu = state.tenantUsers.find((t) => t.userId === ADMIN_USER)!;
    const budiTu = state.tenantUsers.find((t) => t.userId === BUDI_USER)!;
    adminTu.displayRole = "member"; // klaim terbaru non-admin mengalahkan legacy superadmin
    budiTu.displayRole = "admin"; // klaim terbaru admin mengalahkan penugasan member
    state.roles = [{ id: "role-admin", key: "admin" }, { id: "role-member", key: "member" }];
    state.roleAssignments = [
      { tenantId, tenantUserId: adminTu.id, roleKey: "admin" },
      { tenantId, tenantUserId: budiTu.id, roleKey: "member" },
    ];

    const res = await req("GET", "/v1/admin/employees");
    expect(res.status).toBe(200);
    const byId = (id: string) => res.json.data.find((r: any) => r.userId === id);
    expect(byId(ADMIN_USER).role).toBe("member");
    expect(byId(BUDI_USER).role).toBe("admin");
    expect(byId(SARI_USER).role).toBeNull(); // belum anggota → display_role tak dibaca
    expect(byId(ADMIN_USER).name).toBe("Admin Uji");
    expect(byId(BUDI_USER).name).toBe("Budi Uji");
    expect(JSON.stringify(res.json)).not.toContain("isSuperAdmin");
    expect(JSON.stringify(res.json)).not.toContain("tuDisplayRole");

    // Interim baris lama NULL → rantai lama (assigned → superadmin → null).
    adminTu.displayRole = null;
    budiTu.displayRole = null;
    const interim = await req("GET", "/v1/admin/employees");
    const byIdInterim = (id: string) => interim.json.data.find((r: any) => r.userId === id);
    expect(byIdInterim(ADMIN_USER).role).toBe("admin");
    expect(byIdInterim(BUDI_USER).role).toBe("member");
    expect(byIdInterim(SARI_USER).role).toBeNull();
  });
});
