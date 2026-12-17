/**
 * SA-HSE-0033 P4 — U/P/N untuk `GET /v1/hazard-assessments/risk-summary`.
 * Jalankan: `bun test apps/be-hono/src/lib/hazid-risk.test.ts`
 *
 * U = pemetaan band murni (matrix tenant + fallback threshold + skor L×S).
 * P/N = integrasi HTTP `app.request` dengan layer `./db` diganti DB palsu
 * in-memory; tenantUsers + tenants + agregat SQL hazard/assessment. TANPA DB
 * sungguhan, TANPA secret produksi, TANPA PII di assert/log.
 */
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { tenants, tenantUsers } from "@beaconhs/db/schema";
import type { RiskMatrixConfig } from "@beaconhs/db/schema";
import { isHazidActive } from "./hazid-state";
import {
  buildRiskSummary,
  fallbackRiskBand,
  riskBandForScore,
  riskScore,
} from "./hazid-risk";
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
const ADMIN_USER = "user-admin-hse-risk";
const A_ACTIVE = "aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const A_APPROVED = "aaaaaaa2-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const A_LOCKED = "aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
const A_FROZEN = "aaaaaaa4-aaaa-4aaa-8aaa-aaaaaaaaaaa4";
const A_DELETED = "aaaaaaa5-aaaa-4aaa-8aaa-aaaaaaaaaaa5";
const A_OTHER = "aaaaaaa6-aaaa-4aaa-8aaa-aaaaaaaaaaa6";

type Row = Record<string, any>;
const state: {
  assessments: Row[];
  hazards: Row[];
  tenantUsers: Row[];
  matrix: RiskMatrixConfig | null;
} = { assessments: [], hazards: [], tenantUsers: [], matrix: null };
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
  return { axes: { severity: { values: [] }, likelihood: { values: [] } }, cells };
}

function assessment(id: string, extra: Row = {}): Row {
  return {
    id,
    tenantId: TENANT,
    reviewStatus: "pending",
    inProgress: false,
    locked: false,
    signingFrozenAt: null,
    deletedAt: null,
    ...extra,
  };
}

function hazard(id: string, assessmentId: string, extra: Row = {}): Row {
  return {
    id,
    tenantId: TENANT,
    assessmentId,
    preLikelihood: null,
    preSeverity: null,
    postLikelihood: null,
    postSeverity: null,
    ...extra,
  };
}

function resetAll() {
  gucTenants.length = 0;
  executed.length = 0;
  state.matrix = seededMatrix();
  state.tenantUsers = [
    { tenantId: TENANT, userId: ADMIN_USER, status: "active", removedAt: null },
  ];
  state.assessments = [
    assessment(A_ACTIVE),
    assessment(A_APPROVED, { reviewStatus: "approved" }),
    assessment(A_LOCKED, { locked: true }),
    assessment(A_FROZEN, { signingFrozenAt: new Date("2026-02-01T00:00:00.000Z") }),
    assessment(A_DELETED, { deletedAt: new Date("2026-02-02T00:00:00.000Z") }),
    assessment(A_OTHER, { tenantId: OTHER_TENANT }),
  ];
  state.hazards = [
    // Aktif, sudah dinilai: post=4 (Low), pre=25 (High/Extreme).
    hazard("h1", A_ACTIVE, { postLikelihood: 4, postSeverity: 1, preLikelihood: 5, preSeverity: 5 }),
    // Aktif, sedang: post=9 (Medium), pre=2 (Low).
    hazard("h2", A_ACTIVE, { postLikelihood: 3, postSeverity: 3, preLikelihood: 2, preSeverity: 1 }),
    // Aktif, rendah: post=1 (Low).
    hazard("h3", A_ACTIVE, { postLikelihood: 1, postSeverity: 1 }),
    // Aktif, TANPA post score → unrated (D-N5).
    hazard("h4", A_ACTIVE, { preLikelihood: 3, preSeverity: 2 }),
    // Non-aktif (approved/locked/frozen) → dikecualikan saat active=1.
    hazard("h5", A_APPROVED, { postLikelihood: 5, postSeverity: 5 }),
    hazard("h6", A_LOCKED, { postLikelihood: 1, postSeverity: 5 }),
    hazard("h7", A_FROZEN, { postLikelihood: 2, postSeverity: 2 }),
    // Soft-deleted → SELALU dikecualikan (D-N4).
    hazard("h8", A_DELETED, { postLikelihood: 3, postSeverity: 4 }),
    // Tenant lain → SELALU dikecualikan (D-N3).
    hazard("h9", A_OTHER, { postLikelihood: 5, postSeverity: 5 }),
  ];
}

