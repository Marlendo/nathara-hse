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
import { randomBytes, randomUUID } from "node:crypto";
import { and, count, desc, eq, ilike, isNull, or } from "drizzle-orm";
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
  inspectionTypes,
  journalEntries,
  orgUnits,
  ppeItems,
  reportDefinitions,
  reportRuns,
  reportSchedules,
  tenantUsers,
  trainingRecords,
} from "@beaconhs/db/schema";
import { getDb, withTenantDb } from "./db";
// SA-HSE §55a A1 — penolakan 403 jelas untuk write bila tenant tidak resolve.
// `ApiWriteError` sudah dikenal `fail()` di route entity (bukan 500 samar).
import { ApiWriteError } from "./idempotency";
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
  hazidDisplayState,
  hazidStatusFilter,
  withHazidState,
} from "./hazid-state";
import {
  CAPA_MANAGED_FIELDS,
  allowedCapaTransitions,
  capaReference,
  checkCapaClose,
  isCapaStatus,
  type CapaStatus,
} from "./capa-workflow";
import {
  INSPECTION_MANAGED_FIELDS,
  allowedInspectionTransitions,
  checkInspectionClose,
  inspectionReference,
  isInspectionStatus,
  type InspectionStatus,
} from "./inspection-workflow";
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
  equipment: "equipment.delete",
};

export const ENTITIES: readonly EntityDef[] = [
  def("incidents", "Insiden", incidents, "incidents", ["reference", "title", "description"]),
  def("inspections", "Inspeksi", inspectionRecords, "inspections", ["reference"]),
  def("equipment", "Peralatan", equipmentItems, "equipment", ["assetTag", "name", "serialNumber"]),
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

/* ---------------- SA-HSE §55a A1 — scope RLS satu transaksi ---------------- */

type ScopeMode = "read" | "write";

/**
 * Satu-satunya jalur query data bisnis di registry ini.
 *
 * - `tenantId` SELALU berasal dari prinsipal sesi/mapping (bukan body/query
 *   klien). `tenantIdFor` memakai `getAdminDb()` + predikat user sesi.
 * - `null` → fail-closed, TANPA query sama sekali:
 *     · READ  → `null` (panggil balik tidak dijalankan) → list kosong / detail null.
 *     · WRITE → `ApiWriteError(403)` jelas. DILARANG jatuh ke `insert(db)` /
 *       `update(db)` polos yang tanpa GUC (FORCE RLS ⇒ 0 baris / 500).
 * - tenant ada → `withTenantDb` men-set `app.tenant_id` via `set_config(..,true)`
 *   di transaksi yang SAMA dengan seluruh query di `fn` (termasuk CAS update
 *   + `audit_log` insert) → GUC tidak bocor ke request lain.
 */
function scopedDb<T>(
  principal: Principal,
  fn: (tx: AnyDb) => Promise<T>,
  mode: "write",
): Promise<T>;
function scopedDb<T>(
  principal: Principal,
  fn: (tx: AnyDb) => Promise<T>,
  mode?: "read",
): Promise<T | null>;
async function scopedDb<T>(
  principal: Principal,
  fn: (tx: AnyDb) => Promise<T>,
  mode: ScopeMode = "read",
): Promise<T | null> {
  const tenantId = await tenantIdFor(principal);
  if (!tenantId) {
    if (mode === "write") {
      throw new ApiWriteError(
        403,
        "forbidden",
        "Kontext tenant sesi tidak ditemukan; operasi ditolak.",
      );
    }
    return null;
  }
  return withTenantDb(tenantId, fn, getDb());
}

export type EntityQuery = {
  limit: number;
  offset: number;
  q: string;
  sort: string;
  order: "asc" | "desc";
  // Filter status aditif (opsional). Tanpa param → perilama lama tidak berubah.
  status?: string;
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
    status: (params.status ?? "").trim().slice(0, 100) || undefined,
  };
}

