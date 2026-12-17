/**
 * SA-HSE-0033 P9 — U/P/N untuk ekspor audit (D33-14=A, D33-15=A).
 * Jalankan: `bun test apps/be-hono/src/lib/audit-export.test.ts`
 *
 * U  = proyeksi tanpa IP/User-Agent/before/after, metadata allow-list, window.
 * P  = integrasi HTTP `app.request`: CSV HIRA, list JSON, CSV audit, pagination,
 *      overflow. Layer `./db` diganti DB in-memory (TANPA DB sungguhan/secret).
 * N  = 401/403, API-key tanpa `admin.audit.read`, tanggal invalid, isolasi tenant.
 */
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  apiKeys,
  auditLog,
  hazidAssessments,
  tenantUsers,
} from "@beaconhs/db/schema";
import {
  AUDIT_CSV_COLUMNS,
  AUDIT_MAX_ROWS,
  parseAuditWindow,
  projectAuditRow,
  safeAuditMetadata,
} from "./audit-export";
import { createSsoSessionCookie } from "./session";

process.env.APP_URL = "http://localhost:4000";
process.env.HSE_APP_SECRET = `test-${"z".repeat(48)}`;
process.env.SSO_AUTHORIZATION_URL = "https://sso.example.test/authorize";
process.env.SSO_TOKEN_URL = "https://sso.example.test/token";
process.env.SUPABASE_ANON_KEY = "test-anon-key-bukan-asli";
process.env.R2_ENDPOINT = "https://r2.example.test";
process.env.R2_ACCESS_KEY_ID = "test-access-bukan-asli";
process.env.R2_SECRET_ACCESS_KEY = "test-secret-bukan-asli";
process.env.R2_BUCKET = "nathara-hse";

const TENANT = "22222222-2222-4222-8222-222222222222";
const OTHER = "11111111-1111-4111-8111-111111111111";
const ADMIN = "user-admin-hse-audit";
const API_TOKEN = "bhs_live_auditkey123456789";
const API_HASH = createHash("sha256").update(API_TOKEN).digest("hex");
const FROM = "2026-12-01";
const TO = "2026-12-17";

type Row = Record<string, any>;
const state: { tenantUsers: Row[]; apiKeys: Row[]; audits: Row[]; assessments: Row[] } = {
  tenantUsers: [],
  apiKeys: [],
  audits: [],
  assessments: [],
};
const gucTenants: string[] = [];
const tableRows = new Map<any, Row[]>();

function auditRow(id: string, extra: Row = {}): Row {
  return {
    id,
    tenantId: TENANT,
    actorUserId: "user-actor-1",
    actorIp: "203.0.113.77",
    actorUserAgent: "Mozilla/5.0 (PII)",
    entityType: "hazard_assessment",
    entityId: "aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1",
    action: "review",
    dedupKey: `dedup-${id}`,
    summary: "hazard assessment review: pending -> approved",
    before: { reviewStatus: "pending", signerName: "Nama Pegawai" },
    after: { reviewStatus: "approved", signerName: "Nama Pegawai" },
    metadata: { revision: 2, principal: "session", from: "pending", to: "approved", signerName: "Rahasia" },
    occurredAt: new Date("2026-12-10T08:00:00.000Z"),
    ...extra,
  };
}

function assessmentRow(ref: string, extra: Row = {}): Row {
  return {
    id: `assess-${ref}`,
    tenantId: TENANT,
    reference: ref,
    jobScope: "Kerja ketinggian di area produksi",
    occurredAt: new Date("2026-12-09T01:02:03.000Z"),
    locationOnSite: "Gedung A lantai 2",
    assessmentTypeId: "type-hira-1",
    reviewStatus: "pending",
    signingRevision: 1,
    signingFrozenAt: null,
    locked: false,
    reviewedAt: null,
    reviewNote: "Catatan pribadi yang tidak boleh tampil di CSV",
    createdAt: new Date("2026-12-08T00:00:00.000Z"),
    deletedAt: null,
    ...extra,
  };
}

function resetAll() {
  gucTenants.length = 0;
  state.tenantUsers.length = 0;
  state.tenantUsers.push({ tenantId: TENANT, userId: ADMIN, status: "active", removedAt: null });
  state.apiKeys.length = 0;
  state.apiKeys.push({
    id: "key-audit",
    tenantId: TENANT,
    keyHash: API_HASH,
    permissions: ["hazid.read.all"],
    revokedAt: null,
    expiresAt: null,
  });
  state.audits.length = 0;
  state.audits.push(auditRow("audit-1"), auditRow("audit-2", { occurredAt: new Date("2026-12-11T08:00:00Z") }));
  state.audits.push(auditRow("audit-other", { tenantId: OTHER, summary: "RAHASIA TENANT LAIN" }));
  state.assessments.length = 0;
  state.assessments.push(
    assessmentRow("HAZ-2026-0001"),
    assessmentRow("HAZ-2026-0002", { reviewStatus: "approved", locked: true }),
    assessmentRow("HAZ-OTHER", { tenantId: OTHER, reference: "HAZ-ASING" }),
  );
  tableRows.clear();
  tableRows.set(tenantUsers, state.tenantUsers);
  tableRows.set(apiKeys, state.apiKeys);
  tableRows.set(auditLog, state.audits);
  tableRows.set(hazidAssessments, state.assessments);
}

