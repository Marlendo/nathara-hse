/**
 * SA-HSE-0025 Step 2 — integrasi HTTP mock `app.request` alur HIRA (tanpa DB
 * sungguhan): layer `./db` diganti DB palsu in-memory yang meniru rantai
 * query drizzle untuk PATCH review hazard-assessments + endpoint A/B/C.
 * R2 di-stub via `globalThis.fetch` (PUT/DELETE ke host example.test).
 * Trigger invalidasi revisi DB TIDAK disimulasi (diuji di staging, P10).
 * Jalankan: `bun test apps/be-hono/src/lib/hazid-transition.test.ts`
 */
import { describe, expect, mock, test } from "bun:test";
import {
  attachments,
  auditLog,
  hazidAssessmentSignatures,
  hazidAssessments,
  people,
  tenantUsers,
} from "@beaconhs/db/schema";
import { createSsoSessionCookie } from "./session";

// Env uji lokal (nilai palsu khusus test, BUKAN secret produksi).
process.env.APP_URL = "http://localhost:4000";
process.env.HSE_APP_SECRET = `test-${"x".repeat(48)}`;
process.env.SSO_AUTHORIZATION_URL = "https://sso.example.test/authorize";
process.env.SSO_TOKEN_URL = "https://sso.example.test/token";
process.env.SUPABASE_ANON_KEY = "test-anon-key-bukan-asli";
process.env.R2_ENDPOINT = "https://r2.example.test";
process.env.R2_ACCESS_KEY_ID = "test-access-bukan-asli";
process.env.R2_SECRET_ACCESS_KEY = "test-secret-bukan-asli";
process.env.R2_BUCKET = "nathara-hse";

const ASSESSMENT_ID = "11111111-1111-4111-8111-111111111111";
const TENANT_ID = "22222222-2222-4222-8222-222222222222";
const TENANT_USER_ID = "33333333-3333-4333-8333-333333333333";
const PERSON_1 = "44444444-4444-4444-8444-444444444444";
const PERSON_2 = "55555555-5555-4555-8555-555555555555";
const PERSON_INACTIVE = "66666666-6666-4666-8666-666666666666";
const ADMIN_USER_ID = "user-admin-uji-1";
const PNG_1X1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

type Row = Record<string, any>;

const state: {
  assessment: Row | null;
  signatures: Row[];
  people: Row[];
  audits: Row[];
  attachments: Row[];
  r2Calls: { method: string; url: string }[];
} = { assessment: null, signatures: [], people: [], audits: [], attachments: [], r2Calls: [] };

let uuidCounter = 100;
function nextUuid(): string {
  uuidCounter += 1;
  return `00000000-0000-4000-8000-${String(uuidCounter).padStart(12, "0")}`;
}

function resetAssessment(overrides: Row = {}) {
  state.assessment = {
    id: ASSESSMENT_ID,
    tenantId: TENANT_ID,
    reference: "HAZ-TEST-1",
    jobScope: "Pekerjaan uji",
    occurredAt: new Date("2026-01-01T00:00:00.000Z"),
    reviewStatus: "pending",
    reviewNote: null,
    reviewedAt: null,
    reviewedByTenantUserId: null,
    signingRevision: 1,
    signingFrozenAt: null,
    // SA-0033 P1: default fixtures = Pending (sudah disubmit). Draft dibuat
    // eksplisit dengan `inProgress: true` di test khusus Draft.
    inProgress: false,
    locked: false,
    lockedAt: null,
    lockedByTenantUserId: null,
    deletedAt: null,
    ...overrides,
  };
  state.signatures = [];
  state.audits = [];
  state.attachments = [];
  state.r2Calls = [];
  state.people = [
    { id: PERSON_1, tenantId: TENANT_ID, status: "active", deletedAt: null, firstName: "Budi", lastName: "Uji" },
    { id: PERSON_2, tenantId: TENANT_ID, status: "active", deletedAt: null, firstName: "Sari", lastName: "Uji" },
    { id: PERSON_INACTIVE, tenantId: TENANT_ID, status: "inactive", deletedAt: null, firstName: "Nonaktif", lastName: "Uji" },
  ];
}

