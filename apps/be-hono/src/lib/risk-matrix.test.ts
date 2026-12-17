/**
 * SA-HSE-0033 P8 (E4) — U/P/N untuk editor matriks risiko
 * (`/v1/hazid-libraries/risk-matrix`) dan konsistensi P4 risk-summary.
 * Jalankan: `bun test apps/be-hono/src/lib/risk-matrix.test.ts`
 *
 * U  = validator strict 5×5, pemetaan band, perubahan band → summary.
 * P/N = integrasi HTTP `app.request` dengan layer `./db` diganti DB palsu
 *       in-memory (tenants/tenantUsers/apiKeys/auditLog + agregat hazard).
 *       TANPA DB sungguhan, TANPA secret produksi, TANPA PII di assert/log.
 * NOL migrasi, NOL permission baru (D33-18 = A), NOL enum baru.
 */
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  apiKeys,
  auditLog,
  tenantUsers,
  tenants,
  type RiskMatrixConfig,
} from "@beaconhs/db/schema";
import { buildRiskSummary, riskBandForScore } from "./hazid-risk";
import { riskMatrixBody } from "../schemas/hazid-libraries";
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
const OTHER_TENANT = "11111111-1111-4111-8111-111111111111";
const ADMIN = "user-admin-hse-matrix";
const ADMIN_OTHER = "user-admin-hse-matrix-other";
const A_ACTIVE = "aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const API_TOKEN = "bhs_live_matrixkey123456789";
const API_KEY_HASH = createHash("sha256").update(API_TOKEN).digest("hex");

type Row = Record<string, any>;
const state: {
  tenants: Row[];
  tenantUsers: Row[];
  apiKeys: Row[];
  audits: Row[];
  matrix: RiskMatrixConfig | null;
  otherMatrix: RiskMatrixConfig | null;
  hazards: Row[];
  assessments: Row[];
} = {
  tenants: [],
  tenantUsers: [],
  apiKeys: [],
  audits: [],
  matrix: null,
  otherMatrix: null,
  hazards: [],
  assessments: [],
};
const gucTenants: string[] = [];
const executed: Array<{ sql: string; params: unknown[] }> = [];

/** Sama persis `build5x5()` seed (nilai uji, bukan data produksi). */
function seededMatrix(): RiskMatrixConfig {
  const cells: Record<string, { score: number; label: string; color: string }> = {};
  const labels = ["Low", "Low", "Medium", "High", "Extreme"];
  const colors = ["#22c55e", "#86efac", "#eab308", "#f97316", "#dc2626"];
  for (let s = 0; s < 5; s += 1) {
    for (let l = 0; l < 5; l += 1) {
      const score = (s + 1) * (l + 1);
      const tier = score <= 4 ? 0 : score <= 8 ? 1 : score <= 12 ? 2 : score <= 19 ? 3 : 4;
      cells[`${s}:${l}`] = { score, label: labels[tier]!, color: colors[tier]! };
    }
  }
  return {
    axes: {
      severity: { values: ["Trivial", "Minor", "Moderate", "Major", "Catastrophic"] },
      likelihood: { values: ["Rare", "Unlikely", "Possible", "Likely", "Almost certain"] },
    },
    cells,
  };
}

function editedMatrix(label = "Tinggi"): RiskMatrixConfig {
  const matrix = seededMatrix();
  // Sel (0:0) adalah SATU-SATUNYA sel dengan skor 1 → band summary tidak ambigu.
  matrix.cells["0:0"] = { score: 1, label, color: "#dc2626" };
  return matrix;
}

