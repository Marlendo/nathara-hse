/**
 * SA-HSE-0027 P1-NA — integrasi HTTP mock `app.request` jalur non-admin G1
 * (tanpa DB sungguhan): layer `./db` diganti DB palsu in-memory yang meniru
 * query drizzle untuk tenantUsers/people/incidents/correctiveActions/
 * hazidAssessments/signatures/auditLog/attachments. R2 di-stub via fetch.
 * Matriks: §6.6 SA-0027 (404 orang lain, 400 server-managed, anon 401,
 * admin/HSE 403 di rute non-admin D-N12, tanda tangan crew sendiri,
 * transisi CAPA owner saja D-N4).
 * Jalankan: `bun test apps/be-hono/src/lib/general-nonadmin.test.ts`
 */
import { describe, expect, mock, test } from "bun:test";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  attachments,
  auditLog,
  correctiveActions,
  documents,
  equipmentItems,
  hazidAssessmentHazards,
  hazidAssessmentPPE,
  hazidAssessmentQuestions,
  hazidAssessmentSignatures,
  hazidAssessmentTasks,
  hazidAssessments,
  hazidSigningRounds,
  incidents,
  inspectionRecords,
  inspectionTypes,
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

const TENANT_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_TENANT_ID = "11111111-1111-4111-8111-111111111111";
const OWNER_TU = "33333333-3333-4333-8333-333333333333";
const OTHER_TU = "44444444-4444-4444-8444-444444444444";
const OWNER_USER = "user-owner-1";
const OTHER_USER = "user-other-1";
const ADMIN_USER = "user-admin-uji-1";
const NOMAP_USER = "user-nomapping-1";
const NOPERSON_USER = "user-noperson-1";
const PERSON_OWNER = "55555555-5555-4555-8555-555555555555";
const PERSON_OTHER = "66666666-6666-4666-8666-666666666666";
const ASSESSMENT_ID = "77777777-7777-4777-8777-777777777777";
const ASSESSMENT2_ID = "88888888-8888-4888-8888-888888888888";
const INCIDENT_ID = "99999999-9999-4999-8999-999999999999";
const CAPA_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const INSPECTION_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const INSPECTION_OTHER_ID = "f0f0f0f0-f0f0-4f0f-8f0f-f0f0f0f0f0f0";
const INSPECTION_TYPE_ID = "12341234-1234-4234-8234-123412341234";
const DOCUMENT_ID = "12345678-1234-4234-8234-123456789abc";
const EQUIPMENT_ID = "23456789-2345-4234-8234-23456789abcd";
const PNG_1X1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

type Row = Record<string, any>;

const userRows: Record<string, { name: string; email: string }> = {
  [OWNER_USER]: { name: "Budi Uji", email: "budi@example.test" },
  [OTHER_USER]: { name: "Sari Uji", email: "sari@example.test" },
  [ADMIN_USER]: { name: "Admin Uji", email: "admin@example.test" },
  [NOPERSON_USER]: { name: "Tanpa Orang", email: "noperson@example.test" },
};

const state: {
  incidents: Row[];
  capas: Row[];
  inspections: Row[];
  docs: Row[];
  equipment: Row[];
  assessments: Row[];
  signatures: Row[];
  people: Row[];
  tenantUsers: Row[];
  audits: Row[];
  attachments: Row[];
} = {
  incidents: [],
  capas: [],
  inspections: [],
  docs: [],
  equipment: [],
  assessments: [],
  signatures: [],
  people: [],
  tenantUsers: [],
  audits: [],
  attachments: [],
};

/** Tenant yang dipakai helper GUC per request (bukti tenant berasal dari sesi). */
const gucTenants: string[] = [];

let uuidCounter = 200;
function nextUuid(): string {
  uuidCounter += 1;
  return `00000000-0000-4000-8000-${String(uuidCounter).padStart(12, "0")}`;
}

