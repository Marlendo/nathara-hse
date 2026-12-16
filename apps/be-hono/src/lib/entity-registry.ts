/**
 * B2-1 — registry entitas `/v1/:entity` (kontrak method/body/header/query
 * TETAP dari `apps/web/src/app/api/v1/[entity]/*` + `lib/api/permissions.ts`).
 *
 * DB = drizzle langsung ke cluster sentral. NOL Supabase.from/RLS.
 * Kolom sensitif (password/hash/secret/token) TIDAK pernah dikembalikan.
 *
 * CATAT: schema `@beaconhs/db` terikat drizzle 0.45.2, BE 0.45.4. Objek
 * schema/database dinormalisasi ke `any` di boundary ini — TANPA ubah dep
 * atau lockfile (SA §12: NOL dep baru).
 */
import { randomUUID } from "node:crypto";
import { and, count, eq, ilike, isNull, or } from "drizzle-orm";
import {
  auditLog,
  complianceObligations,
  correctiveActions,
  documentBooks,
  documentCategories,
  documents,
  documentTypes,
  equipmentItems,
  hazidAssessmentSignatures,
  hazidAssessments,
  incidents,
  inspectionRecords,
  journalEntries,
  orgUnits,
  people,
  ppeItems,
  reportDefinitions,
  reportRuns,
  reportSchedules,
  tenantUsers,
  trainingRecords,
} from "@beaconhs/db/schema";
import { getDb, withTenantDb } from "./db";
import {
  allowedIncidentTransitions,
  incidentReference,
  type IncidentStatus,
} from "./incident-workflow";
import {
  HAZID_MANAGED_FIELDS,
  checkApprove,
  isHazidReviewStatus,
} from "./hazid-workflow";
import {
  CAPA_MANAGED_FIELDS,
  allowedCapaTransitions,
  capaReference,
  checkCapaClose,
  isCapaStatus,
} from "./capa-workflow";
import { hasPermission, tenantIdFor, type Principal } from "./principal";

type AnyTable = any;
type AnyDb = any;

export type EntityDef = {
  key: string;
  label: string;
  table: AnyTable;
  searchColumns: string[];
  readPermission: string;
  writePermission: string | null;
  patchPermission: string | null;
  deletePermission: string | null;
  recordable: boolean;
};

const def = (
  key: string,
  label: string,
  table: AnyTable,
  category: string,
  searchColumns: string[],
  extra: Partial<EntityDef> = {},
): EntityDef => ({
  key,
  label,
  table,
  searchColumns,
  readPermission: READ_PERMISSION[category] ?? `${category}.read.all`,
  writePermission: WRITE_PERMISSION[category] ?? null,
  patchPermission: PATCH_PERMISSION[category] ?? null,
  deletePermission: DELETE_PERMISSION[category] ?? null,
  recordable: !key.startsWith("report_"),
  ...extra,
});

const READ_PERMISSION: Record<string, string> = {
  incidents: "incidents.read.all",
  inspections: "inspections.read.all",
  hazid: "hazid.read.all",
  training: "training.read.all",
  documents: "documents.read",
  equipment: "equipment.read.all",
  ppe: "ppe.read.all",
  corrective_actions: "ca.read.all",
  compliance: "compliance.read",
  people: "people.read.all",
  reports: "reports.read",
  journals: "journals.read.all",
  locations: "locations.read.all",
};

const WRITE_PERMISSION: Record<string, string> = {
  incidents: "incidents.manage",
  inspections: "inspections.manage",
  hazid: "hazid.manage",
  training: "training.manage",
  documents: "documents.manage",
  equipment: "equipment.manage",
  ppe: "ppe.manage",
  corrective_actions: "ca.manage",
  people: "people.manage",
  journals: "journals.manage",
  locations: "locations.manage",
  // B2-5 — entitas baru (reportDefinitions/complianceObligations).
  "compliance-obligations": "compliance.assign",
  reports: "reports.builder",
  "report-schedules": "reports.schedule",
};

const PATCH_PERMISSION = WRITE_PERMISSION;
const DELETE_PERMISSION: Record<string, string> = {
  incidents: "incidents.delete",
  documents: "documents.delete",
  people: "people.delete",
  equipment: "equipment.delete",
};

