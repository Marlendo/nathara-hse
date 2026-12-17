/**
 * SA-HSE-0033 P2 — U/P/N pengajuan HIRA non-admin (D33-3..D33-7 A).
 * Integrasi HTTP `app.request` dengan layer `./db` diganti DB palsu in-memory
 * (tenantUsers/people/hazidAssessments/types/signatures/auditLog). R2 di-stub.
 * Jalankan: `bun test apps/be-hono/src/lib/hira-submission.test.ts`
 */
import { describe, expect, mock, test } from "bun:test";
import {
  auditLog,
  hazidAssessmentSignatures,
  hazidAssessmentTypes,
  hazidAssessments,
  people,
  tenantUsers,
} from "@beaconhs/db/schema";
import { hazidReference, HAZID_MANAGED_FIELDS } from "./hazid-workflow";
import { createSsoSessionCookie } from "./session";

// Env uji lokal (nilai palsu khusus test, BUKAN secret produksi).
process.env.APP_URL = "http://localhost:4000";
process.env.HSE_APP_SECRET = `test-${"y".repeat(48)}`;
process.env.SSO_AUTHORIZATION_URL = "https://sso.example.test/authorize";
process.env.SSO_TOKEN_URL = "https://sso.example.test/token";
process.env.SUPABASE_ANON_KEY = "test-anon-key-bukan-asli";
process.env.R2_ENDPOINT = "https://r2.example.test";
process.env.R2_ACCESS_KEY_ID = "test-access-bukan-asli";
process.env.R2_SECRET_ACCESS_KEY = "test-secret-bukan-asli";
process.env.R2_BUCKET = "nathara-hse";

const TENANT = "22222222-2222-4222-8222-222222222222";
const OTHER_TENANT = "11111111-1111-4111-8111-111111111111";
const OWNER_TU = "33333333-3333-4333-8333-333333333333";
const OTHER_TU = "44444444-4444-4444-8444-444444444444";
const NOPEOPLE_TU = "55555555-5555-4555-8555-555555555555";
const INACTIVE_TU = "66666666-6666-4666-8666-666666666666";
const OWNER_USER = "user-pengaju-1";
const OTHER_USER = "user-lain-1";
const NOPEOPLE_USER = "user-tanpa-people-1";
const INACTIVE_USER = "user-nonaktif-1";
const ADMIN_USER = "user-admin-hse-1";
const PERSON_OWNER = "77777777-7777-4777-8777-777777777777";
const PERSON_OTHER = "88888888-8888-4888-8888-888888888888";
const ASSESSMENT_ID = "99999999-9999-4999-8999-999999999999";
const ASSESSMENT_OTHER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TYPE_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TYPE_OTHER_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

type Row = Record<string, any>;
const state: {
  tenantUsers: Row[];
  people: Row[];
  types: Row[];
  assessments: Row[];
  signatures: Row[];
  audits: Row[];
} = { tenantUsers: [], people: [], types: [], assessments: [], signatures: [], audits: [] };
const gucTenants: string[] = [];
let uuidCounter = 300;
function nextUuid(): string {
  uuidCounter += 1;
  return `00000000-0000-4000-8000-${String(uuidCounter).padStart(12, "0")}`;
}

