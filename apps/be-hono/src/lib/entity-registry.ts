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
import { getDb } from "./db";
import {
  allowedIncidentTransitions,
  type IncidentStatus,
} from "./incident-workflow";
import { tenantIdFor, type Principal } from "./principal";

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
  const [row] = await db.insert(entity.table).values(values).returning();
  return safeRow(row);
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

async function resolveClosedBy(db: AnyDb, principal: Principal, tenantId: string): Promise<string | null> {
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
            closedByTenantUserId: await resolveClosedBy(tx, principal, current.tenantId),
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