function conditionsOf(where: unknown): { eq: Record<string, unknown[]>; gte: Record<string, unknown[]>; lte: Record<string, unknown[]>; nulls: string[] } {
  const out = { eq: {} as Record<string, unknown[]>, gte: {} as Record<string, unknown[]>, lte: {} as Record<string, unknown[]>, nulls: [] as string[] };
  let column: string | null = null;
  let op: "eq" | "gte" | "lte" = "eq";
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (node.constructor?.name === "StringChunk") {
      const text = Array.isArray(node.value) ? node.value.join("") : String(node.value ?? "");
      if (/is\s+null/i.test(text) && column) out.nulls.push(column);
      if (/>=/.test(text)) op = "gte";
      else if (/<=/.test(text)) op = "lte";
      return;
    }
    if (typeof node.name === "string" && node.table) {
      column = node.name;
      return;
    }
    if (node.constructor?.name === "Param") {
      if (column) (out[op][column] ??= []).push(node.value);
      return;
    }
    if (Array.isArray(node.queryChunks)) node.queryChunks.forEach(walk);
  };
  walk(where);
  return out;
}

function matches(row: Row, where: unknown): boolean {
  if (!where) return true;
  const { eq, gte, lte: lower, nulls } = conditionsOf(where);
  const value = (column: string) => row[column] !== undefined ? row[column] : row[column.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase())];
  for (const [column, values] of Object.entries(eq)) {
    if (!values.some((expected) => expected instanceof Date ? value(column)?.getTime?.() === expected.getTime() : value(column) === expected)) return false;
  }
  for (const [column, values] of Object.entries(gte)) {
    const actual = Number(value(column));
    if (!values.some((expected) => actual >= Number(expected))) return false;
  }
  for (const [column, values] of Object.entries(lower)) {
    const actual = Number(value(column));
    if (!values.some((expected) => actual <= Number(expected))) return false;
  }
  for (const column of nulls) if (value(column) != null) return false;
  return true;
}

function columnNameOf(node: any): string | null {
  if (!node || typeof node !== "object") return null;
  if (typeof node.name === "string" && node.table) return node.name;
  if (Array.isArray(node.queryChunks)) {
    for (const chunk of node.queryChunks) {
      const found = columnNameOf(chunk);
      if (found) return found;
    }
  }
  return null;
}

function makeQuery(op: "select" | "insert" | "update" | "delete", initialTable: any = null, selection: any = null) {
  let table: any = initialTable;
  let where: unknown = null;
  let order: any[] = [];
  let limit: number | null = null;
  let offset = 0;
  const query: any = {
    from: (value: any) => { table = value; return query; },
    innerJoin: () => query,
    where: (value: unknown) => { where = value; return query; },
    orderBy: (...values: any[]) => { order = values; return query; },
    limit: (value: number) => { limit = value; return query; },
    offset: (value: number) => { offset = value; return query; },
    values: () => query,
    set: () => query,
    returning: () => query,
    then: (resolve: any, reject: any) => {
      const rows = tableRows.get(table) ?? [];
      let result: Row[];
      if (selection && typeof selection === "object" && "c" in selection) {
        result = [{ c: rows.filter((row) => matches(row, where)).length }];
      } else if (op === "select") {
        result = rows.filter((row) => matches(row, where)).map((row) => ({ ...row }));
        if (table === apiKeys) result = result.map((row) => ({ key: row, tenantStatus: "active" }));
        if (order.length > 0) {
          const specs = order.map((node: any) => {
            const chunks = node?.queryChunks ?? [];
            const descending = chunks.some((chunk: any) => /desc/i.test(Array.isArray(chunk.value) ? chunk.value.join("") : String(chunk.value ?? "")));
            return { name: columnNameOf(node), descending };
          });
          result.sort((a, b) => {
            for (const spec of specs) {
              if (!spec.name) continue;
              const av = a[spec.name] instanceof Date ? a[spec.name].getTime() : a[spec.name];
              const bv = b[spec.name] instanceof Date ? b[spec.name].getTime() : b[spec.name];
              if (av === bv) continue;
              return (av > bv ? 1 : -1) * (spec.descending ? -1 : 1);
            }
            return 0;
          });
        }
        result = result.slice(offset, limit === null ? undefined : offset + limit);
      } else {
        result = [];
      }
      return Promise.resolve(result).then(resolve, reject);
    },
    catch: (reject: any) => Promise.resolve([]).catch(reject),
  };
  return query;
}