function resetAll() {
  gucTenants.length = 0;
  state.tenantUsers = [
    { id: OWNER_TU, tenantId: TENANT, userId: OWNER_USER, status: "active", removedAt: null },
    { id: OTHER_TU, tenantId: TENANT, userId: OTHER_USER, status: "active", removedAt: null },
    { id: NOPEOPLE_TU, tenantId: TENANT, userId: NOPEOPLE_USER, status: "active", removedAt: null },
    { id: INACTIVE_TU, tenantId: TENANT, userId: INACTIVE_USER, status: "inactive", removedAt: null },
    { id: nextUuid(), tenantId: TENANT, userId: ADMIN_USER, status: "active", removedAt: null },
  ];
  state.people = [
    { id: PERSON_OWNER, tenantId: TENANT, userId: OWNER_USER, status: "active", deletedAt: null, firstName: "Budi", lastName: "Uji" },
    { id: PERSON_OTHER, tenantId: TENANT, userId: OTHER_USER, status: "active", deletedAt: null, firstName: "Sari", lastName: "Uji" },
  ];
  state.types = [
    { id: TYPE_ID, tenantId: TENANT, name: "HAZID rutin" },
    { id: TYPE_OTHER_ID, tenantId: OTHER_TENANT, name: "HAZID tenant asing" },
  ];
  const base = {
    tenantId: TENANT,
    reference: "HAZ-2026-EXIST", jobScope: "Pekerjaan uji", occurredAt: new Date("2026-01-01T00:00:00.000Z"),
    locationOnSite: "Area A", assessmentTypeId: null, reportedByTenantUserId: OWNER_TU,
    reviewStatus: "pending", inProgress: true, signingRevision: 1, signingFrozenAt: null,
    locked: false, deletedAt: null, createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
  };
  state.assessments = [
    { ...base, id: ASSESSMENT_ID },
    { ...base, id: ASSESSMENT_OTHER_ID, reportedByTenantUserId: OTHER_TU, jobScope: "Milik orang lain" },
  ];
  state.signatures = [];
  state.audits = [];
}

/** Pasangkan kolom drizzle → nilai dari AST `where` (bedakan `=` vs `IN`). */
type Conds = { eq: Record<string, unknown[]>; in: Record<string, unknown[]> };
function condsOf(cond: unknown): Conds {
  const out: Conds = { eq: {}, in: {} };
  let column: string | null = null;
  let mode: "eq" | "in" = "eq";
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node.constructor?.name === "StringChunk") {
      if (String(node.value).includes(" in ")) mode = "in";
      else if (String(node.value).includes(" = ")) mode = "eq";
      return;
    }
    if (typeof node.name === "string" && node.table) { column = node.name; return; }
    if (node.constructor?.name === "Param") {
      if (column) (out[mode][column] ??= []).push(node.value);
      return;
    }
    if (Array.isArray(node.queryChunks)) node.queryChunks.forEach(walk);
  };
  walk(cond);
  return out;
}
function condValues(conds: Conds, col: string): unknown[] {
  return conds.eq[col] ?? [];
}
function condAll(conds: Conds, col: string): unknown[] {
  return [...(conds.eq[col] ?? []), ...(conds.in[col] ?? [])];
}

function selectRows(table: unknown, where: unknown): Row[] {
  const conds = where ? condsOf(where) : { eq: {}, in: {} };
  const tenants = condValues(conds, "tenant_id");
  const ids = condValues(conds, "id");
  if (table === tenantUsers) {
    const userIds = condAll(conds, "user_id");
    return state.tenantUsers.filter((r) => !userIds.length || userIds.includes(r.userId)).map((r) => ({ ...r }));
  }
  if (table === people) {
    const userIds = condAll(conds, "user_id");
    const personIds = condAll(conds, "id");
    return state.people
      .filter((p) => !p.deletedAt)
      .filter((p) => !tenants.length || tenants.includes(p.tenantId))
      .filter((p) => !userIds.length || userIds.includes(p.userId))
      .filter((p) => !personIds.length || personIds.includes(p.id))
      .map((p) => ({ ...p }));
  }
  if (table === hazidAssessmentTypes) {
    const typeIds = condAll(conds, "id");
    return state.types
      .filter((t) => !tenants.length || tenants.includes(t.tenantId))
      .filter((t) => !typeIds.length || typeIds.includes(t.id))
      .map((t) => ({ ...t }));
  }
  if (table === hazidAssessments) {
    const owners = condValues(conds, "reported_by_tenant_user_id");
    const rosterIds = conds.in.id ?? [];
    return state.assessments
      .filter((a) => !a.deletedAt)
      .filter((a) => !tenants.length || tenants.includes(a.tenantId))
      .filter((a) => !ids.length || ids.includes(a.id))
      // `reportedBy = saya OR id IN roster` (list) / owner eksplisit (mutasi).
      .filter((a) => !owners.length || owners.includes(a.reportedByTenantUserId) || rosterIds.includes(a.id))
      .map((a) => ({ ...a }));
  }
  if (table === hazidAssessmentSignatures) {
    const personIds = condAll(conds, "person_id");
    const assessmentIds = condAll(conds, "assessment_id");
    const signatureIds = condAll(conds, "id");
    return state.signatures
      .filter((s) => !tenants.length || tenants.includes(s.tenantId))
      .filter((s) => !signatureIds.length || signatureIds.includes(s.id))
      .filter((s) => !personIds.length || personIds.includes(s.personId))
      .filter((s) => !assessmentIds.length || assessmentIds.includes(s.assessmentId))
      .map((s) => ({ ...s }));
  }
  return [];
}