function resetAll() {
  gucTenants.length = 0;
  executed.length = 0;
  state.matrix = seededMatrix();
  state.otherMatrix = seededMatrix();
  state.tenantUsers = [
    { tenantId: TENANT, userId: ADMIN, status: "active", removedAt: null },
    { tenantId: OTHER_TENANT, userId: ADMIN_OTHER, status: "active", removedAt: null },
  ];
  state.apiKeys = [
    {
      id: "key-matrix-read",
      tenantId: TENANT,
      keyHash: API_KEY_HASH,
      permissions: ["hazid.read.all"],
      revokedAt: null,
      expiresAt: null,
      lastUsedAt: null,
      builderTemplateIds: [],
    },
  ];
  state.audits = [];
  state.tenants = [
    { id: TENANT, slug: "demo", status: "active", riskMatrix: state.matrix },
    { id: OTHER_TENANT, slug: "asing", status: "active", riskMatrix: state.otherMatrix },
  ];
  state.assessments = [
    {
      id: A_ACTIVE,
      tenantId: TENANT,
      reviewStatus: "pending",
      locked: false,
      signingFrozenAt: null,
      deletedAt: null,
    },
  ];
  state.hazards = [
    { id: "h1", tenantId: TENANT, assessmentId: A_ACTIVE, postLikelihood: 1, postSeverity: 1 },
    { id: "h2", tenantId: TENANT, assessmentId: A_ACTIVE, postLikelihood: 3, postSeverity: 3 },
    // Tenant lain & soft-deleted → SELALU dikecualikan (isolasi P4 tetap utuh).
    { id: "h3", tenantId: OTHER_TENANT, assessmentId: A_ACTIVE, postLikelihood: 5, postSeverity: 5 },
  ];
  tableRows.clear();
  tableRows.set(tenants, state.tenants);
  tableRows.set(tenantUsers, state.tenantUsers);
  tableRows.set(apiKeys, state.apiKeys);
  tableRows.set(auditLog, state.audits);
}

const tableRows = new Map<any, Row[]>();
const camel = (value: string) => value.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());

function conditionsOf(where: unknown): { eq: Record<string, unknown[]>; nulls: string[] } {
  const out: { eq: Record<string, unknown[]>; nulls: string[] } = { eq: {}, nulls: [] };
  let column: string | null = null;
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (node.constructor?.name === "StringChunk") {
      const text = Array.isArray(node.value) ? node.value.join("") : String(node.value ?? "");
      if (/is\s+null/i.test(text) && column) out.nulls.push(column);
      return;
    }
    if (typeof node.name === "string" && node.table) {
      column = node.name;
      return;
    }
    if (node.constructor?.name === "Param") {
      if (column) (out.eq[column] ??= []).push(node.value);
      return;
    }
    if (Array.isArray(node.queryChunks)) node.queryChunks.forEach(walk);
  };
  walk(where);
  return out;
}

function matches(row: Row, where: unknown): boolean {
  if (!where) return true;
  const { eq, nulls } = conditionsOf(where);
  for (const [column, values] of Object.entries(eq)) {
    const actual = row[column] !== undefined ? row[column] : row[camel(column)];
    if (!values.some((value) => value instanceof Date ? actual?.getTime?.() === value.getTime() : actual === value)) {
      return false;
    }
  }
  for (const column of nulls) {
    const actual = row[column] !== undefined ? row[column] : row[camel(column)];
    if (actual != null) return false;
  }
  return true;
}

function makeQuery(op: "select" | "insert" | "update", initialTable: any = null) {
  let table: any = initialTable;
  let where: unknown = null;
  let inserted: Row | null = null;
  let updated: Row | null = null;
  const query: any = {
    from: (value: any) => {
      table = value;
      return query;
    },
    innerJoin: () => query,
    where: (value: unknown) => {
      where = value;
      return query;
    },
    values: (value: Row) => {
      inserted = value;
      return query;
    },
    set: (value: Row) => {
      updated = value;
      return query;
    },
    returning: () => query,
    limit: () => query,
    then: (resolve: any, reject: any) => {
      const rows = tableRows.get(table) ?? [];
      let result: Row[] = [];
      if (op === "select") {
        result = rows.filter((row) => matches(row, where)).map((row) => ({ ...row }));
        if (table === apiKeys) {
          result = result.map((row) => ({ key: row, tenantStatus: "active" }));
        }
      } else if (op === "insert" && inserted) {
        const row = { ...inserted };
        rows.push(row);
        result = [{ ...row }];
      } else if (op === "update" && updated) {
        const targets = rows.filter((row) => matches(row, where));
        for (const row of targets) Object.assign(row, updated);
        result = targets.map((row) => ({ ...row }));
      }
      return Promise.resolve(result).then(resolve, reject);
    },
    catch: (reject: any) => Promise.resolve([]).catch(reject),
  };
  return query;
}