const fakeDb: any = {
  select: (selection: any = null) => makeQuery("select", null, selection),
  insert: (table: any) => makeQuery("insert", table),
  update: (table: any) => makeQuery("update", table),
  delete: (table: any) => makeQuery("delete", table),
  execute: async () => ({ rows: [] }),
};

mock.module("./db", () => ({
  getDb: () => fakeDb,
  getAdminDb: () => fakeDb,
  withTenantDb: async (tenantId: string, fn: (tx: unknown) => unknown) => {
    gucTenants.push(tenantId);
    return fn(fakeDb);
  },
  checkCentralDb: async () => ({ ok: true }),
}));

const { Hono } = await import("hono");
const { auditLogRoutes } = await import("../routes/v1/audit-log");
const { exportCsvRoutes } = await import("../routes/v1/exports-csv");
const app = new Hono();
app.route("/v1", auditLogRoutes);
app.route("/v1", exportCsvRoutes);

function cookieFor(userId: string, role = "admin", scope = "HSE"): string {
  return createSsoSessionCookie({
    userId,
    supabaseSub: `sub-${userId}`,
    email: `${userId}@example.test`,
    name: "Pengguna Uji",
    role,
    scope,
  }).split(";")[0] as string;
}
const ADMIN_COOKIE = cookieFor(ADMIN);
const NON_HSE_COOKIE = cookieFor(ADMIN, "user", "UMUM");
const ORIGIN = "http://localhost:4000";

async function req(path: string, options: { cookie?: string | null; token?: string; prefetch?: boolean } = {}) {
  const { cookie = ADMIN_COOKIE, token, prefetch } = options;
  const headers: Record<string, string> = { origin: ORIGIN };
  if (cookie) headers.cookie = cookie;
  if (token) headers.authorization = `Bearer ${token}`;
  if (prefetch) headers["next-router-prefetch"] = "1";
  const res = await app.request(`/v1${path}`, { method: "GET", headers });
  const text = await res.text();
  return {
    status: res.status,
    text,
    contentType: res.headers.get("content-type") ?? "",
    rowLimit: res.headers.get("x-nathara-export-row-limit"),
    json: () => JSON.parse(text) as any,
  };
}

beforeEach(resetAll);

/* ----------------------------------- U ----------------------------------- */
describe("U — redaksi audit D33-14 + window", () => {
  test("proyeksi TANPA IP/User-Agent/before/after/dedupKey", () => {
    const row = projectAuditRow(auditRow("audit-u"));
    const keys = Object.keys(row);
    for (const forbidden of ["actorIp", "actorUserAgent", "before", "after", "dedupKey"]) {
      expect(keys.includes(forbidden)).toBe(false);
    }
    expect(row.summary).toContain("pending -> approved");
    expect(row.actorUserId).toBe("user-actor-1");
    expect(Object.keys(row).sort()).toEqual(
      ["action", "actorUserId", "entityId", "entityType", "metadata", "occurredAt", "summary"].sort(),
    );
  });

  test("metadata hanya key allow-list + nilai primitif", () => {
    const safe = safeAuditMetadata({ revision: 3, principal: "apiKey", signerName: "Rahasia", nested: { a: 1 }, list: [1] });
    expect(safe).toEqual({ revision: 3, principal: "apiKey" });
  });

  test("kolom CSV audit tidak memuat field terlarang", () => {
    const labels = AUDIT_CSV_COLUMNS.map(([label]) => label.toLowerCase());
    for (const forbidden of ["ip", "user agent", "before", "after"]) {
      expect(labels.some((label) => label.includes(forbidden))).toBe(false);
    }
    expect(labels).toContain("summary");
  });

  test("window default 30 hari, Tolak rentang & tanggal invalid", () => {
    const now = new Date("2026-12-17T12:00:00.000Z");
    const ok = parseAuditWindow(new URLSearchParams(), now);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.toLabel).toBe("2026-12-17");
    expect(parseAuditWindow(new URLSearchParams("from=2026-12-17&to=2026-12-01"), now)).toEqual({ ok: false, reason: "range" });
    expect(parseAuditWindow(new URLSearchParams("from=2026-13-40"), now)).toEqual({ ok: false, reason: "invalid_date" });
    expect(parseAuditWindow(new URLSearchParams("from=2025-01-01&to=2026-12-17"), now)).toEqual({ ok: false, reason: "range" });
  });
});