export const ENTITIES: readonly EntityDef[] = [
  def("incidents", "Insiden", incidents, "incidents", ["reference", "title", "description"]),
  def("inspections", "Inspeksi", inspectionRecords, "inspections", ["reference"]),
  def("equipment", "Peralatan", equipmentItems, "equipment", ["assetTag", "name", "serialNumber"]),
  def("people", "People", people, "people", ["firstName", "lastName", "employeeNo", "email"]),
  def("training", "Pelatihan", trainingRecords, "training", ["title", "code"]),
  def("documents", "Dokumen", documents, "documents", ["title", "key", "description"]),
  def("compliance", "Kepatuhan", documents, "compliance", ["title", "key"]),
  def("journals", "Jurnal", journalEntries, "journals", ["reference", "title"]),
  def("ppe", "APD", ppeItems, "ppe", ["name", "description"]),
  def("locations", "Lokasi", orgUnits, "locations", ["name", "code"]),
  def("org-units", "Unit Organisasi", orgUnits, "locations", ["name", "code"]),
  def("hazard-assessments", "Hazard Assessment", hazidAssessments, "hazid", ["reference", "jobScope"]),
  def("corrective-actions", "Corrective Action", correctiveActions, "corrective_actions", ["reference", "title"]),
  // B2-5 — compliance/journals/reports. `compliance` di atas TETAP memetakan
  // tabel `documents` (kontrak API publik lama, SA-0012 §5). Entity baru di
  // bawah ini dipakai halaman modul, TANPA mengubah kontrak yang sudah ada.
  def("compliance-obligations", "Kewajiban kepatuhan", complianceObligations, "compliance", [
    "title",
    "notes",
    "sourceKey",
  ]),
  def("reports", "Laporan", reportDefinitions, "reports", ["slug", "name", "description"]),
  def("report-schedules", "Jadwal laporan", reportSchedules, "reports", ["name"]),
  def("report-runs", "Riwayat laporan", reportRuns, "reports", []),
  def("document-books", "Buku dokumen", documentBooks, "documents", ["title", "description"]),
  def("document-types", "Jenis dokumen", documentTypes, "documents", ["key", "name"]),
  def("document-categories", "Kategori dokumen", documentCategories, "documents", ["name", "description"]),
];

const MAP = new Map(ENTITIES.map((e) => [e.key, e]));

export function publicApiEntity(key: string): EntityDef | undefined {
  return MAP.get(key);
}

/** Daftar untuk discovery `/v1` — method/permission TETAP. */
export function entityDiscovery() {
  return ENTITIES.map((e) => ({
    key: e.key,
    label: e.label,
    endpoint: `/v1/${e.key}`,
    readPermission: e.readPermission,
    record: e.recordable ? `/v1/${e.key}/{id}` : null,
    create: e.writePermission ? { method: "POST", permission: e.writePermission } : null,
    update: e.patchPermission ? { method: "PATCH", permission: e.patchPermission } : null,
    delete: e.deletePermission ? { method: "DELETE", permission: e.deletePermission } : null,
  }));
}

function rawColumn(table: AnyTable, name: string): any {
  return table?.[name];
}

function tenantFilter(entity: EntityDef, principal: Principal) {
  const col = rawColumn(entity.table, "tenantId");
  return principal.kind === "apiKey" && col ? eq(col, principal.tenantId) : undefined;
}

function deletedFilter(entity: EntityDef) {
  const col = rawColumn(entity.table, "deletedAt");
  return col ? isNull(col) : undefined;
}

const SENSITIVE = /(password|secret|token|hash|apikey|api_key|credential|signature)/i;

/** Proyeksi aman — TANPA kolom sensitif. */
export function safeRow(row: unknown): Record<string, unknown> {
  if (!row || typeof row !== "object") return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (SENSITIVE.test(key)) continue;
    out[key] = value instanceof Date ? value.toISOString() : value;
  }
  return out;
}

export type EntityQuery = {
  limit: number;
  offset: number;
  q: string;
  sort: string;
  order: "asc" | "desc";
};