/** Render `SQL.queryChunks` drizzle → teks + param (tanpa koneksi DB). */
function parseSql(sqlObj: any): { sql: string; params: unknown[] } {
  const params: unknown[] = [];
  const parts: string[] = [];
  for (const chunk of sqlObj?.queryChunks ?? []) {
    if (chunk?.constructor?.name === "StringChunk" && Array.isArray(chunk.value)) {
      parts.push(chunk.value.join(""));
    } else if (Array.isArray(chunk?.queryChunks)) {
      const nested = parseSql(chunk);
      parts.push(nested.sql);
      params.push(...nested.params);
    } else {
      parts.push(`$${params.length + 1}`);
      params.push(chunk);
    }
  }
  return { sql: parts.join(""), params };
}

function fakeAggregate(sqlObj: any) {
  const { sql: text, params } = parseSql(sqlObj);
  executed.push({ sql: text, params });
  const tenantId = params[0];
  const groups = new Map<number | null, number>();
  for (const h of state.hazards) {
    if (h.tenantId !== tenantId) continue;
    const a = state.assessments.find((row) => row.id === h.assessmentId);
    if (!a || a.tenantId !== tenantId || a.deletedAt || a.locked || a.signingFrozenAt) continue;
    const score = h.postLikelihood == null || h.postSeverity == null
      ? null
      : Number(h.postLikelihood) * Number(h.postSeverity);
    groups.set(score, (groups.get(score) ?? 0) + 1);
  }
  return { rows: [...groups].map(([score, n]) => ({ score, n })) };
}