function resetAll() {
  gucTenants.length = 0;
  state.tenantUsers = [
    { id: OWNER_TU, tenantId: TENANT_ID, userId: OWNER_USER, status: "active", removedAt: null, displayName: "Budi Pelapor" },
    { id: OTHER_TU, tenantId: TENANT_ID, userId: OTHER_USER, status: "active", removedAt: null },
    { id: nextUuid(), tenantId: TENANT_ID, userId: ADMIN_USER, status: "active", removedAt: null },
    { id: nextUuid(), tenantId: TENANT_ID, userId: NOPERSON_USER, status: "active", removedAt: null },
  ];
  state.people = [
    { id: PERSON_OWNER, tenantId: TENANT_ID, userId: OWNER_USER, status: "active", deletedAt: null, firstName: "Budi", lastName: "Uji" },
    { id: PERSON_OTHER, tenantId: TENANT_ID, userId: OTHER_USER, status: "active", deletedAt: null, firstName: "Sari", lastName: "Uji" },
  ];
  state.incidents = [
    {
      id: INCIDENT_ID, tenantId: TENANT_ID, reference: "INC-2026-TEST1",
      type: "injury", severity: "first_aid_only", status: "under_investigation",
      title: "Insiden uji", description: "Deskripsi", occurredAt: new Date("2026-01-01T00:00:00.000Z"),
      reportedAt: new Date("2026-01-01T01:00:00.000Z"), location: "Lokasi A",
      reportedByTenantUserId: OWNER_TU, rootCause: "Rahasia investigasi",
      contributingFactors: [], assignedInvestigatorTenantUserId: null,
      createdAt: new Date("2026-01-01T01:00:00.000Z"), deletedAt: null,
    },
    {
      id: nextUuid(), tenantId: TENANT_ID, reference: "INC-2026-TEST2",
      type: "near_miss", severity: "no_injury", status: "reported",
      title: "Insiden orang lain", description: null, occurredAt: new Date("2026-01-02T00:00:00.000Z"),
      reportedAt: new Date("2026-01-02T01:00:00.000Z"), location: null,
      reportedByTenantUserId: OTHER_TU, rootCause: null, contributingFactors: [],
      assignedInvestigatorTenantUserId: null,
      createdAt: new Date("2026-01-02T01:00:00.000Z"), deletedAt: null,
    },
  ];
  state.capas = [
    {
      id: CAPA_ID, tenantId: TENANT_ID, reference: "CA-TEST-1", title: "CAPA uji",
      description: null, severity: "medium", status: "open",
      ownerTenantUserId: OWNER_TU, verificationRequired: false, verificationNotes: null,
      verifiedByTenantUserId: null, verifiedAt: null, closedAt: null,
      actionTaken: null, dueOn: null, createdAt: new Date("2026-01-01T00:00:00.000Z"), deletedAt: null,
    },
    {
      id: nextUuid(), tenantId: TENANT_ID, reference: "CA-TEST-2", title: "CAPA orang lain",
      description: null, severity: "low", status: "open",
      ownerTenantUserId: OTHER_TU, verificationRequired: false, verificationNotes: null,
      verifiedByTenantUserId: null, verifiedAt: null, closedAt: null,
      actionTaken: null, dueOn: null, createdAt: new Date("2026-01-01T00:00:00.000Z"), deletedAt: null,
    },
  ];
  const baseAssessment = {
    tenantId: TENANT_ID, reference: "HAZ-TEST-1", jobScope: "Pekerjaan uji",
    occurredAt: new Date("2026-01-01T00:00:00.000Z"), locationOnSite: "Site A",
    reviewStatus: "pending", signingRevision: 1,
    signingFrozenAt: new Date("2026-01-01T02:00:00.000Z"), locked: false,
    deletedAt: null, createdAt: new Date("2026-01-01T00:00:00.000Z"),
  };
  state.assessments = [
    { ...baseAssessment, id: ASSESSMENT_ID },
    { ...baseAssessment, id: ASSESSMENT2_ID, reference: "HAZ-TEST-2" },
  ];
  state.signatures = [
    {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", tenantId: TENANT_ID,
      assessmentId: ASSESSMENT_ID, revision: 1, signatureType: "internal",
      personId: PERSON_OWNER, externalName: null, signerName: null,
      signatureAttachmentId: null, signedAt: null, requestExpiresAt: null,
      createdAt: new Date("2026-01-01T00:00:00.000Z"), updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    },
    {
      id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", tenantId: TENANT_ID,
      assessmentId: ASSESSMENT2_ID, revision: 1, signatureType: "internal",
      personId: PERSON_OTHER, externalName: null, signerName: null,
      signatureAttachmentId: null, signedAt: null, requestExpiresAt: null,
      createdAt: new Date("2026-01-01T00:00:00.000Z"), updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    },
  ];
  state.inspections = [
    {
      id: INSPECTION_ID, tenantId: TENANT_ID, reference: "INS-2026-TEST1",
      typeId: INSPECTION_TYPE_ID, status: "draft", locked: false,
      occurredAt: new Date("2026-03-01T00:00:00.000Z"),
      inspectorTenantUserId: OWNER_TU, supervisorTenantUserId: null,
      locationOnSite: "Area A", notes: null,
      submittedAt: null, submittedByTenantUserId: null,
      closedAt: null, closedByTenantUserId: null,
      createdAt: new Date("2026-03-01T00:00:00.000Z"), deletedAt: null,
    },
    {
      id: INSPECTION_OTHER_ID, tenantId: TENANT_ID, reference: "INS-2026-OTHER",
      typeId: INSPECTION_TYPE_ID, status: "in_progress", locked: false,
      occurredAt: new Date("2026-03-02T00:00:00.000Z"),
      inspectorTenantUserId: OTHER_TU, supervisorTenantUserId: null,
      locationOnSite: null, notes: null,
      submittedAt: null, submittedByTenantUserId: null,
      closedAt: null, closedByTenantUserId: null,
      createdAt: new Date("2026-03-02T00:00:00.000Z"), deletedAt: null,
    },
    {
      id: nextUuid(), tenantId: OTHER_TENANT_ID, reference: "INS-2026-ASING",
      typeId: INSPECTION_TYPE_ID, status: "draft", locked: false,
      occurredAt: new Date("2026-03-03T00:00:00.000Z"),
      inspectorTenantUserId: OWNER_TU, supervisorTenantUserId: null,
      locationOnSite: null, notes: null,
      submittedAt: null, submittedByTenantUserId: null,
      closedAt: null, closedByTenantUserId: null,
      createdAt: new Date("2026-03-03T00:00:00.000Z"), deletedAt: null,
    },
  ];
  state.docs = [
    {
      id: DOCUMENT_ID, tenantId: TENANT_ID, title: "SOP Uji", key: "SOP-001",
      description: "Prosedur uji", status: "published", ownerTenantUserId: OWNER_TU,
      nextReviewOn: "2026-12-20", sourceAttachmentId: "aaaa1111-1111-4111-8111-111111111111",
      createdAt: new Date("2026-03-01T00:00:00.000Z"), deletedAt: null,
    },
    {
      id: nextUuid(), tenantId: TENANT_ID, title: "SOP Orang Lain", key: "SOP-002",
      description: null, status: "draft", ownerTenantUserId: OTHER_TU,
      nextReviewOn: null, createdAt: new Date("2026-03-02T00:00:00.000Z"), deletedAt: null,
    },
    {
      id: nextUuid(), tenantId: OTHER_TENANT_ID, title: "SOP Asing", key: "SOP-ASING",
      description: null, status: "draft", ownerTenantUserId: OWNER_TU,
      nextReviewOn: null, createdAt: new Date("2026-03-03T00:00:00.000Z"), deletedAt: null,
    },
  ];
  state.equipment = [
    {
      id: EQUIPMENT_ID, tenantId: TENANT_ID, assetTag: "EQ-001", name: "Helm Uji",
      serialNumber: "SN-001", status: "in_service", ownership: "owned", isMissing: false,
      currentHolderTenantUserId: OWNER_TU,
      createdAt: new Date("2026-03-01T00:00:00.000Z"), deletedAt: null,
    },
    {
      id: nextUuid(), tenantId: TENANT_ID, assetTag: "EQ-OTHER", name: "Alat Orang Lain",
      serialNumber: "SN-002", status: "in_service", ownership: "owned", isMissing: false,
      currentHolderTenantUserId: OTHER_TU,
      createdAt: new Date("2026-03-02T00:00:00.000Z"), deletedAt: null,
    },
    {
      id: nextUuid(), tenantId: OTHER_TENANT_ID, assetTag: "EQ-ASING", name: "Alat Asing",
      serialNumber: "SN-003", status: "in_service", ownership: "rented", isMissing: false,
      currentHolderTenantUserId: OWNER_TU,
      createdAt: new Date("2026-03-03T00:00:00.000Z"), deletedAt: null,
    },
  ];
  state.audits = [];
  state.attachments = [];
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

/** SQL teks kondisi drizzle — dipakai mock untuk mengenali filter `active`. */
const activeDialect = new PgDialect();
function sqlTextOf(cond: unknown): string {
  try {
    const q = (cond as any)?.toQuery?.({
      escapeName: (n: any) => (typeof n === "string" ? n : String(n?.name ?? n)),
      escapeParam: (_p: unknown, i: number) => `$${i}`,
      escapeString: (s: string) => `'${s}'`,
      casing: (activeDialect as any).casing,
    });
    return String(q?.sql ?? "");
  } catch {
    return "";
  }
}

function selectRows(table: unknown, where: unknown, selection?: any): Row[] {
  const params = where ? paramsOf(where) : [];
  const uuids = params.filter((v): v is string => typeof v === "string" && UUID_RE.test(v));
  const strings = params.filter((v): v is string => typeof v === "string" && !UUID_RE.test(v));

  if (table === tenantUsers) {
    return state.tenantUsers
      // `strings` = lookup by user_id (mapping sesi); `uuids` = resolver pelapor
      // oleh (tenant_id, id) di scopedDb. Keduanya predikat eksplisit.
      .filter(
        (r) =>
          strings.length === 0 ||
          strings.includes(r.userId) ||
          uuids.includes(String(r.id)) ||
          uuids.includes(String(r.tenantId)),
      )
      .map((r) => {
        //lookup tenant_users → users (enrichment nama/email)
        if (selection && "name" in selection) {
          const u = userRows[r.userId];
          return {
            id: r.id,
            displayName: r.displayName ?? null,
            name: u?.name ?? null,
            email: u?.email ?? null,
          };
        }
        return { ...r };
      });
  }
  if (table === people) {
    // SA-HSE-0036 D — enrichment holder: `inArray(people.id, [...])` + tenant
    // + deletedAt IS NULL; dibedakan dari `resolvePersonIds` (eq user_id).
    if (/\bin\s*\(\s*\$/.test(sqlTextOf(where))) {
      const ids = uuids.filter((u) => state.people.some((p) => p.id === u));
      return state.people
        .filter((p) => !p.deletedAt && uuids.includes(p.tenantId) && (ids.length === 0 || ids.includes(p.id)))
        .map((p) => ({ ...p }));
    }
    const personIds = uuids.filter((u) => state.people.some((p) => p.id === u));
    return state.people
      .filter((p) => !p.deletedAt)
      .filter((p) => personIds.length === 0 || personIds.includes(p.id))
      .filter((p) => strings.length === 0 || strings.includes(p.userId) || strings.includes("active"))
      .filter((p) => !strings.includes("active") || p.status === "active")
      .map((p) => ({ ...p }));
  }
  if (table === incidents || table === correctiveActions) {
    const rows = table === incidents ? state.incidents : state.capas;
    const ownerKey = table === incidents ? "reportedByTenantUserId" : "ownerTenantUserId";
    const statusValues = table === incidents
      ? ["reported", "under_investigation", "pending_review", "closed", "reopened"]
      : ["open", "in_progress", "pending_verification", "closed", "cancelled"];
    const filtered = rows.filter(
      (r) =>
        !r.deletedAt &&
        uuids.includes(r.tenantId) &&
        uuids.includes(r[ownerKey]) &&
        (!uuids.some((u) => u !== r.tenantId && u !== r[ownerKey]) || uuids.includes(r.id)) &&
        (!strings.some((s) => statusValues.includes(s)) ||
          strings.filter((s) => statusValues.includes(s)).includes(r.status)),
    );
    if (selection && "c" in selection) return [{ c: filtered.length }];
    return filtered.map((r) => ({ ...r }));
  }
  if (table === inspectionTypes) {
    return [{ id: INSPECTION_TYPE_ID, name: "Inspeksi K3 Lapangan" }];
  }
  if (
    table === inspectionRecords ||
    table === documents ||
    table === equipmentItems
  ) {
    const rows = table === inspectionRecords
      ? state.inspections
      : table === documents
        ? state.docs
        : state.equipment;
    const ownerKey = table === inspectionRecords
      ? "inspectorTenantUserId"
      : table === documents
        ? "ownerTenantUserId"
        : "currentHolderTenantUserId";
    const statusValues = table === inspectionRecords
      ? ["draft", "in_progress", "submitted", "closed"]
      : table === documents
        ? ["draft", "under_review", "published", "archived"]
        : ["in_service", "out_of_service", "in_repair", "lost", "retired"];
    const wantedStatuses = strings.filter((s) => statusValues.includes(s));
    const terms = strings.filter((s) => s.startsWith("%") && s.endsWith("%"));
    const filtered = rows.filter((r) => {
      if (r.deletedAt) return false;
      if (!uuids.includes(r.tenantId)) return false;
      if (!uuids.includes(r[ownerKey])) return false;
      if (uuids.some((u) => u !== r.tenantId && u !== r[ownerKey] && u !== r.id)) {
        if (!uuids.includes(r.id)) return false;
      }
      if (wantedStatuses.length > 0 && !wantedStatuses.includes(r.status)) return false;
      if (terms.length > 0) {
        const searchable = Object.values(r)
          .filter((v): v is string => typeof v === "string")
          .map((v) => v.toLowerCase());
        if (!terms.some((t) => searchable.some((v) => v.includes(t.slice(1, -1).toLowerCase())))) {
          return false;
        }
      }
      return true;
    });
    if (selection && "c" in selection) return [{ c: filtered.length }];
    return filtered.map((r) => ({ ...r }));
  }
  if (table === hazidAssessments) {
    const reviewStatuses = ["pending", "approved", "rejected"];
    const wantedStatuses = strings.filter((s) => reviewStatuses.includes(s));
    const sql = sqlTextOf(where);
    // SA-0033 P3 — filter `active`: pending + locked=false + frozen IS NULL +
    // deleted IS NULL, TANPA klausa `in_progress` (itu milik `draft`). Ini
    // meniru `hazidStatusFilter("active", ...)` pada DB sungguhan.
    const activeOnly =
      /locked\s*=\s*\$/.test(sql) &&
      /signing_frozen_at"?\s+is\s+null/.test(sql) &&
      !/\bin_progress\b/.test(sql);
    const filtered = state.assessments.filter(
      (a) =>
        !a.deletedAt &&
        uuids.includes(a.tenantId) &&
        (!uuids.some((u) => u !== TENANT_ID) || uuids.includes(a.id)) &&
        (wantedStatuses.length === 0 || wantedStatuses.includes(a.reviewStatus)) &&
        (!activeOnly ||
          (a.reviewStatus === "pending" && a.locked !== true && !a.signingFrozenAt)),
    );
    return filtered.map((a) => ({ ...a }));
  }
  if (table === hazidAssessmentSignatures) {
    let rows = [...state.signatures];
    const tenantId = uuids.find((u) => u === TENANT_ID || u === OTHER_TENANT_ID);
    if (tenantId) rows = rows.filter((r) => r.tenantId === tenantId);
    const assessmentId = uuids.find((u) => state.assessments.some((a) => a.id === u));
    if (assessmentId) rows = rows.filter((r) => r.assessmentId === assessmentId);
    const sigId = uuids.find((u) => state.signatures.some((s) => s.id === u));
    if (sigId) rows = rows.filter((r) => r.id === sigId);
    const personIds = uuids.filter((u) => state.people.some((p) => p.id === u));
    if (personIds.length) rows = rows.filter((r) => personIds.includes(String(r.personId)));
    const revision = params.find((v) => typeof v === "number");
    if (typeof revision === "number") rows = rows.filter((r) => r.revision === revision);
    return rows.map((r) => ({ ...r }));
  }
  if (
    table === hazidAssessmentHazards ||
    table === hazidAssessmentTasks ||
    table === hazidAssessmentPPE ||
    table === hazidAssessmentQuestions ||
    table === hazidSigningRounds
  ) {
    return [];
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
    // Resolver pelapor memakai innerJoin tenant_users -> user (scopedDb).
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

function applyUpdate(table: unknown, values: Row, where: unknown): Row[] {
  const params = where ? paramsOf(where) : [];
  const uuids = params.filter((v): v is string => typeof v === "string" && UUID_RE.test(v));
  if (table === incidents || table === correctiveActions) {
    const rows = table === incidents ? state.incidents : state.capas;
    const ownerKey = table === incidents ? "reportedByTenantUserId" : "ownerTenantUserId";
    const row = rows.find(
      (r) => uuids.includes(r.id) && uuids.includes(r.tenantId) && uuids.includes(r[ownerKey]) && !r.deletedAt,
    );
    if (!row) return [];
    const casFrom = params.find(
      (v): v is string =>
        typeof v === "string" &&
        ["open", "in_progress", "pending_verification", "closed", "cancelled"].includes(v),
    );
    if (values.status && casFrom !== undefined && casFrom !== row.status) return [];
    Object.assign(row, values);
    return [{ ...row }];
  }
  if (table === inspectionRecords) {
    const row = state.inspections.find(
      (r) =>
        uuids.includes(r.id) &&
        uuids.includes(r.tenantId) &&
        uuids.includes(r.inspectorTenantUserId) &&
        !r.deletedAt,
    );
    if (!row) return [];
    const casFrom = params.find(
      (v): v is string => typeof v === "string" &&
        ["draft", "in_progress", "submitted", "closed"].includes(v),
    );
    if (values.status && casFrom !== undefined && casFrom !== row.status) return [];
    Object.assign(row, values);
    return [{ ...row }];
  }
  if (table === hazidAssessmentSignatures) {
    const sigId = uuids.find((u) => state.signatures.some((s) => s.id === u));
    const slot = state.signatures.find((r) => r.id === sigId);
    if (!slot || slot.signatureAttachmentId) return [];
    Object.assign(slot, values);
    return [{ ...slot }];
  }
  return [];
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
        if (table === attachments) {
          const full = { ...row, id: nextUuid() };
          state.attachments.push(full);
          return full;
        }
        if (table === incidents) {
          const full = { deletedAt: null, createdAt: new Date(), ...row, id: nextUuid() };
          state.incidents.push(full);
          return full;
        }
        if (table === correctiveActions) {
          const full = { deletedAt: null, createdAt: new Date(), ...row, id: nextUuid() };
          state.capas.push(full);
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
  //Catatan: urutan SQL set_config diuji di tenant-db.test.ts; di sini tenant
  // dari sesi direkam untuk memastikan tidak ada klien yang menentukan tenant.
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
const { documentDownloadRoutes } = await import("../routes/v1/document-downloads");
const { entityRoutes } = await import("../routes/v1/entity");
const app = new Hono();
app.route("/v1/general", generalRoutes);
app.route("/v1/documents", documentDownloadRoutes);
app.route("/v1", entityRoutes);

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
const ADMIN_COOKIE = cookieFor(ADMIN_USER, "admin", "HSE");
const NOMAP_COOKIE = cookieFor(NOMAP_USER);
const NOPERSON_COOKIE = cookieFor(NOPERSON_USER);
const ORIGIN = "http://localhost:4000";

async function req(
  method: string,
  path: string,
  body?: Record<string, unknown>,
  cookie: string | null = OWNER_COOKIE,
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

const validIncident = {
  type: "injury",
  severity: "first_aid_only",
  title: "Insiden baru uji",
  occurredAt: "2026-02-01T08:00:00.000Z",
  location: "Site B",
  description: "Kejadian uji",
};

describe("P1-NA-1 mapping (D-N2 A)", () => {
  test("owner → mapped:true; tanpa mapping → mapped:false 200; admin → 403", async () => {
    resetAll();
    const mine = await req("GET", "/v1/general/me/mapping");
    expect(mine.status).toBe(200);
    expect(mine.json.mapped).toBe(true);
    expect(mine.json.tenantUserId).toBe(OWNER_TU);
    expect(mine.json.personId).toBe(PERSON_OWNER);

    const nomap = await req("GET", "/v1/general/me/mapping", undefined, NOMAP_COOKIE);
    expect(nomap.status).toBe(200);
    expect(nomap.json.mapped).toBe(false);
    expect(nomap.json.tenantUserId).toBeNull();

    // Tanpa mapping: pembuatan insiden ditolak 403 (banner di FE).
    const create = await req("POST", "/v1/general/incidents", validIncident, NOMAP_COOKIE);
    expect(create.status).toBe(403);
    expect(create.json.error.details.reason).toBe("mapping_missing");

    expect((await req("GET", "/v1/general/me/mapping", undefined, ADMIN_COOKIE)).status).toBe(403);
    expect((await req("GET", "/v1/general/me/mapping", undefined, null)).status).toBe(401);
  });
});

describe("P1-NA-2 insiden non-admin (D-N1 A, D-N3 B, D-N6 A, D-N7 A, D-N8 A, D-N12 B)", () => {
  test("create sukses → 201 reference server + owner benar + audit", async () => {
    resetAll();
    const r = await req("POST", "/v1/general/incidents", validIncident);
    expect(r.status).toBe(201);
    expect(/^INC-\d{4}-[0-9A-F]{8}$/.test(String(r.json.data.reference))).toBe(true);
    expect(r.json.data.reportedByTenantUserId).toBe(OWNER_TU);
    expect(r.json.data.tenantId).toBe(TENANT_ID);
    expect(r.json.data.status).toBe("reported");
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]!.action).toBe("create");
    // §54a P1 — GUC diambil dari mapping sesi, BUKAN body klien.
    expect(gucTenants).toContain(TENANT_ID);
    expect(gucTenants).not.toContain(OTHER_TENANT_ID);
    const stored = state.incidents.find((row) => row.id === r.json.data.id);
    expect(stored?.occurredAt instanceof Date).toBe(true);
  });

  test("field server-managed → 400; field wajib hilang → 400; anon → 401; admin → 403", async () => {
    resetAll();
    const byStatus = await req("POST", "/v1/general/incidents", { ...validIncident, status: "closed" });
    expect(byStatus.status).toBe(400);
    expect(byStatus.json.error.details.issues).toContain("status");

    const byRef = await req("POST", "/v1/general/incidents", { ...validIncident, reference: "INC-X" });
    expect(byRef.status).toBe(400);
    expect(byRef.json.error.details.issues).toContain("reference");

    const byOwner = await req("POST", "/v1/general/incidents", { ...validIncident, reportedByTenantUserId: OTHER_TU });
    expect(byOwner.status).toBe(400);
    expect(byOwner.json.error.details.issues).toContain("reportedByTenantUserId");

    const noType = await req("POST", "/v1/general/incidents", { severity: "no_injury", title: "x", occurredAt: validIncident.occurredAt });
    expect(noType.status).toBe(400);

    // tenant NEVER diterima dari klien — strictObject menolak (42501 dicegah).
    const byTenant = await req("POST", "/v1/general/incidents", {
      ...validIncident,
      tenantId: OTHER_TENANT_ID,
    });
    expect(byTenant.status).toBe(400);
    expect(byTenant.json.error.details.issues).toContain("tenantId");

    expect((await req("POST", "/v1/general/incidents", validIncident, null)).status).toBe(401);
    expect((await req("POST", "/v1/general/incidents", validIncident, ADMIN_COOKIE)).status).toBe(403);
  });

  test("daftar hanya milik sendiri; detail orang lain → 404; rootCause tersembunyi sampai closed (D-N3)", async () => {
    resetAll();
    const list = await req("GET", "/v1/general/incidents");
    expect(list.status).toBe(200);
    expect(list.json.data).toHaveLength(1);
    expect(list.json.data[0].id).toBe(INCIDENT_ID);

    const otherIncident = state.incidents[1]!;
    expect((await req("GET", `/v1/general/incidents/${otherIncident.id}`)).status).toBe(404);
    expect((await req("GET", `/v1/general/incidents/${otherIncident.id}`, undefined, OTHER_COOKIE)).status).toBe(200);

    const own = await req("GET", `/v1/general/incidents/${INCIDENT_ID}`);
    expect(own.status).toBe(200);
    expect(own.json.data.rootCause).toBeUndefined();

    state.incidents[0]!.status = "closed";
    const closed = await req("GET", `/v1/general/incidents/${INCIDENT_ID}`);
    expect(closed.json.data.rootCause).toBe("Rahasia investigasi");
  });

  test("filter status `?status=` menyaring milik sendiri; status asing → 400; admin → 403", async () => {
    resetAll();
    // Owner punya 1 insiden under_investigation; yang reported punya OTHER_TU.
    const under = await req("GET", "/v1/general/incidents?status=under_investigation");
    expect(under.status).toBe(200);
    expect(under.json.data).toHaveLength(1);
    expect(under.json.data[0].id).toBe(INCIDENT_ID);

    const reported = await req("GET", "/v1/general/incidents?status=reported");
    expect(reported.status).toBe(200);
    expect(reported.json.data).toHaveLength(0); // TIDAK bocor dari owner lain.

    const invalid = await req("GET", "/v1/general/incidents?status=foo");
    expect(invalid.status).toBe(400);
    expect(invalid.json.error.details.issues).toContain("status");
    expect((await req("GET", "/v1/general/incidents?status=closed", undefined, ADMIN_COOKIE)).status).toBe(403);
    expect(gucTenants.every((t) => t === TENANT_ID)).toBe(true);
    expect(gucTenants).not.toContain(OTHER_TENANT_ID);
  });

  test("detail memuat pelapor aditif (nama/email) tanpa supabase_sub/token", async () => {
    resetAll();
    const own = await req("GET", `/v1/general/incidents/${INCIDENT_ID}`);
    expect(own.status).toBe(200);
    expect(own.json.data.reportedByName).toBe("Budi Pelapor");
    // Guard: field sensitif TIDAK pernah ikut terkirim ke klien.
    expect(own.json.data.supabaseSub).toBeUndefined();
    expect(own.json.data.supabase_sub).toBeUndefined();
    expect(JSON.stringify(own.json.data)).not.toContain("sub-");
  });

  test("PATCH edit selama reported → 200; setelah investigasi → 409; orang lain → 404; server-managed → 400", async () => {
    resetAll();
    const mine = state.incidents[0]!;
    mine.status = "reported";
    const ok = await req("PATCH", `/v1/general/incidents/${INCIDENT_ID}`, { title: "Judul revisi" });
    expect(ok.status).toBe(200);
    expect(ok.json.data.title).toBe("Judul revisi");

    mine.status = "under_investigation";
    const late = await req("PATCH", `/v1/general/incidents/${INCIDENT_ID}`, { title: "Terlambat" });
    expect(late.status).toBe(409);

    const otherIncident = state.incidents[1]!;
    expect((await req("PATCH", `/v1/general/incidents/${otherIncident.id}`, { title: "x" })).status).toBe(404);

    mine.status = "reported";
    const managed = await req("PATCH", `/v1/general/incidents/${INCIDENT_ID}`, { rootCause: "x" });
    expect(managed.status).toBe(400);
  });

  test("DELETE batalkan selama reported → 200 lalu GET 404 (D-N8 A)", async () => {
    resetAll();
    state.incidents[0]!.status = "reported";
    const del = await req("DELETE", `/v1/general/incidents/${INCIDENT_ID}`);
    expect(del.status).toBe(200);
    expect((await req("GET", `/v1/general/incidents/${INCIDENT_ID}`)).status).toBe(404);
  });

  test("non-admin memanggil A1 → 403 (guard tidak dilonggarkan)", async () => {
    resetAll();
    expect((await req("POST", "/v1/incidents", validIncident)).status).toBe(403);
    expect((await req("GET", "/v1/incidents")).status).toBe(403);
  });

  test("CSRF Origin asing → 403 tanpa perubahan", async () => {
    resetAll();
    const before = state.incidents.length;
    const r = await req("POST", "/v1/general/incidents", validIncident, OWNER_COOKIE, "https://evil.example");
    expect(r.status).toBe(403);
    expect(state.incidents).toHaveLength(before);
  });
});

/**
 * SA-HSE-0027 P1-ADM-1 — create insiden A1 (`POST /v1/incidents`) harus
 * mengisi `reference` NOT NULL di server memakai helper `incidentReference`
 * (pola `INC-<tahun>-<8hex>`), tanpa mengubah jalur G1 dan kontrak body.
 */
describe("P1-ADM-1 create insiden A1 — reference server", () => {
  test("admin/HSE create lengkap → 201 + reference server + tenant dari sesi", async () => {
    resetAll();
    const before = state.incidents.length;
    const r = await req("POST", "/v1/incidents", validIncident, ADMIN_COOKIE);
    expect(r.status).toBe(201);
    expect(r.json.entity).toBe("incidents");
    expect(/^INC-\d{4}-[0-9A-F]{8}$/.test(String(r.json.data.reference))).toBe(true);
    expect(r.json.data.tenantId).toBe(TENANT_ID);
    expect(r.json.data.title).toBe(validIncident.title);
    expect(r.json.data.type).toBe(validIncident.type);
    expect(r.json.data.severity).toBe(validIncident.severity);
    // `status` default 'reported' berasal dari DB (fake DB tidak menerapkan
    // default), jadi tidak di-assert di sini — yang diuji: reference server.
    expect(String(r.json.data.occurredAt)).toBe(validIncident.occurredAt);
    expect(state.incidents).toHaveLength(before + 1);
    // §54a A1 — string ISO dari FE HARUS menjadi Date sebelum ke drizzle.
    const stored = state.incidents.find((row) => row.id === r.json.data.id);
    expect(typeof validIncident.occurredAt).toBe("string");
    expect(stored?.occurredAt instanceof Date).toBe(true);
    expect((stored?.occurredAt as Date).toISOString()).toBe(validIncident.occurredAt);
    // GUC RLS juga diset untuk jalur A1 dari tenant sesi (bukan klien).
    expect(gucTenants).toContain(TENANT_ID);
  });

  test("occurredAt tidak valid → 400 sebelum drizzle; tenant klien diabaikan", async () => {
    resetAll();
    const before = state.incidents.length;
    const bad = await req("POST", "/v1/incidents", {
      ...validIncident,
      occurredAt: "bukan-tanggal",
    }, ADMIN_COOKIE);
    expect(bad.status).toBe(400);
    expect(state.incidents).toHaveLength(before);

    const forged = await req("POST", "/v1/incidents", {
      ...validIncident,
      tenantId: OTHER_TENANT_ID,
    }, ADMIN_COOKIE);
    expect(forged.status).toBe(201);
    expect(forged.json.data.tenantId).toBe(TENANT_ID);
    const stored = state.incidents.find((row) => row.id === forged.json.data.id);
    expect(stored?.tenantId).toBe(TENANT_ID);
    expect(gucTenants.every((t) => t === TENANT_ID)).toBe(true);
  });

  test("client mengirim reference → diabaikan, server tetap yang mengisi", async () => {
    resetAll();
    const r = await req("POST", "/v1/incidents", {
      ...validIncident,
      reference: "INC-PALSU-9999",
    }, ADMIN_COOKIE);
    expect(r.status).toBe(201);
    expect(r.json.data.reference).not.toBe("INC-PALSU-9999");
    expect(/^INC-\d{4}-[0-9A-F]{8}$/.test(String(r.json.data.reference))).toBe(true);
    const stored = state.incidents.find((row) => row.id === r.json.data.id);
    expect(stored?.reference).toBe(r.json.data.reference);
  });

  test("G1 non-admin tidak berubah: reference server + client reference tetap 400", async () => {
    resetAll();
    const ok = await req("POST", "/v1/general/incidents", validIncident);
    expect(ok.status).toBe(201);
    expect(/^INC-\d{4}-[0-9A-F]{8}$/.test(String(ok.json.data.reference))).toBe(true);

    const forged = await req("POST", "/v1/general/incidents", {
      ...validIncident,
      reference: "INC-X",
    });
    expect(forged.status).toBe(400);
    expect(forged.json.error.details.issues).toContain("reference");
  });
});

describe("P1-NA-3 HIRA crew (D-N1 B, D-N5 B)", () => {
  test("daftar hanya assessment berisi signature saya; detail tanpa signature saya → 404", async () => {
    resetAll();
    const list = await req("GET", "/v1/general/hira");
    expect(list.status).toBe(200);
    expect(list.json.data).toHaveLength(1);
    expect(list.json.data[0].id).toBe(ASSESSMENT_ID);
    expect(list.json.data[0].mySignature.id).toBe("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");

    const own = await req("GET", `/v1/general/hira/${ASSESSMENT_ID}`);
    expect(own.status).toBe(200);
    expect(own.json.data.mySignature.id).toBe("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
    expect(own.json.data.roster[0].isMine).toBe(true);
    expect(own.json.data.roster[0].name).toBeTruthy();

    expect((await req("GET", `/v1/general/hira/${ASSESSMENT2_ID}`)).status).toBe(404);
    expect((await req("GET", "/v1/general/hira", undefined, ADMIN_COOKIE)).status).toBe(403);
  });

  test("filter status HIRA (`reviewStatus`) menyaring roster saya; tenant asing tidak ikut", async () => {
    resetAll();
    state.assessments[1]!.reviewStatus = "approved";
    state.signatures.push({
      id: nextUuid(), tenantId: TENANT_ID, assessmentId: ASSESSMENT2_ID, revision: 1,
      signatureType: "internal", personId: PERSON_OWNER, externalName: null, signerName: null,
      signatureAttachmentId: null, signedAt: null, requestExpiresAt: null,
      createdAt: new Date("2026-01-01T00:00:00.000Z"), updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    // Assessment tenant lain + signature atas person saya: tetap tak boleh tampil.
    const foreignId = nextUuid();
    state.assessments.push({
      id: foreignId, tenantId: OTHER_TENANT_ID, reference: "HAZ-ASING", jobScope: "Asing",
      reviewStatus: "pending", signingRevision: 1, signingFrozenAt: null, locked: false,
      deletedAt: null, createdAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    state.signatures.push({
      id: nextUuid(), tenantId: OTHER_TENANT_ID, assessmentId: foreignId, revision: 1,
      signatureType: "internal", personId: PERSON_OWNER, externalName: null, signerName: null,
      signatureAttachmentId: null, signedAt: null, requestExpiresAt: null,
      createdAt: new Date("2026-01-01T00:00:00.000Z"), updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    });

    const pending = await req("GET", "/v1/general/hira?status=pending");
    expect(pending.status).toBe(200);
    expect(pending.json.data).toHaveLength(1);
    expect(pending.json.data[0].id).toBe(ASSESSMENT_ID);
    expect(pending.json.data[0].reviewStatus).toBe("pending");

    const approved = await req("GET", "/v1/general/hira?status=approved");
    expect(approved.status).toBe(200);
    expect(approved.json.data).toHaveLength(1);
    expect(approved.json.data[0].id).toBe(ASSESSMENT2_ID);

    const all = await req("GET", "/v1/general/hira");
    expect(all.json.data).toHaveLength(2); // default 200 = perilaku lama.
    expect(JSON.stringify(all.json)).not.toContain("HAZ-ASING");

    // Pagination aditif (FE /workspace: 25/halaman) tidak mengubah default.
    const page2 = await req("GET", "/v1/general/hira?limit=1&offset=1");
    expect(page2.status).toBe(200);
    expect(page2.json.data).toHaveLength(1);
    expect(page2.json.data[0].id).toBe(ASSESSMENT2_ID);
    expect(page2.json.total).toBe(2);

    const invalid = await req("GET", "/v1/general/hira?status=foo");
    expect(invalid.status).toBe(400);
    expect(invalid.json.error.details.issues).toContain("status");
    expect((await req("GET", "/v1/general/hira?status=pending", undefined, ADMIN_COOKIE)).status).toBe(403);
    expect(gucTenants.every((t) => t === TENANT_ID)).toBe(true);
    expect(gucTenants).not.toContain(OTHER_TENANT_ID);
  });

  test("SA-0033 P3/C: penanda `active` + filter `?status=active` (D33-8=A, D33-9=A)", async () => {
    resetAll();
    // baseAssessment = pending + unlocked TETAPI frozen → TIDAK aktif (D33-8=A).
    const list = await req("GET", "/v1/general/hira");
    expect(list.status).toBe(200);
    expect(list.json.data[0].id).toBe(ASSESSMENT_ID);
    expect(list.json.data[0].active).toBe(false);
    expect(list.json.data[0].state).toBe("pending"); // frozen tetap pending (P1)

    const frozen = await req("GET", "/v1/general/hira?status=active");
    expect(frozen.status).toBe(200);
    expect(frozen.json.data).toHaveLength(0);

    // Unfrozen pending milik crew → aktif.
    state.assessments[0]!.signingFrozenAt = null;
    const active = await req("GET", "/v1/general/hira?status=active");
    expect(active.json.data).toHaveLength(1);
    expect(active.json.data[0].active).toBe(true);

    // Locked / approved / rejected → tidak aktif.
    state.assessments[0]!.locked = true;
    expect((await req("GET", "/v1/general/hira?status=active")).json.data).toHaveLength(0);
    state.assessments[0]!.locked = false;
    state.assessments[0]!.reviewStatus = "approved";
    expect((await req("GET", "/v1/general/hira?status=active")).json.data).toHaveLength(0);
    state.assessments[0]!.reviewStatus = "rejected";
    expect((await req("GET", "/v1/general/hira?status=active")).json.data).toHaveLength(0);

    // D33-9=A — kumpulan tetap submitter+crew SENDIRI; tenant asing tak tampil.
    state.assessments[0]!.reviewStatus = "pending";
    const foreignId = nextUuid();
    state.assessments.push({
      id: foreignId, tenantId: OTHER_TENANT_ID, reference: "HAZ-ASING-P3", jobScope: "Asing",
      reviewStatus: "pending", signingRevision: 1, signingFrozenAt: null, locked: false,
      deletedAt: null, createdAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    state.signatures.push({
      id: nextUuid(), tenantId: OTHER_TENANT_ID, assessmentId: foreignId, revision: 1,
      signatureType: "internal", personId: PERSON_OWNER, externalName: null, signerName: null,
      signatureAttachmentId: null, signedAt: null, requestExpiresAt: null,
      createdAt: new Date("2026-01-01T00:00:00.000Z"), updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    const own = await req("GET", "/v1/general/hira?status=active");
    expect(own.json.data).toHaveLength(1);
    expect(own.json.data[0].id).toBe(ASSESSMENT_ID);
    expect(JSON.stringify(own.json)).not.toContain("HAZ-ASING-P3");

    // Guard tidak dilonggarkan: status asing 400, anon 401, admin 403 di G1.
    expect((await req("GET", "/v1/general/hira?status=bogus")).status).toBe(400);
    expect((await req("GET", "/v1/general/hira?status=active", undefined, null)).status).toBe(401);
    expect((await req("GET", "/v1/general/hira?status=active", undefined, ADMIN_COOKIE)).status).toBe(403);
    expect(gucTenants.every((t) => t === TENANT_ID)).toBe(true);
    expect(gucTenants).not.toContain(OTHER_TENANT_ID);
  });

  test("tanda tangan milik sendiri → 200; milik orang lain → 404; ink invalid → 400", async () => {
    resetAll();
    const mine = state.signatures[0]!;
    const ok = await req("POST", `/v1/general/hira/signatures/${mine.id}/sign`, {
      revision: 1, ink: PNG_1X1, reviewed: true,
    });
    expect(ok.status).toBe(200);
    expect(ok.json.data.signedAt).toBeTruthy();
    expect(state.attachments).toHaveLength(1);
    expect(state.audits.some((a) => a.action === "sign")).toBe(true);

    resetAll();
    const other = state.signatures[1]!;
    const denied = await req("POST", `/v1/general/hira/signatures/${other.id}/sign`, {
      revision: 1, ink: PNG_1X1, reviewed: true,
    });
    expect(denied.status).toBe(404);
    expect(state.attachments).toHaveLength(0);

    const badInk = await req("POST", `/v1/general/hira/signatures/${mine.id}/sign`, {
      revision: 1, ink: "bukan-data-url", reviewed: true,
    });
    expect(badInk.status).toBe(400);
  });
});

describe("P1-NA-4 CAPA owner (D-N4 A)", () => {
  test("detail orang lain → 404; owner open→in_progress→pending_verification → 200", async () => {
    resetAll();
    const otherCapa = state.capas[1]!;
    expect((await req("GET", `/v1/general/capa/${otherCapa.id}`)).status).toBe(404);

    const start = await req("PATCH", `/v1/general/capa/${CAPA_ID}`, { status: "in_progress" });
    expect(start.status).toBe(200);
    expect(start.json.data.status).toBe("in_progress");

    const progress = await req("PATCH", `/v1/general/capa/${CAPA_ID}`, { actionTaken: "Sedang dikerjakan" });
    expect(progress.status).toBe(200);
    expect(progress.json.data.actionTaken).toBe("Sedang dikerjakan");
    expect(progress.json.data.status).toBe("in_progress");

    const submit = await req("PATCH", `/v1/general/capa/${CAPA_ID}`, {
      status: "pending_verification", verificationNotes: "Siap diperiksa",
    });
    expect(submit.status).toBe(200);
    expect(submit.json.data.status).toBe("pending_verification");
    expect(submit.json.data.verificationNotes).toBe("Siap diperiksa");
  });

  test("filter status CAPA menyaring owner saya; tenant asing tidak ikut; status asing → 400", async () => {
    resetAll();
    state.capas[0]!.status = "in_progress";
    // CAPA tenant lain dengan owner id sama tetap tak boleh tampil.
    state.capas.push({
      id: nextUuid(), tenantId: OTHER_TENANT_ID, reference: "CA-ASING", title: "CAPA asing",
      description: null, severity: "low", status: "open", ownerTenantUserId: OWNER_TU,
      verificationRequired: false, verificationNotes: null, verifiedByTenantUserId: null,
      verifiedAt: null, closedAt: null, actionTaken: null, dueOn: null,
      createdAt: new Date("2026-01-01T00:00:00.000Z"), deletedAt: null,
    });

    const progress = await req("GET", "/v1/general/capa?status=in_progress");
    expect(progress.status).toBe(200);
    expect(progress.json.data).toHaveLength(1);
    expect(progress.json.data[0].id).toBe(CAPA_ID);

    const open = await req("GET", "/v1/general/capa?status=open");
    expect(open.status).toBe(200);
    expect(open.json.data).toHaveLength(0); // milik owner lain + tenant asing.
    expect(JSON.stringify(open.json)).not.toContain("CA-ASING");

    const all = await req("GET", "/v1/general/capa");
    expect(all.json.data).toHaveLength(1);

    const invalid = await req("GET", "/v1/general/capa?status=foo");
    expect(invalid.status).toBe(400);
    expect(invalid.json.error.details.issues).toContain("status");
    expect((await req("GET", "/v1/general/capa?status=open", undefined, ADMIN_COOKIE)).status).toBe(403);
    expect(gucTenants.every((t) => t === TENANT_ID)).toBe(true);
    expect(gucTenants).not.toContain(OTHER_TENANT_ID);
  });

  test("close/cancel/reopen → 403; lompat status → 409; server-managed → 400; CAPA orang lain → 404; admin → 403", async () => {
    resetAll();
    expect((await req("PATCH", `/v1/general/capa/${CAPA_ID}`, { status: "closed" })).status).toBe(403);
    expect((await req("PATCH", `/v1/general/capa/${CAPA_ID}`, { status: "cancelled" })).status).toBe(403);
    expect((await req("PATCH", `/v1/general/capa/${CAPA_ID}`, { status: "pending_verification" })).status).toBe(409);
    expect((await req("PATCH", `/v1/general/capa/${CAPA_ID}`, { verifiedAt: "2026-01-01T00:00:00.000Z" })).status).toBe(400);
    expect((await req("PATCH", `/v1/general/capa/${CAPA_ID}`, { ownerTenantUserId: OTHER_TU })).status).toBe(400);

    const otherCapa = state.capas[1]!;
    expect((await req("PATCH", `/v1/general/capa/${otherCapa.id}`, { status: "in_progress" })).status).toBe(404);
    expect((await req("PATCH", `/v1/general/capa/${CAPA_ID}`, { status: "in_progress" }, ADMIN_COOKIE)).status).toBe(403);

    // Progres saat pending_verification → 409 read-only.
    state.capas[0]!.status = "pending_verification";
    expect((await req("PATCH", `/v1/general/capa/${CAPA_ID}`, { actionTaken: "x" })).status).toBe(409);
  });
});

describe("SA-HSE-0036 B2 — Inspeksi milik pemeriksa (P-INS/P/N)", () => {
  test("P-INS-2/3: daftar milik sendiri + detail enrichment + transisi draft→in_progress→submitted + audit", async () => {
    resetAll();
    const list = await req("GET", "/v1/general/inspections");
    expect(list.status).toBe(200);
    expect(list.json.total).toBe(1);
    expect(list.json.data[0].id).toBe(INSPECTION_ID);
    expect(JSON.stringify(list.json)).not.toContain("INS-2026-OTHER");
    expect(JSON.stringify(list.json)).not.toContain("INS-2026-ASING");

    const detail = await req("GET", `/v1/general/inspections/${INSPECTION_ID}`);
    expect(detail.status).toBe(200);
    expect(detail.json.data.typeName).toBe("Inspeksi K3 Lapangan");
    expect(detail.json.data.inspectorName).toBe("Budi Pelapor");

    const start = await req("PATCH", `/v1/general/inspections/${INSPECTION_ID}`, {
      status: "in_progress", notes: "Pemeriksaan dimulai",
    });
    expect(start.status).toBe(200);
    expect(start.json.data.status).toBe("in_progress");
    expect(start.json.data.notes).toBe("Pemeriksaan dimulai");

    const send = await req("PATCH", `/v1/general/inspections/${INSPECTION_ID}`, {
      status: "submitted", locationOnSite: "Area A-2",
    });
    expect(send.status).toBe(200);
    expect(send.json.data.status).toBe("submitted");
    expect(send.json.data.submittedByTenantUserId).toBe(OWNER_TU);
    expect(send.json.data.submittedAt).toBeTruthy();
    expect(send.json.data.locationOnSite).toBe("Area A-2");
    expect(state.audits.some((a) => a.entityType === "inspection_record" && a.action === "status_change")).toBe(true);
    expect(state.audits.every((a) => !a.summary.includes("@"))).toBe(true); // tanpa PII

    const filtered = await req("GET", "/v1/general/inspections?status=submitted&q=TEST1");
    expect(filtered.json.data).toHaveLength(1);
    expect((await req("GET", "/v1/general/inspections?status=foo")).status).toBe(400);
    expect(gucTenants).not.toContain(OTHER_TENANT_ID);
  });

  test("P-INS-4/N-INS-6: admin lock → close, pemilik melihat closed + nama penutup; konten saat locked 409", async () => {
    resetAll();
    await req("PATCH", `/v1/general/inspections/${INSPECTION_ID}`, { status: "in_progress" });
    await req("PATCH", `/v1/general/inspections/${INSPECTION_ID}`, { status: "submitted" });
    state.inspections[0]!.locked = true;
    state.inspections[0]!.status = "closed";
    state.inspections[0]!.closedByTenantUserId = OWNER_TU;

    const detail = await req("GET", `/v1/general/inspections/${INSPECTION_ID}`);
    expect(detail.status).toBe(200);
    expect(detail.json.data.status).toBe("closed");
    expect(detail.json.data.closedByName).toBe("Budi Pelapor");

    const locked = await req("PATCH", `/v1/general/inspections/${INSPECTION_ID}`, { notes: "ubah" });
    expect(locked.status).toBe(409);
    expect(locked.json.error.details.reason).toBe("locked_content");
    const reopen = await req("PATCH", `/v1/general/inspections/${INSPECTION_ID}`, { status: "in_progress" });
    expect(reopen.status).toBe(403);
    expect(reopen.json.error.details.reason).toBe("admin_only_status");
  });

  test("N-INS-1/2/3/4/5/8: bukan pemilik 404, lintas tenant 404, anon 401, admin 403, strict 400, CSRF 403", async () => {
    resetAll();
    expect((await req("GET", `/v1/general/inspections/${INSPECTION_OTHER_ID}`)).status).toBe(404);
    expect((await req("PATCH", `/v1/general/inspections/${INSPECTION_OTHER_ID}`, { status: "in_progress" })).status).toBe(404);
    const crossTenant = state.inspections.find((r) => r.reference === "INS-2026-ASING")!;
    expect((await req("GET", `/v1/general/inspections/${crossTenant.id}`, undefined, OTHER_COOKIE)).status).toBe(404);
    expect((await req("GET", "/v1/general/inspections", undefined, null)).status).toBe(401);
    expect((await req("GET", "/v1/general/inspections", undefined, ADMIN_COOKIE)).status).toBe(403);
    expect((await req("PATCH", `/v1/general/inspections/${INSPECTION_ID}`, { status: "closed" })).status).toBe(403);
    expect((await req("PATCH", `/v1/general/inspections/${INSPECTION_ID}`, { status: "closed" })).json.error.details.reason).toBe("admin_only_status");
    expect((await req("PATCH", `/v1/general/inspections/${INSPECTION_ID}`, { locked: true })).status).toBe(400);
    expect((await req("PATCH", `/v1/general/inspections/${INSPECTION_ID}`, { inspectorTenantUserId: OTHER_TU })).status).toBe(400);
    expect((await req("PATCH", `/v1/general/inspections/${INSPECTION_ID}`, { status: "in_progress" }, OWNER_COOKIE, "http://evil.example.test")).status).toBe(403);
    expect(state.inspections[0]!.status).toBe("draft");
  });

  test("G1 search grup inspections mengarah ke /workspace/inspeksi", async () => {
    resetAll();
    const r = await req("GET", "/v1/general/search?q=TEST1");
    expect(r.status).toBe(200);
    const group = r.json.groups.find((g: any) => g.type === "inspections");
    expect(group).toBeTruthy();
    expect(group.items[0].href).toBe("/workspace/inspeksi");
  });
});

describe("SA-HSE-0036 C — Dokumen milik pemilik baca-saja (P-DOC/N-DOC)", () => {
  test("P-DOC-1/2/N-DOC-1/2/3/5: list/detail milik sendiri, nama pemilik, orang lain 404, admin 403, anon 401, master tetap 403", async () => {
    resetAll();
    const list = await req("GET", "/v1/general/documents");
    expect(list.status).toBe(200);
    expect(list.json.total).toBe(1);
    expect(list.json.data[0].id).toBe(DOCUMENT_ID);
    expect(JSON.stringify(list.json)).not.toContain("SOP Orang Lain");
    expect(JSON.stringify(list.json)).not.toContain("SOP Asing");

    const detail = await req("GET", `/v1/general/documents/${DOCUMENT_ID}`);
    expect(detail.status).toBe(200);
    expect(detail.json.data.ownerName).toBe("Budi Pelapor");
    expect(detail.json.data.status).toBe("published");
    expect(detail.json.data.nextReviewOn).toBe("2026-12-20");

    expect((await req("GET", "/v1/general/documents?status=published&q=SOP-001")).json.data).toHaveLength(1);
    expect((await req("GET", "/v1/general/documents?status=foo")).status).toBe(400);
    expect((await req("PATCH", `/v1/general/documents/${DOCUMENT_ID}`, { description: "ubah" })).status).toBe(404);
    expect((await req("POST", "/v1/general/documents", { title: "baru" })).status).toBe(404);
    expect((await req("GET", "/v1/general/documents", undefined, ADMIN_COOKIE)).status).toBe(403);
    expect((await req("GET", "/v1/general/documents", undefined, null)).status).toBe(401);
    expect((await req("GET", `/v1/documents/${DOCUMENT_ID}/master`)).status).toBe(403);

    const other = state.docs[1]!;
    expect((await req("GET", `/v1/general/documents/${other.id}`)).status).toBe(404);
    const foreign = state.docs[2]!;
    expect((await req("GET", `/v1/general/documents/${foreign.id}`, undefined, OTHER_COOKIE)).status).toBe(404);
    expect(gucTenants).not.toContain(OTHER_TENANT_ID);

    const search = await req("GET", "/v1/general/search?q=SOP-001");
    const group = search.json.groups.find((g: any) => g.type === "documents");
    expect(group.items[0].href).toBe("/workspace/dokumen");
  });
});

describe("SA-HSE-0037 — Peralatan yang dipegang saya baca-saja (P-EQ37/N-EQ37)", () => {
  test("P-EQ37-2/4 & N-EQ37-1/3/4/8/9: daftar/detail milik tenant_users sesi, tanpa baris people tetap tampil; orang lain/asing 404; admin 403; anon 401", async () => {
    resetAll();
    // N-EQ37-1: NOPERSON_COOKIE tidak punya baris `people`, tetapi mapped di tenant_users.
    const noperson = await req("GET", "/v1/general/equipment", undefined, NOPERSON_COOKIE);
    expect(noperson.status).toBe(200);
    expect(noperson.json.data).toHaveLength(0);
    expect(noperson.json.total).toBe(0);

    const list = await req("GET", "/v1/general/equipment");
    expect(list.status).toBe(200);
    expect(list.json.total).toBe(1);
    expect(list.json.data[0].id).toBe(EQUIPMENT_ID);
    expect(list.json.data[0].currentHolderTenantUserId).toBe(OWNER_TU);
    expect(JSON.stringify(list.json)).not.toContain("EQ-OTHER");
    expect(JSON.stringify(list.json)).not.toContain("EQ-ASING");

    const detail = await req("GET", `/v1/general/equipment/${EQUIPMENT_ID}`);
    expect(detail.status).toBe(200);
    expect(detail.json.data.currentHolderName).toBe("Budi Pelapor");
    expect(detail.json.data.currentHolderEmail).toBe("budi@example.test");
    expect(detail.json.data.status).toBe("in_service");

    expect((await req("GET", "/v1/general/equipment?status=in_service&q=EQ-001")).json.data).toHaveLength(1);
    expect((await req("GET", "/v1/general/equipment?status=foo")).status).toBe(400);

    const other = state.equipment[1]!;
    expect((await req("GET", `/v1/general/equipment/${other.id}`)).status).toBe(404);
    const foreign = state.equipment[2]!;
    expect((await req("GET", `/v1/general/equipment/${foreign.id}`, undefined, OTHER_COOKIE)).status).toBe(404);
    expect((await req("PATCH", `/v1/general/equipment/${EQUIPMENT_ID}`, { status: "lost" })).status).toBe(404);
    expect((await req("PATCH", `/v1/general/equipment/${EQUIPMENT_ID}`, { isMissing: true })).status).toBe(404);
    expect((await req("POST", "/v1/general/equipment", { assetTag: "EQ-BARU" })).status).toBe(404);

    expect((await req("GET", "/v1/general/equipment", undefined, ADMIN_COOKIE)).status).toBe(403);
    expect((await req("GET", "/v1/general/equipment", undefined, null)).status).toBe(401);
    expect(gucTenants).not.toContain(OTHER_TENANT_ID);

    // P-EQ37-4: widget "Peralatan saya" (MINE_SPECS) sejalan dengan list G1.
    const search = await req("GET", "/v1/general/search?q=EQ-001");
    const group = search.json.groups.find((g: any) => g.type === "equipment");
    expect(group.items[0].href).toBe("/workspace/peralatan");
    expect(group.items).toHaveLength(1);
  });

  test("N-EQ37-2: tanpa mapping tenant_users → 403 mapping_missing + daftar kosong", async () => {
    resetAll();
    const r = await req("GET", "/v1/general/equipment", undefined, NOMAP_COOKIE);
    expect(r.status).toBe(403);
    expect(r.json.error.details.reason).toBe("mapping_missing");
  });
});