function makeQuery() {
  let currentTable: unknown;
  let where: unknown;
  const q: any = {
    from: (t: unknown) => { currentTable = t; return q; },
    where: (w: unknown) => { where = w; return q; },
    orderBy: () => q,
    limit: () => q,
    offset: () => q,
    for: () => q,
    then: (res: any, rej: any) => Promise.resolve(selectRows(currentTable, where)).then(res, rej),
    catch: (rej: any) => Promise.resolve(selectRows(currentTable, where)).catch(rej),
  };
  return q;
}

function applyUpdate(table: unknown, values: Row, where: unknown): Row[] {
  if (table === hazidAssessments) {
    const conds = where ? condsOf(where) : { eq: {}, in: {} };
    const row = state.assessments.find(
      (a) =>
        !a.deletedAt &&
        condValues(conds, "id").includes(a.id) &&
        condValues(conds, "tenant_id").includes(a.tenantId) &&
        condValues(conds, "reported_by_tenant_user_id").includes(a.reportedByTenantUserId),
    );
    if (!row) return [];
    Object.assign(row, values);
    return [{ ...row }];
  }
  return [];
}

function makeUpdate(table: unknown) {
  let values: Row = {};
  let where: unknown;
  const u: any = {
    set: (v: Row) => { values = v; return u; },
    where: (w: unknown) => { where = w; return u; },
    returning: async () => applyUpdate(table, values, where),
    then: (res: any, rej: any) => Promise.resolve(applyUpdate(table, values, where)).then(res, rej),
    catch: (rej: any) => Promise.resolve(applyUpdate(table, values, where)).catch(rej),
  };
  return u;
}

function makeInsert(table: unknown) {
  return {
    values: (v: Row | Row[]) => {
      const inserted = (Array.isArray(v) ? v : [v]).map((row) => {
        if (table === auditLog) { state.audits.push({ ...row }); return { ...row }; }
        if (table === hazidAssessments) {
          const full = { deletedAt: null, createdAt: new Date(), updatedAt: new Date(), ...row, id: row.id ?? nextUuid() };
          state.assessments.push(full);
          return { ...full };
        }
        if (table === hazidAssessmentSignatures) {
          const full = { ...row, id: row.id ?? nextUuid() };
          state.signatures.push(full);
          return { ...full };
        }
        return { ...row, id: row.id ?? nextUuid() };
      });
      const p: any = Promise.resolve(inserted);
      p.returning = async () => inserted;
      return p;
    },
  };
}

const fakeDb: any = {
  select: () => makeQuery(),
  update: (t: unknown) => makeUpdate(t),
  insert: (t: unknown) => makeInsert(t),
  transaction: async (fn: (tx: unknown) => unknown) => fn(fakeDb),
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

const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input?.url ?? input);
  if (url.includes("r2.example.test")) return new Response(null, { status: 200 });
  return realFetch(input, init);
}) as typeof fetch;

const { Hono } = await import("hono");
const { generalRoutes } = await import("../routes/v1/general");
const app = new Hono();
app.route("/v1/general", generalRoutes);

function cookieFor(userId: string, role = "user", scope = "UMUM"): string {
  return createSsoSessionCookie({
    userId,
    supabaseSub: `sub-${userId}`,
    email: `${userId}@example.test`,
    name: "Pengguna Uji",
    role,
    scope,
  }).split(";")[0] as string;
}
const OWNER_COOKIE = cookieFor(OWNER_USER);
const OTHER_COOKIE = cookieFor(OTHER_USER);
const NOPEOPLE_COOKIE = cookieFor(NOPEOPLE_USER);
const INACTIVE_COOKIE = cookieFor(INACTIVE_USER);
const ADMIN_COOKIE = cookieFor(ADMIN_USER, "admin", "HSE");
const ORIGIN = "http://localhost:4000";