export function parseEntityQuery(params: Record<string, string>): EntityQuery {
  const readInt = (name: string, fallback: number, min: number, max: number) => {
    const raw = params[name];
    if (!raw) return fallback;
    const parsed = Number(raw);
    return Number.isSafeInteger(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
  };
  return {
    limit: readInt("limit", 50, 1, 200),
    offset: readInt("offset", 0, 0, 1_000_000),
    q: (params.q ?? params.search ?? "").trim().slice(0, 200),
    sort: params.sort ?? "id",
    order: params.order === "asc" ? "asc" : "desc",
  };
}

export async function listEntityRows(
  entity: EntityDef,
  principal: Principal,
  query: EntityQuery,
): Promise<{ data: Record<string, unknown>[]; total: number; limit: number; offset: number }> {
  const db: AnyDb = getDb();
  const filters: any[] = [tenantFilter(entity, principal), deletedFilter(entity)];
  if (query.q) {
    const parts = entity.searchColumns
      .map((name) => rawColumn(entity.table, name))
      .filter(Boolean)
      .map((col) => ilike(col, `%${query.q}%`));
    if (parts.length > 0) filters.push(or(...parts));
  }
  const active = filters.filter(Boolean);
  const where = active.length ? and(...active) : undefined;
  const [rows, totals] = await Promise.all([
    db.select().from(entity.table).where(where).limit(query.limit).offset(query.offset),
    db.select({ c: count() }).from(entity.table).where(where),
  ]);
  return {
    data: rows.map(safeRow),
    total: Number(totals[0]?.c ?? 0),
    limit: query.limit,
    offset: query.offset,
  };
}

export async function getEntityRow(
  entity: EntityDef,
  principal: Principal,
  id: string,
): Promise<Record<string, unknown> | null> {
  const idCol = rawColumn(entity.table, "id");
  if (!idCol) return null;
  const where = and(eq(idCol, id), tenantFilter(entity, principal), deletedFilter(entity));
  const [row] = await (getDb() as AnyDb).select().from(entity.table).where(where).limit(1);
  return row ? safeRow(row) : null;
}

export async function insertEntityRow(
  entity: EntityDef,
  principal: Principal,
  body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const db: AnyDb = getDb();
  const allowed = new Set(Object.keys(entity.table));
  const values: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!allowed.has(key) || SENSITIVE.test(key)) continue;
    if (value === null || ["string", "number", "boolean"].includes(typeof value) || typeof value === "object") {
      values[key] = value;
    }
  }
  // B2-5 — session SSO admin/HSE harus menulis ke tenant mapping lokalnya
  // (kolom tenantId NOT NULL di semua entity B2-5). API-key tetap memakai
  // tenant milik key — kontrak lama tidak berubah.
  const tenantId = await tenantIdFor(principal);
  if (rawColumn(entity.table, "tenantId") && tenantId) values.tenantId = tenantId;
  // SA-HSE-0026 §5 — `reference` NOT NULL tanpa default: generate server
  // bila klien tidak mengirimnya (form FE hanya title/description/dueOn).
  if (entity.key === "corrective-actions" && !values.reference) {
    values.reference = capaReference(new Date(), randomUUID());
  }
  // SA-HSE-0027 P1-ADM-1 — `incidents.reference` NOT NULL tanpa default.
  // Server yang menghasilkan `INC-<tahun>-<8hex>`; nilai kiriman klien
  // diabaikan (sama seperti jalur G1). Kontrak body tidak berubah.
  if (entity.key === "incidents") {
    values.reference = incidentReference(new Date(), randomUUID());
  }
  // SA-HSE §54a P1 — role hse_app memakai FORCE RLS: INSERT harus berjalan
  // dalam transaksi dengan `app.tenant_id` dari mapping sesi (bukan klien).
  // `set_config(..., true)` transaction-local → tidak bocor ke request lain.
  const insert = async (tx: AnyDb) => {
    const [row] = await tx.insert(entity.table).values(values).returning();
    return safeRow(row);
  };
  return tenantId ? withTenantDb(tenantId, insert, db) : insert(db);
}

/** Nilai body yang boleh ditulis ke tabel (tanpa `id`/sensitif/`omit`). */
function writableValues(entity: EntityDef, body: Record<string, unknown>, omit: readonly string[] = []) {
  const allowed = new Set(Object.keys(entity.table));
  const skip = new Set(omit);
  const values: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (!allowed.has(key) || key === "id" || skip.has(key) || SENSITIVE.test(key)) continue;
    if (value === null || ["string", "number", "boolean"].includes(typeof value) || typeof value === "object") {
      values[key] = value;
    }
  }
  return values;
}