/* ----------------------------------- P ----------------------------------- */
describe("P — CSV HIRA + list/ekspor audit", () => {
  test("F-P1 CSV HIRA 200, kolom aman, tanpa reviewNote", async () => {
    const res = await req(`/hazard-assessments/export.csv?from=${FROM}&to=${TO}`);
    expect(res.status).toBe(200);
    expect(res.contentType).toContain("text/csv");
    expect(res.text.split("\n")[0]).toContain("Job scope");
    expect(res.text).toContain("HAZ-2026-0001");
    expect(res.text).not.toContain("HAZ-ASING");
    expect(res.text).not.toContain("reviewNote");
    expect(res.text).not.toContain("Catatan pribadi");
  });

  test("F-P1b filter reviewStatus HIRA", async () => {
    const res = await req(`/hazard-assessments/export.csv?reviewStatus=approved`);
    expect(res.status).toBe(200);
    expect(res.text).toContain("HAZ-2026-0002");
    expect(res.text).not.toContain("HAZ-2026-0001");
  });

  test("F-P4 list JSON audit terpaginsi", async () => {
    const res = await req(`/audit-log?from=${FROM}&to=${TO}&limit=1&offset=1`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.total).toBe(2);
    expect(body.data).toHaveLength(1);
    expect(body.limit).toBe(1);
    expect(body.offset).toBe(1);
    expect(Object.keys(body.data[0] ?? {}).includes("actorIp")).toBe(false);
    expect(gucTenants).toContain(TENANT);
  });

  test("F-P2 ekspor CSV audit teredaksi + F-N6 tanpa IP/UA", async () => {
    const res = await req(`/audit-log/export.csv?from=${FROM}&to=${TO}`);
    expect(res.status).toBe(200);
    expect(res.contentType).toContain("text/csv");
    expect(res.text).toContain("Summary");
    expect(res.text).toContain("pending -> approved");
    expect(res.text).not.toContain("203.0.113.77");
    expect(res.text).not.toContain("Mozilla/5.0");
    expect(res.text).not.toContain("Nama Pegawai");
    expect(res.text).not.toContain("RAHASIA TENANT LAIN");
    expect(res.text).not.toContain("signerName");
    expect(res.text).toContain("principal");
  });

  test("F-P3 overflow 422 + header batas baris", async () => {
    state.audits.length = 0;
    for (let i = 0; i < AUDIT_MAX_ROWS + 1; i += 1) {
      state.audits.push(auditRow(`overflow-${i}`, { occurredAt: new Date("2026-12-12T00:00:00Z") }));
    }
    const res = await req(`/audit-log/export.csv?from=${FROM}&to=${TO}`);
    expect(res.status).toBe(422);
    expect(res.rowLimit).toBe(String(AUDIT_MAX_ROWS));
  });

  test("prefetch anchor tidak menjalankan query/audit", async () => {
    const before = gucTenants.length;
    const res = await req(`/audit-log/export.csv?from=${FROM}&to=${TO}`, { prefetch: true });
    expect(res.status).toBe(204);
    expect(gucTenants.length).toBe(before);
  });
});

/* ----------------------------------- N ----------------------------------- */
describe("N — guard, permission, tenant, validasi", () => {
  test("F-N1 non-HSE 403 & anon 401 (HIRA CSV + audit)", async () => {
    for (const path of ["/hazard-assessments/export.csv", "/audit-log", "/audit-log/export.csv"]) {
      expect((await req(path, { cookie: NON_HSE_COOKIE })).status).toBe(403);
      expect((await req(path, { cookie: null })).status).toBe(401);
    }
  });

  test("F-N2 API key tanpa admin.audit.read → 403", async () => {
    expect((await req(`/audit-log?from=${FROM}&to=${TO}`, { cookie: null, token: API_TOKEN })).status).toBe(403);
    expect((await req(`/audit-log/export.csv?from=${FROM}&to=${TO}`, { cookie: null, token: API_TOKEN })).status).toBe(403);
  });

  test("F-N3 from > to → 400; F-N4 tanggal invalid → 400", async () => {
    expect((await req("/audit-log?from=2026-12-17&to=2026-12-01")).status).toBe(400);
    expect((await req("/audit-log/export.csv?from=2026-99-99")).status).toBe(400);
  });

  test("F-N5 tenant lain tidak pernah muncul", async () => {
    const list = await req(`/audit-log?from=${FROM}&to=${TO}`);
    expect(list.text).not.toContain("RAHASIA TENANT LAIN");
    expect(list.text).toContain("pending -> approved");
    for (const tenant of gucTenants) expect(tenant).toBe(TENANT);
  });
});