async function req(method: string, path: string, body?: Record<string, unknown>, cookie: string | null = OWNER_COOKIE, origin = ORIGIN) {
  const headers: Record<string, string> = { origin };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  const res = await app.request(path, {
    method, headers, body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}

function draftBody(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { jobScope: "Inspeksi area produksi", occurredAt: "2026-02-01T08:00:00.000Z", ...extra };
}
function lastAudit(action: string) {
  return state.audits.filter((a) => a.action === action);
}

describe("SA-0033 P2 — unit (A-U1..U3)", () => {
  test("A-U1: referensi server HAZ-<tahun>-<8HEX> uppercase", () => {
    expect(hazidReference(new Date("2026-03-01T00:00:00.000Z"), "abcdef12-xxxx")).toBe("HAZ-2026-ABCDEF12");
    expect(/^HAZ-2025-[0-9A-F]{8}$/.test(hazidReference(new Date("2025-12-31T00:00:00.000Z"), randomUuidLike()))).toBe(true);
  });
  test("A-U2/U3: body minimal sah; state/revisi adalah field server-managed", () => {
    expect(Object.keys(draftBody())).toEqual(["jobScope", "occurredAt"]);
    expect(HAZID_MANAGED_FIELDS).toContain("inProgress");
    expect(HAZID_MANAGED_FIELDS).toContain("signingRevision");
  });
});
function randomUuidLike(): string {
  return "01234567-89ab-4cde-8fab-0123456789ab";
}

describe("SA-0033 P7/P2b — opsi jenis penilaian untuk form non-admin", () => {
  test("GET /v1/general/hira/types: hanya tenant sendiri, urut nama; anon 401, admin 403", async () => {
    resetAll();
    const res = await req("GET", "/v1/general/hira/types", undefined, OWNER_COOKIE);
    expect(res.status).toBe(200);
    expect(res.json.data.map((row: Row) => row.name)).toEqual(["HAZID rutin"]);
    expect(res.json.data.map((row: Row) => row.id)).not.toContain(TYPE_OTHER_ID);
    expect((await req("GET", "/v1/general/hira/types", undefined, null)).status).toBe(401);
    expect((await req("GET", "/v1/general/hira/types", undefined, ADMIN_COOKIE)).status).toBe(403);
    expect((await req("GET", "/v1/general/hira/types", undefined, INACTIVE_COOKIE)).status).toBe(403);
    expect(state.audits).toHaveLength(0);
  });
});

describe("SA-0033 P2 — create draft (A-P1..P3, A-N1..N6, A-N12)", () => {
  test("A-P1: pengaju mapped membuat draft; server isi ref/owner/state; submitter masuk roster", async () => {
    resetAll();
    const res = await req("POST", "/v1/general/hira", draftBody());
    expect(res.status).toBe(201);
    expect(res.json.entity).toBe("hazard-assessments");
    expect(/^HAZ-\d{4}-[0-9A-F]{8}$/.test(res.json.data.reference)).toBe(true);
    expect(res.json.data.state).toBe("draft");
    expect(res.json.data.inProgress).toBe(true);
    expect(res.json.data.role).toBe("both");
    expect(res.json.data.crewTotal).toBe(1);
    const created = state.assessments.find((a) => a.id === res.json.data.id)!;
    expect(created.reportedByTenantUserId).toBe(OWNER_TU);
    expect(created.tenantId).toBe(TENANT);
    expect(created.reviewStatus).toBe("pending");
    expect(state.signatures.some((s) => s.assessmentId === created.id && s.personId === PERSON_OWNER)).toBe(true);
    expect(lastAudit("create").length).toBe(1);
    expect(JSON.stringify(state.audits)).not.toContain("@example.test");
  });

  test("A-P2: lokasi & jenis penilaian opsional (jenis harus milik tenant)", async () => {
    resetAll();
    const res = await req("POST", "/v1/general/hira", draftBody({ locationOnSite: "Area B", assessmentTypeId: TYPE_ID }));
    expect(res.status).toBe(201);
    expect(res.json.data.locationOnSite).toBe("Area B");
    expect(state.assessments.find((a) => a.id === res.json.data.id)!.assessmentTypeId).toBe(TYPE_ID);
  });

  test("A-P3: submitter TANPA people tetap melihat pengajuannya (D33-3 A)", async () => {
    resetAll();
    const created = await req("POST", "/v1/general/hira", draftBody(), NOPEOPLE_COOKIE);
    expect(created.status).toBe(201);
    expect(created.json.data.role).toBe("submitter");
    expect(created.json.data.crewTotal).toBe(0);
    expect(created.json.data.mySignature).toBeNull();
    expect(state.signatures.length).toBe(0);
    const list = await req("GET", "/v1/general/hira", undefined, NOPEOPLE_COOKIE);
    expect(list.status).toBe(200);
    expect(list.json.data.map((r: Row) => r.id)).toContain(created.json.data.id);
  });

  test("A-N1 admin/HSE 403; A-N2 mapping missing/inactive 403; A-N3 anon 401; A-N4 CSRF 403", async () => {
    resetAll();
    const admin = await req("POST", "/v1/general/hira", draftBody(), ADMIN_COOKIE);
    expect(admin.status).toBe(403);
    expect(admin.json.error.details.reason).toBe("admin_use_a1");
    const inactive = await req("POST", "/v1/general/hira", draftBody(), INACTIVE_COOKIE);
    expect(inactive.status).toBe(403);
    expect(inactive.json.error.details.reason).toBe("mapping_inactive");
    const anon = await req("POST", "/v1/general/hira", draftBody(), null);
    expect(anon.status).toBe(401);
    const csrf = await req("POST", "/v1/general/hira", draftBody(), OWNER_COOKIE, "https://asing.example");
    expect(csrf.status).toBe(403);
  });

  test("A-N5 field server-managed ditolak; A-N12 occurredAt invalid ditolak", async () => {
    resetAll();
    const managed = await req("POST", "/v1/general/hira", draftBody({ reference: "HAZ-PALSU", inProgress: false }));
    expect(managed.status).toBe(400);
    expect(managed.json.error.details.issues).toContain("reference");
    expect(managed.json.error.details.issues).toContain("inProgress");
    const badDate = await req("POST", "/v1/general/hira", draftBody({ occurredAt: "bukan-tanggal" }));
    expect(badDate.status).toBe(400);
  });

  test("A-N6 assessmentTypeId tenant lain → 400", async () => {
    resetAll();
    const res = await req("POST", "/v1/general/hira", draftBody({ assessmentTypeId: TYPE_OTHER_ID }));
    expect(res.status).toBe(400);
    expect(res.json.error.details.issues).toContain("assessmentTypeId");
    expect(state.assessments.filter((a) => a.reference !== "HAZ-2026-EXIST")).toHaveLength(0);
  });
});

describe("SA-0033 P2 — edit & submit (A-P4..P6, A-N7..N11, D33-6/7)", () => {
  test("A-P4: list/detail milik submitter; A-N10 detail orang lain 404; A-N11 tenant asing tak muncul", async () => {
    resetAll();
    state.assessments.push({
      id: nextUuid(), tenantId: OTHER_TENANT, reference: "HAZ-ASING", jobScope: "Asing",
      occurredAt: new Date("2026-02-05T00:00:00.000Z"), reportedByTenantUserId: OWNER_TU,
      reviewStatus: "pending", inProgress: true, signingRevision: 1, signingFrozenAt: null,
      locked: false, deletedAt: null, createdAt: new Date(), updatedAt: new Date(),
    });
    const list = await req("GET", "/v1/general/hira");
    expect(list.status).toBe(200);
    expect(list.json.data.map((r: Row) => r.id)).toEqual([ASSESSMENT_ID]);
    expect(JSON.stringify(list.json)).not.toContain("HAZ-ASING");
    const own = await req("GET", `/v1/general/hira/${ASSESSMENT_ID}`);
    expect(own.status).toBe(200);
    expect(own.json.data.isSubmitter).toBe(true);
    expect((await req("GET", `/v1/general/hira/${ASSESSMENT_OTHER_ID}`)).status).toBe(404);
    expect(gucTenants.every((t) => t === TENANT)).toBe(true);
  });

  test("A-P5: PATCH draft own → 200 + audit update; A-N7 orang lain 404; A-N8 setelah submit 409", async () => {
    resetAll();
    const patched = await req("PATCH", `/v1/general/hira/${ASSESSMENT_ID}`, {
      jobScope: "Inspeksi diperbarui", locationOnSite: "Area C",
    });
    expect(patched.status).toBe(200);
    expect(patched.json.data.state).toBe("draft");
    expect(state.assessments[0]!.jobScope).toBe("Inspeksi diperbarui");
    expect(lastAudit("update").length).toBe(1);
    expect((await req("PATCH", `/v1/general/hira/${ASSESSMENT_OTHER_ID}`, { jobScope: "x" })).status).toBe(404);
    await req("POST", `/v1/general/hira/${ASSESSMENT_ID}/submit`);
    const afterSubmit = await req("PATCH", `/v1/general/hira/${ASSESSMENT_ID}`, { jobScope: "ubah lagi" });
    expect(afterSubmit.status).toBe(409);
    expect(afterSubmit.json.error.code).toBe("invalid_state");
    expect(state.assessments[0]!.jobScope).toBe("Inspeksi diperbarui");
  });

  test("A-P6: submit draft → pending; submit ulang idempoten tanpa audit baru", async () => {
    resetAll();
    const first = await req("POST", `/v1/general/hira/${ASSESSMENT_ID}/submit`);
    expect(first.status).toBe(200);
    expect(first.json.alreadySubmitted).toBe(false);
    expect(first.json.data.state).toBe("pending");
    expect(state.assessments[0]!.inProgress).toBe(false);
    expect(lastAudit("submit").length).toBe(1);
    const again = await req("POST", `/v1/general/hira/${ASSESSMENT_ID}/submit`);
    expect(again.status).toBe(200);
    expect(again.json.alreadySubmitted).toBe(true);
    expect(lastAudit("submit").length).toBe(1);
  });

  test("A-N9: draft terkunci tidak bisa disubmit; rejected final untuk submitter (D33-7 A)", async () => {
    resetAll();
    state.assessments[0]!.locked = true;
    expect((await req("POST", `/v1/general/hira/${ASSESSMENT_ID}/submit`)).status).toBe(409);
    state.assessments[0]!.locked = false;
    state.assessments[0]!.reviewStatus = "rejected";
    const rejected = await req("POST", `/v1/general/hira/${ASSESSMENT_ID}/submit`);
    expect(rejected.status).toBe(409);
    expect(rejected.json.error.code).toBe("invalid_state");
  });

  test("D33-6 A: BATAL draft = soft-delete; draft yang sudah submit tak bisa dibatalkan", async () => {
    resetAll();
    const cancel = await req("DELETE", `/v1/general/hira/${ASSESSMENT_ID}`);
    expect(cancel.status).toBe(200);
    expect(cancel.json.data.deleted).toBe(true);
    expect(state.assessments[0]!.deletedAt).toBeTruthy();
    expect(lastAudit("delete").length).toBe(1);
    expect((await req("GET", `/v1/general/hira/${ASSESSMENT_ID}`)).status).toBe(404);
    state.assessments[0]!.deletedAt = null;
    await req("POST", `/v1/general/hira/${ASSESSMENT_ID}/submit`);
    expect((await req("DELETE", `/v1/general/hira/${ASSESSMENT_ID}`)).status).toBe(409);
  });

  test("D33-5 A: roster submitter tanda tangan milik sendiri tampil di detail", async () => {
    resetAll();
    const created = await req("POST", "/v1/general/hira", draftBody());
    const detail = await req("GET", `/v1/general/hira/${created.json.data.id}`);
    expect(detail.status).toBe(200);
    expect(detail.json.data.roster).toHaveLength(1);
    expect(detail.json.data.roster[0].name).toBe("Budi Uji");
    expect(detail.json.data.roster[0].isMine).toBe(true);
    expect(detail.json.data.mySignature.id).toBeTruthy();
    const other = await req("GET", `/v1/general/hira/${created.json.data.id}`, undefined, OTHER_COOKIE);
    expect(other.status).toBe(404);
  });
});