export async function patchEntityRow(
  entity: EntityDef,
  principal: Principal,
  id: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const db: AnyDb = getDb();
  const idCol = rawColumn(entity.table, "id");
  if (!idCol) return null;
  const values = writableValues(entity, body);
  if (Object.keys(values).length === 0) return getEntityRow(entity, principal, id);
  const where = and(eq(idCol, id), tenantFilter(entity, principal), deletedFilter(entity));
  const [row] = await db.update(entity.table).set(values).where(where).returning();
  return row ? safeRow(row) : null;
}

/* ---------------- SA-HSE-0024 — transisi status insiden -------------------- */

export type IncidentTransitionOutcome =
  | { kind: "ok"; row: Record<string, unknown> }
  | { kind: "not_found" }
  | { kind: "invalid"; from: string; allowed: readonly string[] };

// Boundary `any`: schema `@beaconhs/db` terikat drizzle 0.45.2, BE 0.45.4
// (pola sama seperti `principal.ts` — TANPA ubah dep/lockfile).
const tenantUsersTable: any = tenantUsers;
const auditLogTable: any = auditLog;

const hazidSignatureTable: any = hazidAssessmentSignatures;

async function resolveActorTenantUserId(db: AnyDb, principal: Principal, tenantId: string): Promise<string | null> {
  if (principal.kind !== "session") return null; // API key tidak punya user
  const [row] = await db
    .select({ id: tenantUsersTable.id })
    .from(tenantUsersTable)
    .where(
      and(eq(tenantUsersTable.tenantId, tenantId), eq(tenantUsersTable.userId, principal.session.userId)),
    )
    .limit(1);
  return row?.id ?? null;
}

/**
 * PATCH status insiden dengan state machine SA-0024:
 * - `to === from` → no-op: status TIDAK ikut di-SET (tidak menimpa transisi
 *   bersamaan), field lain tetap diterapkan, TANPA audit.
 * - Transisi ilegal → `invalid` (route membalas 409 `invalid_transition`).
 * - Transisi sah → CAS (`status = from`) + side-effect server-managed
 *   (`closedAt`/`closedByTenantUserId`/`inProgress`/`locked` dari server,
 *   nilai klien diabaikan) + tepat 1 baris `audit_log` TANPA PII, dalam
 *   satu transaksi. CAS gagal karena request lain lebih dulu: baca ulang —
 *   status aktual == `to` → `ok` idempotent tanpa audit ganda; beda →
 *   `invalid` dari status aktual.
 */
export async function transitionIncidentRow(
  entity: EntityDef,
  principal: Principal,
  id: string,
  to: IncidentStatus,
  body: Record<string, unknown>,
): Promise<IncidentTransitionOutcome> {
  const db: AnyDb = getDb();
  const idCol = rawColumn(entity.table, "id");
  const statusCol = rawColumn(entity.table, "status");
  if (!idCol || !statusCol) return { kind: "not_found" };
  const where = and(eq(idCol, id), tenantFilter(entity, principal), deletedFilter(entity));

  const [current] = await db.select().from(entity.table).where(where).limit(1);
  if (!current) return { kind: "not_found" };
  const from = String(current.status);

  // no-op: status TIDAK ikut di-SET agar tidak menimpa transisi bersamaan
  if (from === to) {
    const values = writableValues(entity, body, ["status"]);
    if (Object.keys(values).length === 0) return { kind: "ok", row: safeRow(current) };
    const [row] = await db.update(entity.table).set(values).where(where).returning();
    return row ? { kind: "ok", row: safeRow(row) } : { kind: "not_found" };
  }

  const allowed = allowedIncidentTransitions(from);
  if (!allowed.includes(to)) return { kind: "invalid", from, allowed };

  const values = writableValues(entity, body, [
    "status",
    "closedAt",
    "closedByTenantUserId",
    "inProgress",
    "locked",
  ]);

  return await db.transaction(async (tx: AnyDb) => {
    const sideEffects =
      to === "closed"
        ? {
            closedAt: new Date(),
            closedByTenantUserId: await resolveActorTenantUserId(tx, principal, current.tenantId),
            inProgress: false,
            locked: true,
          }
        : { closedAt: null, closedByTenantUserId: null, inProgress: true, locked: false };
    const [row] = await tx
      .update(entity.table)
      .set({ ...values, status: to, ...sideEffects })
      .where(and(where, eq(statusCol, from))) // CAS: hanya bila status masih `from`
      .returning();
    if (!row) {
      const [latest] = await tx.select().from(entity.table).where(where).limit(1);
      if (!latest) return { kind: "not_found" };
      const actual = String(latest.status);
      if (actual === to) return { kind: "ok", row: safeRow(latest) }; // sudah dilakukan request lain
      return { kind: "invalid", from: actual, allowed: allowedIncidentTransitions(actual) };
    }
    await tx.insert(auditLogTable).values({
      tenantId: row.tenantId,
      actorUserId: principal.kind === "session" ? principal.session.userId : null,
      entityType: "incident",
      entityId: id,
      action: "status_change",
      summary: `incident status: ${from} -> ${to}`,
      before: { status: from },
      after: { status: to },
      metadata: { principal: principal.kind, from, to },
    });
    return { kind: "ok", row: safeRow(row) } as IncidentTransitionOutcome;
  });
}