/** Pasangkan kolom drizzle → nilai dari AST `where` (pola test P2). */
function condsOf(cond: unknown): { eq: Record<string, unknown[]> } {
  const out: { eq: Record<string, unknown[]> } = { eq: {} };
  let column: string | null = null;
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node.constructor?.name === "StringChunk") return;
    if (typeof node.name === "string" && node.table) { column = node.name; return; }
    if (node.constructor?.name === "Param") {
      if (column) (out.eq[column] ??= []).push(node.value);
      return;
    }
    if (Array.isArray(node.queryChunks)) node.queryChunks.forEach(walk);
  };
  walk(cond);
  return out;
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

/** Agregat SQL palsu: baca kondisi dari SQL yang dirender drizzle. */
function fakeAggregate(sqlObj: any) {
  const { sql: text, params } = parseSql(sqlObj);
  executed.push({ sql: text, params });
  const tenantId = params[0];
  const basis = text.includes("h.pre_likelihood") ? "pre" : "post";
  const active = text.includes("a.review_status = 'pending'");
  const groups = new Map<number | null, number>();
  for (const h of state.hazards) {
    const a = state.assessments.find((row) => row.id === h.assessmentId && row.tenantId === h.tenantId);
    if (!a || a.tenantId !== tenantId || a.deletedAt) continue;
    if (active && (a.reviewStatus !== "pending" || a.locked || a.signingFrozenAt)) continue;
    const l = basis === "pre" ? h.preLikelihood : h.postLikelihood;
    const s = basis === "pre" ? h.preSeverity : h.postSeverity;
    const score = l == null || s == null ? null : Number(l) * Number(s);
    groups.set(score, (groups.get(score) ?? 0) + 1);
  }
  return { rows: [...groups].map(([score, n]) => ({ score, n })) };
}

function makeQuery() {
  let table: unknown;
  let where: unknown;
  const q: any = {
    from: (t: unknown) => { table = t; return q; },
    where: (w: unknown) => { where = w; return q; },
    limit: () => q,
    then: (res: any, rej: any) => {
      const conds = where ? condsOf(where) : { eq: {} };
      let rows: Row[] = [];
      if (table === tenants) {
        const ids = conds.eq.id ?? [];
        rows = ids.includes(TENANT) ? [{ riskMatrix: state.matrix }] : [];
      } else if (table === tenantUsers) {
        const userIds = conds.eq.user_id ?? [];
        rows = state.tenantUsers.filter((r) => userIds.includes(r.userId)).map((r) => ({ ...r }));
      }
      return Promise.resolve(rows).then(res, rej);
    },
    catch: (rej: any) => Promise.resolve([]).catch(rej),
  };
  return q;
}