const fakeDb: any = {
  select: () => makeQuery("select"),
  insert: (table: any) => makeQuery("insert", table),
  update: (table: any) => makeQuery("update", table),
  execute: async (q: any) => fakeAggregate(q),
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
const { hazidLibrariesRoutes } = await import("../routes/v1/hazid-libraries");
const { hazidRiskRoutes } = await import("../routes/v1/hazid-risk");
const app = new Hono();
app.route("/v1/hazid-libraries", hazidLibrariesRoutes);
app.route("/v1/hazard-assessments", hazidRiskRoutes);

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
const ADMIN_OTHER_COOKIE = cookieFor(ADMIN_OTHER);
const NON_HSE_COOKIE = cookieFor(ADMIN, "user", "UMUM");
const ORIGIN = "http://localhost:4000";

async function req(
  method: string,
  path: string,
  options: { cookie?: string | null; token?: string; body?: unknown; origin?: string } = {},
) {
  const { token, body, origin = ORIGIN } = options;
  const cookie = options.cookie === undefined ? (token ? null : ADMIN_COOKIE) : options.cookie;
  const headers: Record<string, string> = { origin };
  if (cookie) headers.cookie = cookie;
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await app.request(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}

beforeEach(resetAll);

/* ----------------------------------- U ----------------------------------- */
describe("U — validator & pemetaan band E4", () => {
  test("E-U2 validator menerima matriks seed & matriks band Indonesia", () => {
    expect(riskMatrixBody.safeParse(seededMatrix()).success).toBe(true);
    expect(riskMatrixBody.safeParse(editedMatrix()).success).toBe(true);
  });

  test("E-N5 sumbu bukan 5 / sel kurang / kunci asing / server-managed → 400", () => {
    const base = seededMatrix();
    const badAxes = structuredClone(base);
    badAxes.axes.severity.values.pop();
    expect(riskMatrixBody.safeParse(badAxes).success).toBe(false);

    const missingCell = structuredClone(base);
    delete missingCell.cells["2:2"];
    expect(riskMatrixBody.safeParse(missingCell).success).toBe(false);

    const extraCell = structuredClone(base);
    extraCell.cells["5:5"] = { score: 36, label: "High", color: "#dc2626" };
    expect(riskMatrixBody.safeParse(extraCell).success).toBe(false);

    const wrongScore = structuredClone(base);
    wrongScore.cells["0:0"] = { score: 6, label: "Low", color: "#22c55e" };
    expect(riskMatrixBody.safeParse(wrongScore).success).toBe(false);

    const badColor = structuredClone(base);
    badColor.cells["0:0"] = { score: 1, label: "Low", color: "merah" };
    expect(riskMatrixBody.safeParse(badColor).success).toBe(false);

    expect(
      riskMatrixBody.safeParse({ ...base, tenantId: TENANT }).success,
    ).toBe(false);
    expect(riskMatrixBody.safeParse({ ...base, id: "x" }).success).toBe(false);
  });

  test("band summary mengikuti matriks yang diedit (tanpa cache)", () => {
    const before = seededMatrix();
    const after = editedMatrix();
    expect(riskBandForScore(1, before)).toBe("low");
    expect(riskBandForScore(1, after)).toBe("high");
    const row = [{ score: 1, count: 1 }];
    expect(
      buildRiskSummary({ basis: "post", activeOnly: true, rows: row, matrix: before })
        .bands.find((b) => b.key === "low")!.count,
    ).toBe(1);
    expect(
      buildRiskSummary({ basis: "post", activeOnly: true, rows: row, matrix: after })
        .bands.find((b) => b.key === "high")!.count,
    ).toBe(1);
  });
});

/* --------------------------------- P / N --------------------------------- */
describe("P/N — endpoint risk-matrix & konsistensi P4", () => {
  test("E-P6 GET mengembalikan matriks seed tenant (bukan tenant lain)", async () => {
    const { status, json } = await req("GET", "/v1/hazid-libraries/risk-matrix");
    expect(status).toBe(200);
    expect(json.configured).toBe(true);
    expect(Object.keys(json.data.cells)).toHaveLength(25);
    expect(json.data.axes.severity.values).toHaveLength(5);
    expect(gucTenants).toEqual([TENANT]);
  });

  test("E-P6 PATCH valid → GET ulang berubah + tepat 1 audit tanpa PII", async () => {
    const next = editedMatrix();
    const saved = await req("PATCH", "/v1/hazid-libraries/risk-matrix", { body: next });
    expect(saved.status).toBe(200);
    expect(saved.json.updated).toBe(true);

    const reread = await req("GET", "/v1/hazid-libraries/risk-matrix");
    expect(reread.status).toBe(200);
    expect(reread.json.data.cells["0:0"].label).toBe("Tinggi");

    expect(state.audits).toHaveLength(1);
    const audit = state.audits[0]!;
    expect(audit.tenantId).toBe(TENANT);
    expect(audit.entityType).toBe("tenant_risk_matrix");
    expect(audit.entityId).toBe(TENANT);
    expect(audit.action).toBe("update");
    expect(audit.metadata.fields).toEqual(["axes", "cells"]);
    const auditText = JSON.stringify(state.audits[0]);
    expect(auditText).not.toContain("Tinggi");
    expect(auditText).not.toContain("Catastrophic");
  });

  test("summary P4 memakai matriks baru setelah PATCH (tanpa cache basi)", async () => {
    const before = await req("GET", "/v1/hazard-assessments/risk-summary");
    expect(before.status).toBe(200);
    expect(before.json.bands.find((b: any) => b.key === "high")!.count).toBe(0);
    expect(before.json.bands.find((b: any) => b.key === "medium")!.count).toBe(1);

    expect(
      (await req("PATCH", "/v1/hazid-libraries/risk-matrix", { body: editedMatrix() })).status,
    ).toBe(200);

    const after = await req("GET", "/v1/hazard-assessments/risk-summary");
    expect(after.status).toBe(200);
    expect(after.json.source).toBe("matrix");
    // score 1 (sel 0:0) sekarang Tinggi; score 9 tetap Sedang.
    expect(after.json.bands.find((b: any) => b.key === "high")!.count).toBe(1);
    expect(after.json.bands.find((b: any) => b.key === "medium")!.count).toBe(1);
  });

  test("E-N1 anon 401, non-HSE 403 (baca & tulis)", async () => {
    expect((await req("GET", "/v1/hazid-libraries/risk-matrix", { cookie: null })).status).toBe(401);
    expect(
      (await req("PATCH", "/v1/hazid-libraries/risk-matrix", {
        cookie: null,
        body: seededMatrix(),
      })).status,
    ).toBe(401);
    expect(
      (await req("GET", "/v1/hazid-libraries/risk-matrix", { cookie: NON_HSE_COOKIE })).status,
    ).toBe(403);
    expect(
      (await req("PATCH", "/v1/hazid-libraries/risk-matrix", {
        cookie: NON_HSE_COOKIE,
        body: seededMatrix(),
      })).status,
    ).toBe(403);
  });

  test("E-N1 API-key baca-saja: GET 200, PATCH 403 (admin.settings.manage)", async () => {
    expect(
      (await req("GET", "/v1/hazid-libraries/risk-matrix", { token: API_TOKEN })).status,
    ).toBe(200);
    expect(
      (await req("PATCH", "/v1/hazid-libraries/risk-matrix", {
        token: API_TOKEN,
        body: seededMatrix(),
      })).status,
    ).toBe(403);
    expect(state.audits).toHaveLength(0);
  });

  test("E-N4/E-N5 body invalid → 400 (skor, sel hilang, sumbu, server-managed)", async () => {
    const bad = structuredClone(seededMatrix());
    bad.cells["3:3"] = { score: 1, label: "Low", color: "#22c55e" };
    expect((await req("PATCH", "/v1/hazid-libraries/risk-matrix", { body: bad })).status).toBe(400);

    const missing = structuredClone(seededMatrix());
    delete missing.cells["4:4"];
    expect((await req("PATCH", "/v1/hazid-libraries/risk-matrix", { body: missing })).status).toBe(400);

    expect(
      (await req("PATCH", "/v1/hazid-libraries/risk-matrix", {
        body: { ...seededMatrix(), updatedAt: new Date().toISOString() },
      })).status,
    ).toBe(400);
    expect(state.audits).toHaveLength(0);
  });

  test("E-N6 tenant isolation: PATCH tenant A tidak menyentuh matriks tenant B", async () => {
    const otherBefore = structuredClone(state.otherMatrix!);
    expect(
      (await req("PATCH", "/v1/hazid-libraries/risk-matrix", { body: editedMatrix() })).status,
    ).toBe(200);
    expect(state.tenants.find((t) => t.id === TENANT)!.riskMatrix.cells["0:0"].label).toBe("Tinggi");
    expect(state.tenants.find((t) => t.id === OTHER_TENANT)!.riskMatrix).toEqual(otherBefore);
    expect(gucTenants.every((tenant) => tenant === TENANT)).toBe(true);
  });

  test("admin tenant B mengubah matriksnya sendiri (GUC = tenant sesi)", async () => {
    const matrix = editedMatrix("Sedang");
    expect(
      (await req("PATCH", "/v1/hazid-libraries/risk-matrix", {
        cookie: ADMIN_OTHER_COOKIE,
        body: matrix,
      })).status,
    ).toBe(200);
    expect(gucTenants).toEqual([OTHER_TENANT]);
    expect(state.tenants.find((t) => t.id === OTHER_TENANT)!.riskMatrix.cells["0:0"].label).toBe("Sedang");
    expect(state.tenants.find((t) => t.id === TENANT)!.riskMatrix.cells["0:0"].label).toBe("Low");
    expect(state.audits[0]!.tenantId).toBe(OTHER_TENANT);
  });
});