/* ---------------- SA-HSE-0025 — review HIRA + field terkelola server ------- */

export type HazidPatchOutcome =
  | { kind: "ok"; row: Record<string, unknown> }
  | { kind: "not_found" }
  | { kind: "invalid_fields"; fields: string[] }
  | { kind: "locked" }
  | {
      kind: "signatures_incomplete";
      reason: "not_frozen" | "no_crew" | "unsigned";
      crewTotal: number;
      signed: number;
    }
  | { kind: "review_conflict"; current: string }
  | { kind: "conflict" };

/** Rantai `cause` drizzle/pg untuk deteksi error trigger DB (P0001). */
function hazidErrorChain(err: unknown): any[] {
  const chain: any[] = [];
  let current: any = err;
  for (let depth = 0; current && depth < 8; depth += 1) {
    chain.push(current);
    current = current.cause;
  }
  return chain;
}

function isHazidLockedError(err: unknown): boolean {
  return hazidErrorChain(err).some(
    (e) =>
      e?.code === "P0001" &&
      String(e?.message ?? "").toLowerCase().includes("locked"),
  );
}

function isHazidStaleError(err: unknown): boolean {
  return hazidErrorChain(err).some(
    (e) =>
      e?.code === "P0001" &&
      String(e?.message ?? "").toLowerCase().includes("changed"),
  );
}

/**
 * PATCH HIRA dengan kontrak SA-0025 §5:
 * - Field server-managed (`HAZID_MANAGED_FIELDS`) → `invalid_fields` (400).
 * - `reviewNote` tanpa `reviewStatus`, atau `reviewStatus` + field lain →
 *   `invalid_fields` (400). Aksi review HANYA review.
 * - Review: matrix `reviewStatus`; `→ approved` wajib frozen + crew > 0 +
 *   semua signed (409 `signatures_incomplete` + reason). `from === to` →
 *   no-op tanpa audit. Transisi sah → side-effect server + 1 audit `review`.
 *   Review BOLEH saat `locked` (bukan perubahan isi, D5).
 * - Non-review: konten saat `locked` → `locked` (409). `locked` berubah →
 *   `lockedAt`/`lockedByTenantUserId` server + audit `lock`/`unlock`.
 * - Error trigger DB P0001 locked → `locked`; stale → `conflict`.
 */