const fakeDb: any = {
  select: () => makeQuery(),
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
const { hazidRiskRoutes } = await import("../routes/v1/hazid-risk");
const app = new Hono();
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
const ADMIN_COOKIE = cookieFor(ADMIN_USER);
const NON_HSE_COOKIE = cookieFor(ADMIN_USER, "user", "UMUM");
const ORIGIN = "http://localhost:4000";

async function req(path: string, cookie: string | null = ADMIN_COOKIE) {
  const headers: Record<string, string> = { origin: ORIGIN };
  if (cookie) headers.cookie = cookie;
  const res = await app.request(path, { method: "GET", headers });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}

beforeEach(resetAll);

/* ----------------------------------- U ----------------------------------- */
describe("U — pemetaan band murni (D-U1..D-U3)", () => {
  test("D-U1 matrix tenant: semua 25 sel L×S terpetakan ke 3 band", () => {
    const matrix = seededMatrix();
    const counts: Record<"low" | "medium" | "high", number> = { low: 0, medium: 0, high: 0 };
    for (let l = 1; l <= 5; l += 1) {
      for (let s = 1; s <= 5; s += 1) {
        const score = l * s;
        const cell = matrix.cells[`${s - 1}:${l - 1}`]!;
        const expected: "low" | "medium" | "high" =
          cell.label === "Low" ? "low" : cell.label === "Medium" ? "medium" : "high";
        expect(riskBandForScore(score, matrix)).toBe(expected);
        counts[expected] += 1;
      }
    }
    expect(counts.low + counts.medium + counts.high).toBe(25);
  });

  test("D-U2 tanpa matrix → threshold ≤4 Rendah, ≤12 Sedang, >12 Tinggi", () => {
    expect(fallbackRiskBand(1)).toBe("low");
    expect(fallbackRiskBand(4)).toBe("low");
    expect(fallbackRiskBand(5)).toBe("medium");
    expect(fallbackRiskBand(12)).toBe("medium");
    expect(fallbackRiskBand(13)).toBe("high");
    expect(fallbackRiskBand(25)).toBe("high");
    expect(riskBandForScore(5, null)).toBe("medium");
    expect(riskBandForScore(4, { axes: { severity: { values: [] }, likelihood: { values: [] } }, cells: {} })).toBe("low");
  });

  test("D-U3 skor = L×S, input tak lengkap → null", () => {
    expect(riskScore(1, 5)).toBe(5);
    expect(riskScore(3, 3)).toBe(9);
    expect(riskScore(5, 5)).toBe(25);
    expect(riskScore(null, 3)).toBeNull();
    expect(riskScore(6, 3)).toBeNull();
  });

  test("agregat murni: rated + unrated = total, jumlah band = rated", () => {
    const out = buildRiskSummary({
      basis: "post",
      activeOnly: true,
      rows: [
        { score: 4, count: 2 },
        { score: 9, count: 3 },
        { score: 25, count: 1 },
        { score: null, count: 4 },
      ],
      matrix: null,
    });
    expect(out.total).toBe(10);
    expect(out.rated).toBe(6);
    expect(out.unrated).toBe(4);
    expect(out.bands.reduce((sum, band) => sum + band.count, 0)).toBe(6);
    expect(out.source).toBe("threshold");
    expect(out.matrixConfigured).toBe(false);
  });
});

/* --------------------------------- P / N --------------------------------- */
describe("P/N — endpoint risk-summary", () => {
  test("D-P1 admin 200: total = rated + unrated, band = rated, sumber matrix", async () => {
    const { status, json } = await req("/v1/hazard-assessments/risk-summary");
    expect(status).toBe(200);
    expect(json.basis).toBe("post");
    expect(json.activeOnly).toBe(true);
    expect(json.total).toBe(4); // h1,h2,h3 rated + h4 unrated
    expect(json.rated + json.unrated).toBe(json.total);
    expect(json.bands.reduce((sum: number, band: any) => sum + band.count, 0)).toBe(json.rated);
    expect(json.matrixConfigured).toBe(true);
    expect(json.source).toBe("matrix");
    expect(gucTenants).toEqual([TENANT]);
    expect(executed[0]!.params[0]).toBe(TENANT);
  });

  test("D-P2 basis=pre memakai kolom pre", async () => {
    const { status, json } = await req("/v1/hazard-assessments/risk-summary?basis=pre");
    expect(status).toBe(200);
    expect(json.basis).toBe("pre");
    expect(executed[0]!.sql).toContain("h.pre_likelihood");
    expect(executed[0]!.sql).not.toContain("h.post_likelihood");
    // h1 pre=25 → high; h2 pre=2 + h4 pre=6 → low (label matrix Low).
    expect(json.bands.find((b: any) => b.key === "high")!.count).toBe(1);
    expect(json.bands.find((b: any) => b.key === "low")!.count).toBe(2);
    expect(json.unrated).toBe(1); // h3 tanpa pre score
  });

  test("cakupan aktif = isHazidActive P3 (satu definisi dengan filter)", async () => {
    // Predikat SQL di route dipersamakan helper P3; uji ini mengunci bahwa
    // kedua jalur tidak pernah diverge (approved/locked/frozen/deleted = tidak aktif).
    const expectedIds = state.assessments
      .filter((a) => a.tenantId === TENANT)
      .filter(isHazidActive)
      .map((a) => a.id);
    expect(expectedIds).toEqual([A_ACTIVE]);
    const { json } = await req("/v1/hazard-assessments/risk-summary");
    expect(json.total).toBe(4); // hanya bahaya A_ACTIVE
  });

  test("D-P3 active=0: semua status non-deleted, tanpa predikat aktif", async () => {
    const { status, json } = await req("/v1/hazard-assessments/risk-summary?active=0");
    expect(status).toBe(200);
    expect(json.activeOnly).toBe(false);
    expect(executed[0]!.sql).not.toContain("a.review_status = 'pending'");
    // h1,h2,h3 rated + h4 unrated + h5,h6,h7 = 7 (h8 deleted, h9 tenant lain).
    expect(json.total).toBe(7);
  });

  test("D-N1 anon 401, non-HSE 403, admin 200", async () => {
    expect((await req("/v1/hazard-assessments/risk-summary", null)).status).toBe(401);
    expect((await req("/v1/hazard-assessments/risk-summary", NON_HSE_COOKIE)).status).toBe(403);
    expect((await req("/v1/hazard-assessments/risk-summary", ADMIN_COOKIE)).status).toBe(200);
  });

  test("D-N2 basis=foo / active=2 → 400", async () => {
    expect((await req("/v1/hazard-assessments/risk-summary?basis=foo")).status).toBe(400);
    expect((await req("/v1/hazard-assessments/risk-summary?active=2")).status).toBe(400);
  });

  test("D-N3 tenant isolation: GUC + parameter = tenant sesi", async () => {
    await req("/v1/hazard-assessments/risk-summary");
    expect(gucTenants.every((t) => t === TENANT)).toBe(true);
    expect(executed[0]!.params).toEqual([TENANT]);
    // h9 (tenant lain, score 25) tidak menaikkan band high.
    const { json } = await req("/v1/hazard-assessments/risk-summary");
    expect(json.bands.find((b: any) => b.key === "high")!.count).toBe(0);
  });

  test("D-N4 soft-deleted dikecualikan walau active=0", async () => {
    const { json } = await req("/v1/hazard-assessments/risk-summary?active=0");
    expect(executed[0]!.sql).toContain("a.deleted_at is null");
    expect(json.total).toBe(7); // bukan 8 (h8 soft-deleted)
  });

  test("D-N5 hazard tanpa post score masuk unrated, bukan Rendah", async () => {
    const { json } = await req("/v1/hazard-assessments/risk-summary");
    expect(json.unrated).toBe(1);
    expect(json.bands.find((b: any) => b.key === "low")!.count).toBe(2);
  });

  test("tanpa matrix tenant → sumber threshold", async () => {
    state.matrix = null;
    const { status, json } = await req("/v1/hazard-assessments/risk-summary");
    expect(status).toBe(200);
    expect(json.source).toBe("threshold");
    expect(json.matrixConfigured).toBe(false);
  });
});