function seedSignature(overrides: Row = {}): Row {
  const row: Row = {
    id: nextUuid(),
    tenantId: TENANT_ID,
    assessmentId: ASSESSMENT_ID,
    revision: 1,
    signatureType: "internal",
    personId: PERSON_1,
    externalName: null,
    signerName: null,
    requestedAt: null,
    requestExpiresAt: null,
    signatureAttachmentId: null,
    signedAt: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
  state.signatures.push(row);
  return row;
}

/** Ekstrak nilai param dari kondisi drizzle (chunk `.value`) secara rekursif. */
function paramsOf(cond: unknown): unknown[] {
  const out: unknown[] = [];
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    // `inArray` membungkus Param di JS Array murni (bukan queryChunks).
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if ("value" in node && !("queryChunks" in node)) {
      // `inArray` menyimpan daftar nilai sebagai satu Param array.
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
const REVIEW_STATUSES = ["pending", "approved", "rejected"];

function uuidParams(where: unknown): string[] {
  return paramsOf(where).filter(
    (v): v is string => typeof v === "string" && UUID_RE.test(v),
  ) as string[];
}

function assessmentVisible(where?: unknown): boolean {
  if (!state.assessment || state.assessment.deletedAt) return false;
  if (!where) return true;
  const ids = uuidParams(where);
  return ids.length === 0 || ids.includes(state.assessment.id);
}

function personFor(personId: unknown): Row | null {
  if (!personId) return null;
  const row = state.people.find((p) => p.id === personId);
  return row ? { ...row, userId: null } : null;
}

function filterSignatures(where?: unknown): Row[] {
  let rows = state.signatures;
  if (!where) return rows.map((r) => ({ ...r }));
  const params = paramsOf(where);
  const ids = uuidParams(where);
  if (ids.includes(ASSESSMENT_ID)) {
    rows = rows.filter((r) => r.assessmentId === ASSESSMENT_ID);
  }
  const revision = params.find((v) => typeof v === "number");
  if (typeof revision === "number") rows = rows.filter((r) => r.revision === revision);
  const otherId = ids.find((u) => u !== TENANT_ID && u !== ASSESSMENT_ID);
  if (otherId) rows = rows.filter((r) => r.id === otherId);
  return rows.map((r) => ({ ...r }));
}

function selectRows(table: unknown, where: unknown, selection?: any): Row[] {
  if (table === hazidAssessments) {
    return assessmentVisible(where) && state.assessment ? [{ ...state.assessment }] : [];
  }
  if (table === hazidAssessmentSignatures) {
    const rows = filterSignatures(where);
    if (selection && "row" in selection) {
      // GET roster (leftJoin people/tenantUsers diabaikan — person lookup manual).
      return rows.map((r) => ({
        row: r,
        name: r.externalName ?? "Orang Uji",
        person: personFor(r.personId),
        userId: null,
      }));
    }
    if (selection && "crewTotal" in selection) {
      return [
        {
          crewTotal: rows.length,
          signed: rows.filter((r) => r.signatureAttachmentId).length,
        },
      ];
    }
    if (selection && "total" in selection) return [{ total: rows.length }];
    if (selection && "personId" in selection) {
      return rows.map((r) => ({ personId: r.personId, externalName: r.externalName }));
    }
    if (selection && "signatureAttachmentId" in selection) {
      return rows.map((r) => ({ signatureAttachmentId: r.signatureAttachmentId }));
    }
    if (selection && "id" in selection) return rows.map((r) => ({ id: r.id }));
    return rows;
  }
  if (table === people) {
    const ids = uuidParams(where).filter((u) => u !== TENANT_ID);
    const params = paramsOf(where);
    return state.people
      .filter((p) => !p.deletedAt)
      .filter((p) => ids.length === 0 || ids.includes(p.id))
      .filter((p) => !params.includes("active") || p.status === "active")
      .map((p) => ({ ...p }));
  }
  if (table === tenantUsers) {
    return paramsOf(where).includes(ADMIN_USER_ID)
      ? [{ id: TENANT_USER_ID, tenantId: TENANT_ID, userId: ADMIN_USER_ID }]
      : [];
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

function applyUpdate(table: unknown, values: Row, where: unknown): Row[] {
  if (table === hazidAssessments) {
    if (!state.assessment || !assessmentVisible(where)) return [];
    const params = paramsOf(where);
    // CAS reviewStatus (entity-registry): param status asal harus cocok.
    const casFrom = params.find(
      (v): v is string => typeof v === "string" && REVIEW_STATUSES.includes(v),
    );
    if (casFrom !== undefined && casFrom !== state.assessment.reviewStatus) return [];
    // CAS locked (lock/unlock): param boolean asal harus cocok.
    const casLocked = params.find((v) => typeof v === "boolean");
    if (casLocked !== undefined && casLocked !== state.assessment.locked) return [];
    Object.assign(state.assessment, values);
    return [{ ...state.assessment }];
  }
  if (table === hazidAssessmentSignatures) {
    const ids = uuidParams(where);
    const signatureId = ids.find((u) => u !== TENANT_ID && u !== ASSESSMENT_ID);
    const slot = state.signatures.find((r) => r.id === signatureId);
    if (!slot || slot.signatureAttachmentId) return []; // CAS gagal: sudah signed
    Object.assign(slot, values);
    return [{ ...slot }];
  }
  return [];
}

function makeInsert(table: unknown) {
  const ins: any = {
    values: (v: Row | Row[]) => {
      const list = Array.isArray(v) ? v : [v];
      const inserted: Row[] = list.map((row) => {
        if (table === auditLog) state.audits.push({ ...row });
        if (table === hazidAssessmentSignatures) {
          const full = {
            signatureAttachmentId: null,
            signedAt: null,
            signerName: null,
            requestedAt: null,
            requestExpiresAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...row,
            id: nextUuid(),
          };
          state.signatures.push(full);
          return full;
        }
        if (table === attachments) {
          const full = { ...row, id: nextUuid() };
          state.attachments.push(full);
          return full;
        }
        return { ...row, id: (row as Row).id ?? nextUuid() };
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

// Stub R2: PUT/DELETE presigned ke host example.test selalu sukses.
// Kegagalan transaksi setelah upload tetap memicu DELETE kompensasi.
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: any, init?: any) => {
  const url = String(input?.url ?? input);
  if (url.includes("r2.example.test")) {
    state.r2Calls.push({ method: String(init?.method ?? "GET"), url });
    return new Response(null, { status: 200 });
  }
  return realFetch(input, init);
}) as typeof fetch;

// App uji: urutan mount sama dengan produksi (hazard-signatures sebelum generik).
const { Hono } = await import("hono");
const { entityRoutes } = await import("../routes/v1/entity");
const { hazardSignatureRoutes } = await import("../routes/v1/hazard-signatures");
const app = new Hono();
app.route("/v1/hazard-assessments", hazardSignatureRoutes);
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
) {
  const headers: Record<string, string> = { origin: ORIGIN };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  const res = await app.request(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return {
    status: res.status,
    headers: res.headers,
    json: (await res.json().catch(() => null)) as any,
  };
}

describe("HIRA Step 2 SA-0025 — endpoint A/B/C (mock app.request)", () => {
  test("A: tambah person + external → 201 added=2, audit 1 tanpa PII; dedupe → 409; person inactive → 400", async () => {
    resetAssessment();
    const r = await req("POST", `/v1/hazard-assessments/${ASSESSMENT_ID}/signatures`, {
      personIds: [PERSON_1],
      externalNames: ["Tamu Uji"],
    });
    expect(r.status).toBe(201);
    expect(r.json.data).toEqual({ added: 2, crewTotal: 2, revision: 1 });
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]!.entityType).toBe("hazid_assessment");
    expect(state.audits[0]!.summary).toBe("Added 2 signing crew");
    expect(state.audits[0]!.metadata).toEqual({ revision: 1, added: 2 });
    const auditJson = JSON.stringify(state.audits);
    expect(auditJson).not.toContain("Budi");
    expect(auditJson).not.toContain("Tamu Uji");
    expect(auditJson).not.toContain("admin-uji@example.test");

    const dup = await req("POST", `/v1/hazard-assessments/${ASSESSMENT_ID}/signatures`, {
      personIds: [PERSON_1],
      externalNames: ["tamu uji"],
    });
    expect(dup.status).toBe(409);
    expect(dup.json.error.code).toBe("roster_unchanged");
    expect(state.audits).toHaveLength(1);

    const bad = await req("POST", `/v1/hazard-assessments/${ASSESSMENT_ID}/signatures`, {
      personIds: [PERSON_INACTIVE],
    });
    expect(bad.status).toBe(400);
    expect(bad.json.error.code).toBe("invalid_request");
    expect(state.audits).toHaveLength(1);
  });

  test("B: roster kosong → 409 roster_empty; mulai → 200 frozen; ulang → alreadyStarted tanpa audit baru; A setelah frozen → 409 signing_started", async () => {
    resetAssessment();
    const empty = await req("POST", `/v1/hazard-assessments/${ASSESSMENT_ID}/signing/start`, {});
    expect(empty.status).toBe(409);
    expect(empty.json.error.code).toBe("roster_empty");
    expect(state.audits).toHaveLength(0);

    seedSignature({ personId: PERSON_1 });
    const started = await req("POST", `/v1/hazard-assessments/${ASSESSMENT_ID}/signing/start`, {});
    expect(started.status).toBe(200);
    expect(started.json.data.frozen).toBe(true);
    expect(started.json.data.alreadyStarted).toBe(false);
    expect(started.json.data.signingRevision).toBe(1);
    expect(state.assessment?.signingFrozenAt).toBeTruthy();
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]!.summary).toBe("Signing started for revision 1");

    const again = await req("POST", `/v1/hazard-assessments/${ASSESSMENT_ID}/signing/start`, {});
    expect(again.status).toBe(200);
    expect(again.json.data.alreadyStarted).toBe(true);
    expect(state.audits).toHaveLength(1);

    const add = await req("POST", `/v1/hazard-assessments/${ASSESSMENT_ID}/signatures`, {
      personIds: [PERSON_2],
    });
    expect(add.status).toBe(409);
    expect(add.json.error.code).toBe("signing_started");
  });

  test("C: belum frozen → 409 signing_not_started (+ DELETE kompensasi R2); sukses → 200 + attachment signature + audit sign tanpa ink/r2Key", async () => {
    resetAssessment();
    const slot = seedSignature({ personId: PERSON_1 });
    const notStarted = await req(
      "POST",
      `/v1/hazard-assessments/${ASSESSMENT_ID}/signatures/${slot.id}/sign`,
      { revision: 1, ink: PNG_1X1, reviewed: true },
    );
    expect(notStarted.status).toBe(409);
    expect(notStarted.json.error.code).toBe("signing_not_started");
    expect(state.r2Calls.some((c) => c.method === "DELETE")).toBe(true);
    expect(state.audits).toHaveLength(0);
    expect(slot.signedAt).toBeNull();

    state.assessment!.signingFrozenAt = new Date();
    state.r2Calls = [];
    const ok = await req(
      "POST",
      `/v1/hazard-assessments/${ASSESSMENT_ID}/signatures/${slot.id}/sign`,
      { revision: 1, ink: PNG_1X1, reviewed: true },
    );
    expect(ok.status).toBe(200);
    expect(ok.json.data.id).toBe(slot.id);
    expect(ok.json.data.assessmentId).toBe(ASSESSMENT_ID);
    expect(ok.json.data.revision).toBe(1);
    expect(ok.json.data.signedAt).toBeTruthy();
    expect(slot.signedAt).toBeTruthy();
    expect(slot.signatureAttachmentId).toBeTruthy();
    expect(state.attachments).toHaveLength(1);
    expect(state.attachments[0]!.kind).toBe("signature");
    expect(state.attachments[0]!.contentType).toBe("image/png");
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]!.entityType).toBe("hazid_assessment_signature");
    expect(state.audits[0]!.action).toBe("sign");
    const auditJson = JSON.stringify(state.audits);
    expect(auditJson).not.toContain("data:image");
    expect(auditJson).not.toContain(state.attachments[0]!.r2Key);
    expect(auditJson).not.toContain("Budi");

    const twice = await req(
      "POST",
      `/v1/hazard-assessments/${ASSESSMENT_ID}/signatures/${slot.id}/sign`,
      { revision: 1, ink: PNG_1X1, reviewed: true },
    );
    expect(twice.status).toBe(409);
    expect(twice.json.error.code).toBe("already_signed");
    expect(state.audits).toHaveLength(1);
  });

  test("C negatif: revision mismatch 409 details, locked 409, signer inactive 409, signatureId acak 404", async () => {
    resetAssessment({ signingFrozenAt: new Date() });
    const slot = seedSignature({ personId: PERSON_1 });

    const mismatch = await req(
      "POST",
      `/v1/hazard-assessments/${ASSESSMENT_ID}/signatures/${slot.id}/sign`,
      { revision: 9, ink: PNG_1X1, reviewed: true },
    );
    expect(mismatch.status).toBe(409);
    expect(mismatch.json.error.code).toBe("revision_mismatch");
    expect(mismatch.json.error.details).toEqual({ expected: 1, received: 9 });

    const random = await req(
      "POST",
      `/v1/hazard-assessments/${ASSESSMENT_ID}/signatures/99999999-9999-4999-8999-999999999999/sign`,
      { revision: 1, ink: PNG_1X1, reviewed: true },
    );
    expect(random.status).toBe(404);
    expect(state.audits).toHaveLength(0);

    resetAssessment({ signingFrozenAt: new Date(), locked: true });
    const slot2 = seedSignature({ personId: PERSON_1 });
    const locked = await req(
      "POST",
      `/v1/hazard-assessments/${ASSESSMENT_ID}/signatures/${slot2.id}/sign`,
      { revision: 1, ink: PNG_1X1, reviewed: true },
    );
    expect(locked.status).toBe(409);
    expect(locked.json.error.code).toBe("locked");

    resetAssessment({ signingFrozenAt: new Date() });
    const slot3 = seedSignature({ personId: PERSON_INACTIVE });
    const inactive = await req(
      "POST",
      `/v1/hazard-assessments/${ASSESSMENT_ID}/signatures/${slot3.id}/sign`,
      { revision: 1, ink: PNG_1X1, reviewed: true },
    );
    expect(inactive.status).toBe(409);
    expect(inactive.json.error.code).toBe("signer_inactive");
    expect(state.audits).toHaveLength(0);
  });

  test("GET roster: field frozen aditif + Cache-Control private no-store", async () => {
    resetAssessment({ signingFrozenAt: new Date() });
    seedSignature({ personId: PERSON_1, signedAt: new Date(), signatureAttachmentId: nextUuid() });
    const r = await req("GET", `/v1/hazard-assessments/${ASSESSMENT_ID}/signatures`);
    expect(r.status).toBe(200);
    expect(r.json.frozen).toBe(true);
    expect(r.json.crewTotal).toBe(1);
    expect(r.json.signed).toBe(1);
    expect(r.headers.get("cache-control")).toContain("private, no-store");
  });
});

describe("HIRA Step 2 SA-0025 — PATCH reviewStatus (mock app.request)", () => {
  test("approve incomplete: unsigned → 409 signatures_incomplete {reason,crewTotal,signed} tanpa audit; not_frozen & no_crew juga 409", async () => {
    resetAssessment({ signingFrozenAt: new Date() });
    seedSignature({ personId: PERSON_1, signedAt: new Date(), signatureAttachmentId: nextUuid() });
    seedSignature({ personId: PERSON_2 });
    const unsigned = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      reviewStatus: "approved",
    });
    expect(unsigned.status).toBe(409);
    expect(unsigned.json.error.code).toBe("signatures_incomplete");
    expect(unsigned.json.error.details).toEqual({ reason: "unsigned", crewTotal: 2, signed: 1 });
    expect(state.assessment?.reviewStatus).toBe("pending");
    expect(state.audits).toHaveLength(0);

    resetAssessment();
    seedSignature({ personId: PERSON_1, signedAt: new Date(), signatureAttachmentId: nextUuid() });
    const notFrozen = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      reviewStatus: "approved",
    });
    expect(notFrozen.status).toBe(409);
    expect(notFrozen.json.error.details.reason).toBe("not_frozen");
    expect(state.audits).toHaveLength(0);

    resetAssessment({ signingFrozenAt: new Date() });
    const noCrew = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      reviewStatus: "approved",
    });
    expect(noCrew.status).toBe(409);
    expect(noCrew.json.error.details).toEqual({ reason: "no_crew", crewTotal: 0, signed: 0 });
    expect(state.audits).toHaveLength(0);
  });

  test("approve lengkap → 200 + reviewedAt/reviewedBy + audit review; reject opsional note; no-op → 200 tanpa audit", async () => {
    resetAssessment({ signingFrozenAt: new Date() });
    seedSignature({ personId: PERSON_1, signedAt: new Date(), signatureAttachmentId: nextUuid() });

    const noop = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      reviewStatus: "pending",
    });
    expect(noop.status).toBe(200);
    expect(state.assessment?.reviewedAt).toBeNull();
    expect(state.audits).toHaveLength(0);

    const approved = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      reviewStatus: "approved",
    });
    expect(approved.status).toBe(200);
    expect(approved.json.data.reviewStatus).toBe("approved");
    expect(state.assessment?.reviewedAt).toBeTruthy();
    expect(state.assessment?.reviewedByTenantUserId).toBe(TENANT_USER_ID);
    expect(state.assessment?.reviewNote).toBeNull();
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]!.action).toBe("review");
    expect(state.audits[0]!.before).toEqual({ reviewStatus: "pending" });
    expect(state.audits[0]!.after).toEqual({ reviewStatus: "approved" });

    const rejected = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      reviewStatus: "rejected",
      reviewNote: "Perbaiki pengendalian APD",
    });
    expect(rejected.status).toBe(200);
    expect(state.assessment?.reviewStatus).toBe("rejected");
    expect(state.assessment?.reviewNote).toBe("Perbaiki pengendalian APD");
    expect(state.audits).toHaveLength(2);

    const reopened = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      reviewStatus: "approved",
    });
    expect(reopened.status).toBe(200);
    expect(state.assessment?.reviewStatus).toBe("approved");
    expect(state.assessment?.reviewNote).toBeNull();
  });

  test("PATCH terlarang: signingRevision/signingFrozenAt/reviewedAt → 400 fields; reviewNote sendiri → 400; reviewStatus+jobScope → 400", async () => {
    resetAssessment();
    const revision = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      signingRevision: 9,
    });
    expect(revision.status).toBe(400);
    expect(revision.json.error.code).toBe("invalid_request");
    expect(revision.json.error.details.fields).toEqual(["signingRevision"]);

    const frozen = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      signingFrozenAt: "2026-01-01T00:00:00.000Z",
    });
    expect(frozen.status).toBe(400);
    expect(frozen.json.error.details.fields).toEqual(["signingFrozenAt"]);

    const reviewedAt = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      reviewedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(reviewedAt.status).toBe(400);
    expect(reviewedAt.json.error.details.fields).toEqual(["reviewedAt"]);

    const noteOnly = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      reviewNote: "catatan",
    });
    expect(noteOnly.status).toBe(400);
    expect(noteOnly.json.error.details.fields).toEqual(["reviewNote"]);

    const mixed = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      reviewStatus: "rejected",
      jobScope: "ubah isi",
    });
    expect(mixed.status).toBe(400);
    expect(mixed.json.error.details.fields).toEqual(["jobScope"]);

    expect(state.assessment?.reviewStatus).toBe("pending");
    expect(state.assessment?.signingRevision).toBe(1);
    expect(state.audits).toHaveLength(0);
  });

  test("locked: konten → 409 locked; inProgress server-managed → 400; lock/unlock → lockedAt/lockedBy server + audit; review saat locked → 200", async () => {
    resetAssessment({
      locked: true,
      lockedAt: new Date(),
      lockedByTenantUserId: TENANT_USER_ID,
      signingFrozenAt: new Date(),
    });
    seedSignature({ personId: PERSON_1, signedAt: new Date(), signatureAttachmentId: nextUuid() });

    const content = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      jobScope: "konten baru",
    });
    expect(content.status).toBe(409);
    expect(content.json.error.code).toBe("locked");
    expect(state.assessment?.jobScope).toBe("Pekerjaan uji");
    expect(state.audits).toHaveLength(0);

    // SA-0033 P1: inProgress bukan lagi field yang bisa di-PATCH klien.
    const inProgress = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      inProgress: false,
    });
    expect(inProgress.status).toBe(400);
    expect(inProgress.json.error.code).toBe("invalid_request");
    expect(inProgress.json.error.details.fields).toEqual(["inProgress"]);
    expect(state.audits).toHaveLength(0);

    // D5: review boleh saat locked (tanda tangan lengkap).
    const approved = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      reviewStatus: "approved",
    });
    expect(approved.status).toBe(200);
    expect(state.audits).toHaveLength(1);

    const unlock = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      locked: false,
    });
    expect(unlock.status).toBe(200);
    expect(state.assessment?.locked).toBe(false);
    expect(state.assessment?.lockedAt).toBeNull();
    expect(state.assessment?.lockedByTenantUserId).toBeNull();
    expect(state.audits).toHaveLength(2);
    expect(state.audits[1]!.action).toBe("unlock");

    const lock = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      locked: true,
    });
    expect(lock.status).toBe(200);
    expect(state.assessment?.locked).toBe(true);
    expect(state.assessment?.lockedAt).toBeTruthy();
    expect(state.assessment?.lockedByTenantUserId).toBe(TENANT_USER_ID);
    expect(state.audits).toHaveLength(3);
    expect(state.audits[2]!.action).toBe("lock");
  });

  test("SA-0033 P1 draft: review ditolak 409 invalid_state (approve/reject), tanpa audit", async () => {
    resetAssessment({ inProgress: true });
    seedSignature({ personId: PERSON_1, signedAt: new Date(), signatureAttachmentId: nextUuid() });
    const approve = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      reviewStatus: "approved",
    });
    expect(approve.status).toBe(409);
    expect(approve.json.error.code).toBe("invalid_state");
    expect(approve.json.error.details).toEqual({ state: "draft" });
    const reject = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      reviewStatus: "rejected",
      reviewNote: "draft ditolak",
    });
    expect(reject.status).toBe(409);
    expect(reject.json.error.code).toBe("invalid_state");
    expect(state.assessment?.reviewStatus).toBe("pending");
    expect(state.audits).toHaveLength(0);
  });

  test("SA-0033 P1 draft: isi boleh diubah (state tetap draft), submit/freeze di luar P1; signing tidak berubah", async () => {
    resetAssessment({ inProgress: true });
    const edit = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      jobScope: "Ruang lingkup diedit saat draft",
    });
    expect(edit.status).toBe(200);
    expect(state.assessment?.jobScope).toBe("Ruang lingkup diedit saat draft");
    expect(state.assessment?.inProgress).toBe(true);
    expect(state.assessment?.signingRevision).toBe(1);
    expect(state.assessment?.signingFrozenAt).toBeNull();
    expect(state.audits).toHaveLength(0);
  });

  test("SA-0033 P1: frozen/terkunci dengan inProgress=true tetap Pending (review sah), Pending biasa tidak berubah", async () => {
    resetAssessment({ signingFrozenAt: new Date(), inProgress: true });
    seedSignature({ personId: PERSON_1, signedAt: new Date(), signatureAttachmentId: nextUuid() });
    const frozenReview = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      reviewStatus: "approved",
    });
    expect(frozenReview.status).toBe(200);
    expect(state.audits).toHaveLength(1);

    resetAssessment({ locked: true, signingFrozenAt: new Date(), inProgress: true });
    seedSignature({ personId: PERSON_1, signedAt: new Date(), signatureAttachmentId: nextUuid() });
    const lockedReview = await req("PATCH", `/v1/hazard-assessments/${ASSESSMENT_ID}`, {
      reviewStatus: "rejected",
    });
    expect(lockedReview.status).toBe(200);
    expect(state.audits).toHaveLength(1);
  });

  test("guard: sesi non-HSE → 403 (PATCH + endpoint C), anon → 401 (PATCH + endpoint A), tanpa audit", async () => {
    resetAssessment({ signingFrozenAt: new Date() });
    const slot = seedSignature({ personId: PERSON_1 });

    const nonHsePatch = await req(
      "PATCH",
      `/v1/hazard-assessments/${ASSESSMENT_ID}`,
      { reviewStatus: "rejected" },
      NON_HSE_COOKIE,
    );
    expect(nonHsePatch.status).toBe(403);

    const nonHseSign = await req(
      "POST",
      `/v1/hazard-assessments/${ASSESSMENT_ID}/signatures/${slot.id}/sign`,
      { revision: 1, ink: PNG_1X1, reviewed: true },
      NON_HSE_COOKIE,
    );
    expect(nonHseSign.status).toBe(403);

    const anonPatch = await req(
      "PATCH",
      `/v1/hazard-assessments/${ASSESSMENT_ID}`,
      { reviewStatus: "rejected" },
      null,
    );
    expect(anonPatch.status).toBe(401);

    const anonAdd = await req(
      "POST",
      `/v1/hazard-assessments/${ASSESSMENT_ID}/signatures`,
      { personIds: [PERSON_1] },
      null,
    );
    expect(anonAdd.status).toBe(401);

    expect(state.assessment?.reviewStatus).toBe("pending");
    expect(slot.signedAt).toBeNull();
    expect(state.audits).toHaveLength(0);
  });
});