export async function patchHazardAssessmentRow(
  entity: EntityDef,
  principal: Principal,
  id: string,
  body: Record<string, unknown>,
): Promise<HazidPatchOutcome> {
  try {
    const managed = HAZID_MANAGED_FIELDS.filter((k) => k in body);
    if (managed.length > 0) return { kind: "invalid_fields", fields: [...managed] };
    if ("reviewNote" in body && !("reviewStatus" in body)) {
      return { kind: "invalid_fields", fields: ["reviewNote"] };
    }

    const idCol = rawColumn(entity.table, "id");
    const reviewStatusCol = rawColumn(entity.table, "reviewStatus");
    const lockedCol = rawColumn(entity.table, "locked");
    if (!idCol || !reviewStatusCol) return { kind: "not_found" };
    const where = and(eq(idCol, id), tenantFilter(entity, principal), deletedFilter(entity));
    const db: AnyDb = getDb();

    // --- Jalur review: hanya `reviewStatus` (+ `reviewNote` opsional). ---
    if ("reviewStatus" in body) {
      const extra = Object.keys(body).filter(
        (k) => k !== "reviewStatus" && k !== "reviewNote",
      );
      if (extra.length > 0) return { kind: "invalid_fields", fields: extra };
      const toRaw = body.reviewStatus;
      if (typeof toRaw !== "string" || !isHazidReviewStatus(toRaw)) {
        return { kind: "invalid_fields", fields: ["reviewStatus"] };
      }
      const to = toRaw;
      return await db.transaction(async (tx: AnyDb) => {
        const [parent] = await tx
          .select()
          .from(entity.table)
          .where(where)
          .limit(1)
          .for("update");
        if (!parent) return { kind: "not_found" } as HazidPatchOutcome;
        const from = String(parent.reviewStatus ?? "pending");
        // No-op idempotent: TANPA audit, TANPA side-effect (matrix `=`).
        if (from === to) return { kind: "ok", row: safeRow(parent) };

        if (to === "approved") {
          const sigRows = await tx
            .select({
              signatureAttachmentId: hazidSignatureTable.signatureAttachmentId,
            })
            .from(hazidSignatureTable)
            .where(
              and(
                eq(hazidSignatureTable.tenantId, parent.tenantId),
                eq(hazidSignatureTable.assessmentId, id),
                eq(hazidSignatureTable.revision, parent.signingRevision),
              ),
            );
          const crewTotal = sigRows.length;
          const signed = sigRows.filter((r: any) => r.signatureAttachmentId).length;
          const check = checkApprove({
            frozen: Boolean(parent.signingFrozenAt),
            crewTotal,
            signed,
          });
          if (!check.ok) {
            return {
              kind: "signatures_incomplete",
              reason: check.reason,
              crewTotal: check.crewTotal,
              signed: check.signed,
            } as HazidPatchOutcome;
          }
        }

        const [row] = await tx
          .update(entity.table)
          .set({
            reviewStatus: to,
            reviewedAt: new Date(),
            reviewedByTenantUserId: await resolveActorTenantUserId(
              tx,
              principal,
              parent.tenantId,
            ),
            reviewNote: typeof body.reviewNote === "string" ? body.reviewNote : null,
          })
          .where(and(where, eq(reviewStatusCol, from))) // CAS: hanya bila masih `from`
          .returning();
        if (!row) {
          const [latest] = await tx.select().from(entity.table).where(where).limit(1);
          if (!latest) return { kind: "not_found" } as HazidPatchOutcome;
          const actual = String(latest.reviewStatus);
          if (actual === to) return { kind: "ok", row: safeRow(latest) }; // sudah dilakukan request lain
          return { kind: "review_conflict", current: actual } as HazidPatchOutcome;
        }
        await tx.insert(auditLogTable).values({
          tenantId: row.tenantId,
          actorUserId: principal.kind === "session" ? principal.session.userId : null,
          entityType: "hazid_assessment",
          entityId: id,
          action: "review",
          summary: `HIRA review: ${from} -> ${to}`,
          before: { reviewStatus: from },
          after: { reviewStatus: to },
          metadata: { principal: principal.kind },
        });
        return { kind: "ok", row: safeRow(row) } as HazidPatchOutcome;
      });
    }

    // --- Jalur non-review: hormati `locked`, audit lock/unlock. ---
    const [current] = await db.select().from(entity.table).where(where).limit(1);
    if (!current) return { kind: "not_found" };
    const lockAllowedKeys = new Set(["inProgress", "locked", "updatedAt"]);
    const hasContentBeyondLock = Object.keys(body).some(
      (k) => !lockAllowedKeys.has(k),
    );
    if (current.locked && hasContentBeyondLock) return { kind: "locked" };

    const lockChanges =
      "locked" in body && Boolean(body.locked) !== Boolean(current.locked);
    if (!lockChanges) {
      const row = await patchEntityRow(entity, principal, id, body);
      return row ? { kind: "ok", row } : { kind: "not_found" };
    }

    const toLocked = Boolean(body.locked);
    return await db.transaction(async (tx: AnyDb) => {
      const [parent] = await tx
        .select()
        .from(entity.table)
        .where(where)
        .limit(1)
        .for("update");
      if (!parent) return { kind: "not_found" } as HazidPatchOutcome;
      if (parent.locked && hasContentBeyondLock) {
        return { kind: "locked" } as HazidPatchOutcome;
      }
      const fromLocked = Boolean(parent.locked);
      const lockedAt = toLocked ? new Date() : null;
      const [row] = await tx
        .update(entity.table)
        .set({
          ...writableValues(entity, body, [...HAZID_MANAGED_FIELDS]),
          locked: toLocked,
          lockedAt,
          lockedByTenantUserId: toLocked
            ? await resolveActorTenantUserId(tx, principal, parent.tenantId)
            : null,
          updatedAt: new Date(),
        })
        .where(lockedCol ? and(where, eq(lockedCol, fromLocked)) : where)
        .returning();
      if (!row) {
        const [latest] = await tx.select().from(entity.table).where(where).limit(1);
        if (!latest) return { kind: "not_found" } as HazidPatchOutcome;
        if (Boolean(latest.locked) === toLocked) {
          return { kind: "ok", row: safeRow(latest) }; // request lain sudah mengubah
        }
        return { kind: "conflict" } as HazidPatchOutcome;
      }
      await tx.insert(auditLogTable).values({
        tenantId: row.tenantId,
        actorUserId: principal.kind === "session" ? principal.session.userId : null,
        entityType: "hazid_assessment",
        entityId: id,
        action: toLocked ? "lock" : "unlock",
        summary: toLocked ? "Assessment locked" : "Assessment unlocked",
        before: { locked: fromLocked },
        after: { locked: toLocked },
        metadata: { principal: principal.kind },
      });
      return { kind: "ok", row: safeRow(row) } as HazidPatchOutcome;
    });
  } catch (err) {
    if (isHazidLockedError(err)) return { kind: "locked" };
    if (isHazidStaleError(err)) return { kind: "conflict" };
    throw err;
  }
}