export async function listEntityRows(
  entity: EntityDef,
  principal: Principal,
  query: EntityQuery,
): Promise<{ data: Record<string, unknown>[]; total: number; limit: number; offset: number }> {
  const empty = {
    data: [] as Record<string, unknown>[],
    total: 0,
    limit: query.limit,
    offset: query.offset,
  };
  const scoped = await scopedDb(principal, async (tx: AnyDb) => {
    const filters: any[] = [tenantFilter(entity, principal), deletedFilter(entity)];
    if (query.q) {
      const parts = entity.searchColumns
        .map((name) => rawColumn(entity.table, name))
        .filter(Boolean)
        .map((col) => ilike(col, `%${query.q}%`));
      if (parts.length > 0) filters.push(or(...parts));
    }
    // Filter status aditif: tetap di dalam `scopedDb` yang sama (GUC tenant
    // aktif) + `tenantFilter`/`deletedFilter` → tidak membuka jalur lintas
    // tenant. Kolom `state` dipakai entitas yang menyimpan status di sana
    // (mis. reports); tanpa kolom keduanya filter diabaikan (backward compat).
    // SA-0033 P1: HIRA TIDAK punya kolom `status`/`state` — filter lama
    // diam-diam diabaikan. Sekarang memakai helper state tunggal yang
    // menerjemahkan draft/pending/approved/rejected (dan active) ke kolom
    // asli `review_status`/`in_progress`/`signing_frozen_at`/`locked`.
    if (query.status) {
      if (entity.key === "hazard-assessments") {
        const stateFilter = hazidStatusFilter(query.status, {
          reviewStatus: rawColumn(entity.table, "reviewStatus"),
          inProgress: rawColumn(entity.table, "inProgress"),
          signingFrozenAt: rawColumn(entity.table, "signingFrozenAt"),
          locked: rawColumn(entity.table, "locked"),
          deletedAt: rawColumn(entity.table, "deletedAt"),
        });
        if (stateFilter) filters.push(stateFilter);
      } else {
        const statusCol = rawColumn(entity.table, "status") ?? rawColumn(entity.table, "state");
        if (statusCol) filters.push(eq(statusCol, query.status));
      }
    }
    const active = filters.filter(Boolean);
    const where = active.length ? and(...active) : undefined;
    // Kedua query di `tx` yang SAMA (GUC aktif) — bukan dua koneksi berbeda.
    // SA-HSE-0035 P2a / 0036 B1 — urutan CAPA `createdAt desc, id desc`,
    // Inspeksi `occurredAt desc, createdAt desc, id desc` selaras G1
    // (pagination deterministik antarhalaman); entitas lain tak berubah.
    const order =
      entity.key === "corrective-actions"
        ? [desc(rawColumn(entity.table, "createdAt")), desc(rawColumn(entity.table, "id"))]
        : entity.key === "inspections"
          ? [
              desc(rawColumn(entity.table, "occurredAt")),
              desc(rawColumn(entity.table, "createdAt")),
              desc(rawColumn(entity.table, "id")),
            ]
          : entity.key === "documents" || entity.key === "equipment"
            ? [desc(rawColumn(entity.table, "createdAt")), desc(rawColumn(entity.table, "id"))]
            : [];
    const [rows, totals] = await Promise.all([
      tx.select().from(entity.table).where(where).orderBy(...order).limit(query.limit).offset(query.offset),
      tx.select({ c: count() }).from(entity.table).where(where),
    ]);
    return {
      // SA-0033 P3: `withHazidState` menyertakan `active: boolean` (definisi
      // tunggal helper) pada tiap item list admin HIRA.
      data: entity.key === "hazard-assessments"
        ? rows.map((row: unknown) => withHazidState(safeRow(row)))
        : rows.map(safeRow),
      total: Number(totals[0]?.c ?? 0),
      limit: query.limit,
      offset: query.offset,
    };
  });
  return scoped ?? empty; // tenant null → 200 list kosong (fail-closed READ)
}