/* ---------------- SA-HSE-0026 — transisi status CAPA ---------------------- */

export type CapaPatchOutcome =
  | { kind: "ok"; row: Record<string, unknown> }
  | { kind: "not_found" }
  | { kind: "invalid_fields"; fields: string[] }
  | { kind: "invalid_transition"; from: string; allowed: readonly string[] }
  | { kind: "verify_forbidden" }
  | { kind: "verifier_required" }
  | { kind: "verifier_is_owner" };

/**
 * PATCH CAPA dengan state machine SA-0026 (matrix 8 edge incl. D1):
 * - Field server-managed → `invalid_fields` (400).
 * - Tanpa `status` → jalur generik lama (`patchEntityRow`).
 * - `from === to` → no-op: status TIDAK di-SET, field lain diterapkan,
 *   TANPA audit (200 idempotent).
 * - Ilegal → `invalid_transition` (route 409 + allowed). Transisi sah →
 *   CAS (`status = from`) + side-effect server + tepat 1 `audit_log`
 *   TANPA PII dalam satu transaksi. CAS gagal karena request lain lebih
 *   dulu: baca ulang — aktual == `to` → `ok` tanpa audit ganda; beda →
 *   `invalid_transition` dari status aktual.
 * - `pending_verification → closed`: wajib `ca.verify`; bila
 *   `verificationRequired=true` verifier wajib sesi + verifier ≠ owner
 *   (`checkCapaClose`, D2) → set `verifiedBy/verifiedAt/closedAt` server.
 * - `closed → open` (buka lagi): reset verifikasi + `verificationNotes`.
 */
export async function patchCorrectiveActionRow(
  entity: EntityDef,
  principal: Principal,
  id: string,
  body: Record<string, unknown>,
): Promise<CapaPatchOutcome> {
  const managed = CAPA_MANAGED_FIELDS.filter((k) => k in body);
  if (managed.length > 0) return { kind: "invalid_fields", fields: [...managed] };

  const db: AnyDb = getDb();
  const idCol = rawColumn(entity.table, "id");
  const statusCol = rawColumn(entity.table, "status");
  if (!idCol || !statusCol) return { kind: "not_found" };
  const where = and(eq(idCol, id), tenantFilter(entity, principal), deletedFilter(entity));
  const incoming = body.status;
  if (incoming === undefined) {
    // Tanpa status: jalur generik lama tetap.
    const row = await patchEntityRow(entity, principal, id, body);
    return row ? { kind: "ok", row } : { kind: "not_found" };
  }
  if (typeof incoming !== "string" || !isCapaStatus(incoming)) {
    return { kind: "invalid_fields", fields: ["status"] };
  }
  const to = incoming;
  const [current] = await db.select().from(entity.table).where(where).limit(1);
  if (!current) return { kind: "not_found" };
  const from = String(current.status);

  if (from === to) {
    // no-op: status TIDAK di-SET, tanpa audit
    const values = writableValues(entity, body, ["status", ...CAPA_MANAGED_FIELDS]);
    if (Object.keys(values).length === 0) return { kind: "ok", row: safeRow(current) };
    const [row] = await db.update(entity.table).set(values).where(where).returning();
    return row ? { kind: "ok", row: safeRow(row) } : { kind: "not_found" };
  }

  const allowed = allowedCapaTransitions(from);
  if (!allowed.includes(to)) return { kind: "invalid_transition", from, allowed };

  let sideEffects: Record<string, unknown> = {};
  if (to === "closed") {
    const actorTenantUserId =
      principal.kind === "session"
        ? await resolveActorTenantUserId(db, principal, current.tenantId)
        : null;
    const check = checkCapaClose({
      hasVerifyPermission: hasPermission(principal, "ca.verify"),
      verificationRequired: Boolean(current.verificationRequired),
      actorIsSession: principal.kind === "session",
      actorTenantUserId,
      ownerTenantUserId: current.ownerTenantUserId ? String(current.ownerTenantUserId) : null,
    });
    if (!check.ok) {
      if (check.reason === "verify_forbidden") return { kind: "verify_forbidden" };
      if (check.reason === "verifier_required") return { kind: "verifier_required" };
      return { kind: "verifier_is_owner" };
    }
    sideEffects = {
      verifiedByTenantUserId: actorTenantUserId,
      verifiedAt: new Date(),
      closedAt: new Date(),
    };
  } else if (to === "open") {
    // buka lagi: reset verifikasi
    sideEffects = {
      verifiedByTenantUserId: null,
      verifiedAt: null,
      closedAt: null,
      verificationNotes: null,
    };
  }

  const values = writableValues(entity, body, ["status", ...CAPA_MANAGED_FIELDS]);
  return await db.transaction(async (tx: AnyDb) => {
    const [row] = await tx
      .update(entity.table)
      .set({ ...values, status: to, ...sideEffects })
      .where(and(where, eq(statusCol, from))) // CAS
      .returning();
    if (!row) {
      const [latest] = await tx.select().from(entity.table).where(where).limit(1);
      if (!latest) return { kind: "not_found" } as CapaPatchOutcome;
      const actual = String(latest.status);
      if (actual === to) return { kind: "ok", row: safeRow(latest) } as CapaPatchOutcome;
      return {
        kind: "invalid_transition",
        from: actual,
        allowed: allowedCapaTransitions(actual),
      } as CapaPatchOutcome;
    }
    await tx.insert(auditLogTable).values({
      tenantId: row.tenantId,
      actorUserId: principal.kind === "session" ? principal.session.userId : null,
      entityType: "corrective_action",
      entityId: id,
      action: "status_change",
      summary: `corrective action status: ${from} -> ${to}`,
      before: { status: from },
      after: { status: to },
      metadata: { principal: principal.kind, from, to },
    });
    return { kind: "ok", row: safeRow(row) } as CapaPatchOutcome;
  });
}

/** Soft-delete bila kolom `deletedAt` ada. */
export async function deleteEntityRow(
  entity: EntityDef,
  principal: Principal,
  id: string,
): Promise<{ id: string; deleted: true } | null> {
  const db: AnyDb = getDb();
  const idCol = rawColumn(entity.table, "id");
  if (!idCol) return null;
  const where = and(eq(idCol, id), tenantFilter(entity, principal), deletedFilter(entity));
  const deletedCol = rawColumn(entity.table, "deletedAt");
  const [row] = deletedCol
    ? await db.update(entity.table).set({ deletedAt: new Date() }).where(where).returning({ id: idCol })
    : await db.delete(entity.table).where(where).returning({ id: idCol });
  return row ? { id: String(row.id), deleted: true } : null;
}