export async function getEntityRow(
  entity: EntityDef,
  principal: Principal,
  id: string,
): Promise<Record<string, unknown> | null> {
  const idCol = rawColumn(entity.table, "id");
  if (!idCol) return null;
  return scopedDb(principal, async (tx: AnyDb) => {
    const where = and(eq(idCol, id), tenantFilter(entity, principal), deletedFilter(entity));
    const [row] = await tx.select().from(entity.table).where(where).limit(1);
    if (!row) return null;
    // SA-0033 P1: detail admin memakai state yang SAMA dengan list/G1.
    return entity.key === "hazard-assessments" ? withHazidState(safeRow(row)) : safeRow(row);
  });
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
  // SA-HSE §55a A1 — DILARANG `insert(db)` polos: tanpa GUC FORCE RLS membuat
  // INSERT gagal/0 baris. Fail-closed dengan 403 jelas bila tenant tak ada.
  if (!tenantId) {
    throw new ApiWriteError(403, "forbidden", "Kontext tenant sesi tidak ditemukan; operasi ditolak.");
  }
  if (rawColumn(entity.table, "tenantId")) values.tenantId = tenantId;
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
  // SA-HSE-0034 §5 — `inspections.reference` selalu dibuat server
  // (`INS-<tahun>-<8hex>`); nilai kiriman klien diabaikan. Validasi
  // typeId/occurredAt/status/field managed ada di route POST (400, bukan 500).
  if (entity.key === "inspections") {
    values.reference = inspectionReference(new Date(), randomUUID());
  }
  // SA-HSE-0036 D (P-EQ-0) — `equipment_items.qr_token` NOT NULL tanpa
  // default; form FE tidak mengirimnya → generate server (16 char base64url
  // pola token bulk-QR `equipment-labels.ts`), TANPA nilai di bundle/log.
  if (entity.key === "equipment" && typeof values.qrToken !== "string") {
    values.qrToken = randomBytes(12).toString("base64url");
  }
  // SA-HSE §54a P1 — role hse_app memakai FORCE RLS: INSERT harus berjalan
  // dalam transaksi dengan `app.tenant_id` dari mapping sesi (bukan klien).
  // `set_config(..., true)` transaction-local → tidak bocor ke request lain.
  const insert = async (tx: AnyDb) => {
    // SA-HSE-0034 §5.6 — FK composite (tenant_id, type_id): validasi ada
    // di tenant yang sama sebelum insert agar typeId tak dikenal → 400
    // `{issues:["typeId"]}`, bukan 500 FK 23503.
    if (entity.key === "inspections" && typeof values.typeId === "string") {
      const typeTable: AnyTable = inspectionTypes;
      const [found] = await tx
        .select({ id: typeTable.id })
        .from(typeTable)
        .where(
          and(
            eq(typeTable.tenantId, tenantId),
            eq(typeTable.id, values.typeId),
            isNull(typeTable.deletedAt),
          ),
        )
        .limit(1);
      if (!found) {
        throw new ApiWriteError(400, "invalid_request", "Body inspeksi tidak valid.", {
          issues: ["typeId"],
        });
      }
    }
    // SA-HSE-0035 P2a — owner CAPA wajib anggota aktif tenant sesi,
    // jika tidak → 400 `{issues:["ownerTenantUserId"]}` (bukan 500 FK).
    if (
      entity.key === "corrective-actions" &&
      typeof values.ownerTenantUserId === "string" &&
      values.ownerTenantUserId !== "" &&
      !(await tenantUserActiveInTx(tx, tenantId, values.ownerTenantUserId))
    ) {
      throw new ApiWriteError(400, "invalid_request", "Body CAPA tidak valid.", {
        issues: ["ownerTenantUserId"],
      });
    }
    // SA-HSE-0036 B1 — pemeriksa inspeksi opsional, bila terisi wajib
    // anggota aktif tenant sesi → 400 `{issues:["inspectorTenantUserId"]}`.
    if (
      entity.key === "inspections" &&
      typeof values.inspectorTenantUserId === "string" &&
      values.inspectorTenantUserId !== "" &&
      !(await tenantUserActiveInTx(tx, tenantId, values.inspectorTenantUserId))
    ) {
      throw new ApiWriteError(400, "invalid_request", "Body inspeksi tidak valid.", {
        issues: ["inspectorTenantUserId"],
      });
    }
    // SA-HSE-0036 C — pemilik dokumen opsional, bila terisi wajib anggota
    // aktif tenant sesi → 400 `{issues:["ownerTenantUserId"]}`.
    if (
      entity.key === "documents" &&
      typeof values.ownerTenantUserId === "string" &&
      values.ownerTenantUserId !== "" &&
      !(await tenantUserActiveInTx(tx, tenantId, values.ownerTenantUserId))
    ) {
      throw new ApiWriteError(400, "invalid_request", "Body dokumen tidak valid.", {
        issues: ["ownerTenantUserId"],
      });
    }
    // SA-HSE-0037 §3.2/§3.3 — pemegang berbasis tenant_users aktif; field
    // people lama non-null ditolak 400 managed, null/absen dibuang (DORMANT).
    if (entity.key === "equipment") {
      await validateEquipmentHolderOnTx(tx, tenantId, values);
    }
    const [row] = await tx.insert(entity.table).values(values).returning();
    return safeRow(row);
  };
  if (entity.key === "inspections") {
    try {
      return await withTenantDb(tenantId, insert, db);
    } catch (err) {
      // SA-HSE-0034 §6 — hanya jalur inspections; `fail()` global tidak diubah.
      const mapped = inspectionErrorOutcome(err);
      if (mapped) throw inspectionOutcomeToApiError(mapped);
      throw err;
    }
  }
  return withTenantDb(tenantId, insert, db);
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

/**
 * Inti PATCH generic yang dijalankan DI DALAM transaksi `scopedDb` (tx sudah
 * membawa GUC). Dipakai ulang oleh jalur review HIRA / CAPA tanpa status agar
 * TIDAK membuka koneksi/transaksi kedua.
 */
async function patchEntityRowOnTx(
  tx: AnyDb,
  entity: EntityDef,
  principal: Principal,
  id: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  const idCol = rawColumn(entity.table, "id");
  if (!idCol) return null;
  const values = writableValues(entity, body);
  // SA-HSE-0037 §3.2/§3.3 — validasi pemegang peralatan pada PATCH
  // (null = kosongkan; field people lama non-null ditolak, null dibuang).
  if (entity.key === "equipment") {
    const tenantId = await tenantIdFor(principal);
    await validateEquipmentHolderOnTx(tx, tenantId, values);
  }
  // SA-HSE-0036 C — validasi pemilik dokumen pada PATCH (null = kosongkan, boleh).
  if (
    entity.key === "documents" &&
    typeof values.ownerTenantUserId === "string" &&
    values.ownerTenantUserId !== ""
  ) {
    const tenantId = await tenantIdFor(principal);
    if (!tenantId || !(await tenantUserActiveInTx(tx, tenantId, values.ownerTenantUserId))) {
      throw new ApiWriteError(400, "invalid_request", "Body dokumen tidak valid.", {
        issues: ["ownerTenantUserId"],
      });
    }
  }
  const where = and(eq(idCol, id), tenantFilter(entity, principal), deletedFilter(entity));
  if (Object.keys(values).length === 0) {
    // SA-HSE §55a A1 — baca lama dipindah ke callback yang SAMA (bukan
    // `getEntityRow` yang membuka `getDb()` tanpa GUC).
    const [current] = await tx.select().from(entity.table).where(where).limit(1);
    return current ? safeRow(current) : null;
  }
  const [row] = await tx.update(entity.table).set(values).where(where).returning();
  return row ? safeRow(row) : null;
}

export async function patchEntityRow(
  entity: EntityDef,
  principal: Principal,
  id: string,
  body: Record<string, unknown>,
): Promise<Record<string, unknown> | null> {
  return scopedDb(principal, (tx: AnyDb) => patchEntityRowOnTx(tx, entity, principal, id, body), "write");
}

/* ---------------- SA-HSE-0024 — transisi status insiden -------------------- */

export type IncidentTransitionOutcome =
  | { kind: "ok"; row: Record<string, unknown> }
  | { kind: "not_found" }
  | { kind: "invalid"; from: string; allowed: readonly string[] };

// Boundary `any`: schema `@beaconhs/db` terikat drizzle 0.45.2, BE 0.45.4
// (pola sama seperti `principal.ts` — TANPA ubah dep/lockfile).
const tenantUsersTable: any = tenantUsers;

/**
 * SA-HSE-0037 §3.2/§3.3 — kontrak tulis pemegang peralatan (insert + PATCH).
 * Field `people` lama non-null ditolak 400 managed (split-brain senyap);
 * null/absen dibuang dari nilai tulis agar kolom dormant tak tersentuh.
 * `currentHolderTenantUserId` bila diisi wajib anggota aktif tenant sesi.
 */
async function validateEquipmentHolderOnTx(
  tx: AnyDb,
  tenantId: string | null,
  values: Record<string, unknown>,
): Promise<void> {
  for (const legacyKey of ["currentHolderPersonId", "lastSeenHolderPersonId"]) {
    if (typeof values[legacyKey] === "string" && values[legacyKey] !== "") {
      throw new ApiWriteError(400, "invalid_request", "Body peralatan tidak valid.", {
        issues: [legacyKey],
      });
    }
  }
  if (
    typeof values.currentHolderTenantUserId === "string" &&
    values.currentHolderTenantUserId !== "" &&
    (!tenantId || !(await tenantUserActiveInTx(tx, tenantId, values.currentHolderTenantUserId)))
  ) {
    throw new ApiWriteError(400, "invalid_request", "Body peralatan tidak valid.", {
      issues: ["currentHolderTenantUserId"],
    });
  }
  delete values.currentHolderPersonId;
  delete values.lastSeenHolderPersonId;
}

/**
 * SA-HSE-0035 P2a / 0036 B1+C / 0037 — pastikan id penugasan
 * (`tenant_users.id`) adalah anggota AKTIF tenant sesi (400 issues, bukan
 * 500 FK / lintas tenant). Dipakai oleh owner CAPA, pemeriksa Inspeksi,
 * pemilik Dokumen, dan pemegang Peralatan.
 */
async function tenantUserActiveInTx(
  tx: AnyDb,
  tenantId: string,
  tenantUserId: string,
): Promise<boolean> {
  const [found] = await tx
    .select({ id: tenantUsersTable.id })
    .from(tenantUsersTable)
    .where(
      and(
        eq(tenantUsersTable.tenantId, tenantId),
        eq(tenantUsersTable.id, tenantUserId),
        eq(tenantUsersTable.status, "active"),
        isNull(tenantUsersTable.removedAt),
      ),
    )
    .limit(1);
  return Boolean(found);
}
const auditLogTable: any = auditLog;

const hazidSignatureTable: any = hazidAssessmentSignatures;

/**
 * `db` WAJIB = `tx` dari `scopedDb` yang sudah menyetel GUC `app.tenant_id`
 * (SA-HSE §55a A1). Predikat eksplisit tenant+user sesi tetap dipertahankan
 * sebagai pertahanan berlapis; API-key tidak punya user → null.
 */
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
  const idCol = rawColumn(entity.table, "id");
  const statusCol = rawColumn(entity.table, "status");
  if (!idCol || !statusCol) return { kind: "not_found" };
  // SA-HSE §55a A1 — seluruh query (baca awal, CAS, audit) di SATU transaksi
  // `scopedDb` yang sama dengan GUC `app.tenant_id` aktif. TIDAK pakai
  // `db.transaction` bertingkat yang bisa membuka koneksi lain tanpa GUC.
  return scopedDb(principal, async (tx: AnyDb): Promise<IncidentTransitionOutcome> => {
    const where = and(eq(idCol, id), tenantFilter(entity, principal), deletedFilter(entity));

    const [current] = await tx.select().from(entity.table).where(where).limit(1);
    if (!current) return { kind: "not_found" };
    const from = String(current.status);

    // no-op: status TIDAK ikut di-SET agar tidak menimpa transisi bersamaan
    if (from === to) {
      const values = writableValues(entity, body, ["status"]);
      if (Object.keys(values).length === 0) return { kind: "ok", row: safeRow(current) };
      const [row] = await tx.update(entity.table).set(values).where(where).returning();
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
    return { kind: "ok", row: safeRow(row) };
  }, "write");
}

/* ---------------- SA-HSE-0025 — review HIRA + field terkelola server ------- */

export type HazidPatchOutcome =
  | { kind: "ok"; row: Record<string, unknown> }
  | { kind: "not_found" }
  | { kind: "invalid_fields"; fields: string[] }
  | { kind: "locked" }
  // SA-0033 P1: draft belum boleh ditinjau (harus disubmit dulu di P2).
  | { kind: "invalid_state"; state: "draft" }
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
 *   Review BOLEH saat `locked` (bukan perubahan isi, D5), TETAPI draft
 *   (SA-0033 P1) ditolak 409 `invalid_state` sampai disubmit/freeze.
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

    // SA-HSE §55a A1 — satu `scopedDb` untuk seluruh jalur: baca, CAS,
    // signature check, dan audit memakai `tx` yang SAMA dengan GUC aktif.
    return await scopedDb(principal, async (tx: AnyDb): Promise<HazidPatchOutcome> => {
      const where = and(eq(idCol, id), tenantFilter(entity, principal), deletedFilter(entity));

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
        const [parent] = await tx
          .select()
          .from(entity.table)
          .where(where)
          .limit(1)
          .for("update");
        if (!parent) return { kind: "not_found" };
        const from = String(parent.reviewStatus ?? "pending");
        // No-op idempotent: TANPA audit, TANPA side-effect (matrix `=`).
        if (from === to) return { kind: "ok", row: safeRow(parent) };
        // SA-0033 P1: Draft = pending + in_progress + belum dibekukan + tidak
        // terkunci. Draft TIDAK bisa ditinjau (approve/reject) sampai
        // disubmit/freeze oleh transisi server yang sah.
        if (hazidDisplayState(parent) === "draft") {
          return { kind: "invalid_state", state: "draft" };
        }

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
            };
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
          if (!latest) return { kind: "not_found" };
          const actual = String(latest.reviewStatus);
          if (actual === to) return { kind: "ok", row: safeRow(latest) }; // sudah dilakukan request lain
          return { kind: "review_conflict", current: actual };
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
        return { kind: "ok", row: safeRow(row) };
      }

      // --- Jalur non-review: hormati `locked`, audit lock/unlock. ---
      const [current] = await tx.select().from(entity.table).where(where).limit(1);
      if (!current) return { kind: "not_found" };
      // SA-0033 P1: `inProgress` sudah server-managed (HAZID_MANAGED_FIELDS),
      // jangan lagi masuk daftar kunci yang diizinkan saat locked.
      const lockAllowedKeys = new Set(["locked", "updatedAt"]);
      const hasContentBeyondLock = Object.keys(body).some(
        (k) => !lockAllowedKeys.has(k),
      );
      if (current.locked && hasContentBeyondLock) return { kind: "locked" };

      const lockChanges =
        "locked" in body && Boolean(body.locked) !== Boolean(current.locked);
      if (!lockChanges) {
        // Tetap di `tx` yang sama — TANPA `patchEntityRow()` yang membuka
        // transaksi/koneksi kedua tanpa GUC (SA-HSE §55a A1).
        const row = await patchEntityRowOnTx(tx, entity, principal, id, body);
        return row ? { kind: "ok", row } : { kind: "not_found" };
      }

      const toLocked = Boolean(body.locked);
      const [parent] = await tx
        .select()
        .from(entity.table)
        .where(where)
        .limit(1)
        .for("update");
      if (!parent) return { kind: "not_found" };
      if (parent.locked && hasContentBeyondLock) {
        return { kind: "locked" };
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
        if (!latest) return { kind: "not_found" };
        if (Boolean(latest.locked) === toLocked) {
          return { kind: "ok", row: safeRow(latest) }; // request lain sudah mengubah
        }
        return { kind: "conflict" };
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
      return { kind: "ok", row: safeRow(row) };
    }, "write");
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

  const idCol = rawColumn(entity.table, "id");
  const statusCol = rawColumn(entity.table, "status");
  if (!idCol || !statusCol) return { kind: "not_found" };
  const incoming = body.status;
  if (incoming !== undefined && (typeof incoming !== "string" || !isCapaStatus(incoming))) {
    return { kind: "invalid_fields", fields: ["status"] };
  }

  // SA-HSE §55a A1 — baca awal, resolve verifier, CAS, dan audit semua di
  // `tx` yang SAMA dari `scopedDb` (GUC aktif). Tidak ada `db.transaction`
  // bersarang dan tidak ada `patchEntityRow()` yang membuka koneksi lain.
  const tenantId = await tenantIdFor(principal);
  return scopedDb(principal, async (tx: AnyDb): Promise<CapaPatchOutcome> => {
    // SA-HSE-0035 P2a — validasi owner pada PATCH (null = kosongkan, boleh).
    if (
      typeof body.ownerTenantUserId === "string" &&
      body.ownerTenantUserId !== "" &&
      (!tenantId || !(await tenantUserActiveInTx(tx, tenantId, body.ownerTenantUserId)))
    ) {
      return { kind: "invalid_fields", fields: ["ownerTenantUserId"] };
    }
    const where = and(eq(idCol, id), tenantFilter(entity, principal), deletedFilter(entity));
    if (incoming === undefined) {
      // Tanpa status: jalur generik lama tetap, di tx yang sama.
      const row = await patchEntityRowOnTx(tx, entity, principal, id, body);
      return row ? { kind: "ok", row } : { kind: "not_found" };
    }

    const to: CapaStatus = incoming;
    const [current] = await tx.select().from(entity.table).where(where).limit(1);
    if (!current) return { kind: "not_found" };
    const from = String(current.status);

    if (from === to) {
      // no-op: status TIDAK di-SET, tanpa audit
      const values = writableValues(entity, body, ["status", ...CAPA_MANAGED_FIELDS]);
      if (Object.keys(values).length === 0) return { kind: "ok", row: safeRow(current) };
      const [row] = await tx.update(entity.table).set(values).where(where).returning();
      return row ? { kind: "ok", row: safeRow(row) } : { kind: "not_found" };
    }

    const allowed = allowedCapaTransitions(from);
    if (!allowed.includes(to)) return { kind: "invalid_transition", from, allowed };

    let sideEffects: Record<string, unknown> = {};
    if (to === "closed") {
      const actorTenantUserId =
        principal.kind === "session"
          ? await resolveActorTenantUserId(tx, principal, current.tenantId)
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
    const [row] = await tx
      .update(entity.table)
      .set({ ...values, status: to, ...sideEffects })
      .where(and(where, eq(statusCol, from))) // CAS
      .returning();
    if (!row) {
      const [latest] = await tx.select().from(entity.table).where(where).limit(1);
      if (!latest) return { kind: "not_found" };
      const actual = String(latest.status);
      if (actual === to) return { kind: "ok", row: safeRow(latest) };
      return {
        kind: "invalid_transition",
        from: actual,
        allowed: allowedCapaTransitions(actual),
      };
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
    return { kind: "ok", row: safeRow(row) };
  }, "write");
}

/* ---------------- SA-HSE-0034 — alur Inspeksi (Step 4) -------------------- */

export type InspectionPatchOutcome =
  | { kind: "ok"; row: Record<string, unknown> }
  | { kind: "not_found" }
  | { kind: "invalid_fields"; fields: string[] }
  | { kind: "invalid_transition"; from: string; allowed: readonly string[] }
  | { kind: "locked_required" }
  | { kind: "locked"; reason: "locked_content" | "closed" }
  | { kind: "conflict"; fields?: string[] };

type InspectionDbErrorOutcome =
  | { kind: "locked_required" }
  | { kind: "conflict"; fields?: string[] }
  | { kind: "invalid_fields"; fields: string[] };

/**
 * SA-HSE-0034 §6 — pemetaan sinyal DB khusus inspections lewat rantai `cause`
 * (pola `hazidErrorChain`). Tidak cocok → `null` (lempar ulang → 500 existing).
 */
function inspectionErrorOutcome(err: unknown): InspectionDbErrorOutcome | null {
  for (const e of hazidErrorChain(err)) {
    const constraint = e?.constraint ? String(e.constraint) : undefined;
    if (e?.code === "23514" && constraint === "inspection_records_closed_locked_ck") {
      return { kind: "locked_required" };
    }
    if (e?.code === "23505" && constraint === "inspection_records_tenant_reference_ux") {
      return { kind: "conflict", fields: ["reference"] };
    }
    if (e?.code === "23503") {
      return { kind: "invalid_fields", fields: [constraint ?? "typeId"] };
    }
  }
  return null;
}

/** Terjemahkan outcome error inspections ke `ApiWriteError` (dipakai jalur POST). */
function inspectionOutcomeToApiError(outcome: InspectionDbErrorOutcome): ApiWriteError {
  switch (outcome.kind) {
    case "locked_required":
      return new ApiWriteError(409, "locked_required", "Inspeksi harus terkunci dulu sebelum ditutup.", {
        reason: "not_locked",
        locked: false,
      });
    case "conflict":
      return new ApiWriteError(409, "conflict", "Data berubah bersamaan; muat ulang dan coba lagi.",
        outcome.fields ? { fields: outcome.fields } : undefined);
    case "invalid_fields":
      return new ApiWriteError(400, "invalid_request", "Field inspeksi tidak valid.", {
        fields: outcome.fields,
      });
  }
}

/**
 * PATCH inspeksi dengan state machine SA-HSE-0034 (D1 = Ya, D2–D5 sesuai PM):
 * - Field server-managed → `invalid_fields` (400).
 * - `status` (berubah) + key `locked` dalam satu PATCH → `invalid_fields` (400).
 * - Konten saat `locked=true` → `locked` `locked_content` (409), kecuali
 *   unlock murni `{locked:false}`; transisi status murni tetap boleh.
 * - Unlock saat `closed` → `locked` `closed` (409, pre-check sebelum DB).
 * - Matrix §2: 4 edge sah → CAS + side-effect server + tepat 1 audit
 *   `status_change` tanpa PII; 8 pasangan ilegal → `invalid_transition` (409).
 * - `submitted → closed` wajib locked efektif true → `locked_required` (409).
 * - Lock/unlock sah → CAS `locked = from` + 1 audit `lock`/`unlock`;
 *   no-op (status sama / lock sama tanpa konten) → 200 tanpa audit.
 * - Seluruh query (SELECT ... FOR UPDATE, CAS, audit) dalam satu `scopedDb`
 *   dengan GUC `app.tenant_id` aktif (SA-HSE §55a A1).
 */
export async function patchInspectionRow(
  entity: EntityDef,
  principal: Principal,
  id: string,
  body: Record<string, unknown>,
): Promise<InspectionPatchOutcome> {
  const managed = INSPECTION_MANAGED_FIELDS.filter((k) => k in body);
  if (managed.length > 0) return { kind: "invalid_fields", fields: [...managed] };

  const idCol = rawColumn(entity.table, "id");
  const statusCol = rawColumn(entity.table, "status");
  const lockedCol = rawColumn(entity.table, "locked");
  if (!idCol || !statusCol || !lockedCol) return { kind: "not_found" };
  const incoming = body.status;
  if (incoming !== undefined && (typeof incoming !== "string" || !isInspectionStatus(incoming))) {
    return { kind: "invalid_fields", fields: ["status"] };
  }
  const hasLockKey = "locked" in body;
  const contentKeys = Object.keys(body).filter((k) => k !== "status" && k !== "locked");

  const tenantId = await tenantIdFor(principal);
  try {
    return await scopedDb(principal, async (tx: AnyDb): Promise<InspectionPatchOutcome> => {
      // SA-HSE-0036 B1 — pemeriksa pada PATCH konten wajib anggota aktif
      // tenant sesi; null = kosongkan, boleh.
      if (
        typeof body.inspectorTenantUserId === "string" &&
        body.inspectorTenantUserId !== "" &&
        (!tenantId ||
          !(await tenantUserActiveInTx(tx, tenantId, body.inspectorTenantUserId)))
      ) {
        return { kind: "invalid_fields", fields: ["inspectorTenantUserId"] };
      }
      const where = and(eq(idCol, id), tenantFilter(entity, principal), deletedFilter(entity));
      const [current] = await tx.select().from(entity.table).where(where).limit(1).for("update");
      if (!current) return { kind: "not_found" };
      const from = String(current.status);
      const lockedNow = Boolean(current.locked);
      const statusChange = incoming !== undefined && incoming !== from;

      // Aturan 2: lock + transisi status dalam satu PATCH dilarang (400).
      if (statusChange && hasLockKey) return { kind: "invalid_fields", fields: ["locked"] };

      // --- jalur transisi status ---
      if (incoming !== undefined && statusChange) {
        const to = incoming as InspectionStatus;
        // Aturan 1: konten hanya boleh menyertai transisi bila belum locked.
        if (lockedNow && contentKeys.length > 0) return { kind: "locked", reason: "locked_content" };
        const allowed = allowedInspectionTransitions(from);
        if (!allowed.includes(to)) return { kind: "invalid_transition", from, allowed };
        if (to === "closed") {
          const check = checkInspectionClose({ locked: lockedNow });
          if (!check.ok) return { kind: "locked_required" };
        }
        const actorTenantUserId =
          principal.kind === "session"
            ? await resolveActorTenantUserId(tx, principal, current.tenantId)
            : null;
        const sideEffects: Record<string, unknown> =
          to === "submitted"
            ? { submittedAt: new Date(), submittedByTenantUserId: actorTenantUserId }
            : to === "closed"
              ? { closedAt: new Date(), closedByTenantUserId: actorTenantUserId }
              : to === "in_progress" && from === "closed"
                ? { closedAt: null, closedByTenantUserId: null } // buka lagi; submitted* + locked tetap
                : {};
        const values = writableValues(entity, body, ["status", "locked", ...INSPECTION_MANAGED_FIELDS]);
        const [row] = await tx
          .update(entity.table)
          .set({ ...values, status: to, ...sideEffects })
          .where(and(where, eq(statusCol, from))) // CAS
          .returning();
        if (!row) {
          const [latest] = await tx.select().from(entity.table).where(where).limit(1);
          if (!latest) return { kind: "not_found" };
          const actual = String(latest.status);
          if (actual === to) return { kind: "ok", row: safeRow(latest) };
          return { kind: "invalid_transition", from: actual, allowed: allowedInspectionTransitions(actual) };
        }
        await tx.insert(auditLogTable).values({
          tenantId: row.tenantId,
          actorUserId: principal.kind === "session" ? principal.session.userId : null,
          entityType: "inspection_record",
          entityId: id,
          action: "status_change",
          summary: `inspection status: ${from} -> ${to}`,
          before: { status: from },
          after: { status: to },
          metadata: { principal: principal.kind, from, to },
        });
        return { kind: "ok", row: safeRow(row) };
      }

      // --- jalur lock/unlock ---
      if (hasLockKey) {
        const toLocked = Boolean(body.locked);
        if (toLocked === lockedNow && contentKeys.length === 0) {
          return { kind: "ok", row: safeRow(current) }; // no-op tanpa audit
        }
        if (lockedNow && contentKeys.length > 0) return { kind: "locked", reason: "locked_content" };
        if (!toLocked && from === "closed") return { kind: "locked", reason: "closed" };
        const values = writableValues(entity, body, ["status", "locked", ...INSPECTION_MANAGED_FIELDS]);
        const [row] = await tx
          .update(entity.table)
          .set({ ...values, locked: toLocked, updatedAt: new Date() })
          .where(and(where, eq(lockedCol, lockedNow))) // CAS lock
          .returning();
        if (!row) {
          const [latest] = await tx.select().from(entity.table).where(where).limit(1);
          if (!latest) return { kind: "not_found" };
          if (Boolean(latest.locked) === toLocked) return { kind: "ok", row: safeRow(latest) };
          return { kind: "conflict" };
        }
        if (toLocked !== lockedNow) {
          await tx.insert(auditLogTable).values({
            tenantId: row.tenantId,
            actorUserId: principal.kind === "session" ? principal.session.userId : null,
            entityType: "inspection_record",
            entityId: id,
            action: toLocked ? "lock" : "unlock",
            summary: toLocked ? "Inspection locked" : "Inspection unlocked",
            before: { locked: lockedNow },
            after: { locked: toLocked },
            metadata: { principal: principal.kind },
          });
        }
        return { kind: "ok", row: safeRow(row) };
      }

      // --- tanpa status/lock: konten (atau no-op status sama) ---
      if (lockedNow && contentKeys.length > 0) return { kind: "locked", reason: "locked_content" };
      const row = await patchEntityRowOnTx(
        tx,
        entity,
        principal,
        id,
        writableValues(entity, body, [...INSPECTION_MANAGED_FIELDS]),
      );
      return row ? { kind: "ok", row } : { kind: "not_found" };
    }, "write");
  } catch (err) {
    const mapped = inspectionErrorOutcome(err);
    if (mapped) return mapped;
    throw err;
  }
}

/** Soft-delete bila kolom `deletedAt` ada. */
export async function deleteEntityRow(
  entity: EntityDef,
  principal: Principal,
  id: string,
): Promise<{ id: string; deleted: true } | null> {
  const idCol = rawColumn(entity.table, "id");
  if (!idCol) return null;
  const deletedCol = rawColumn(entity.table, "deletedAt");
  // SA-HSE §55a A1 — soft/hard delete ikut transaksi dengan GUC yang sama.
  return scopedDb(principal, async (tx: AnyDb) => {
    const where = and(eq(idCol, id), tenantFilter(entity, principal), deletedFilter(entity));
    const [row] = deletedCol
      ? await tx.update(entity.table).set({ deletedAt: new Date() }).where(where).returning({ id: idCol })
      : await tx.delete(entity.table).where(where).returning({ id: idCol });
    return row ? { id: String(row.id), deleted: true } : null;
  }, "write");
}
