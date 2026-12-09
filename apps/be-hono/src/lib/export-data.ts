/**
 * B2-6 — pembaca data ekspor. Memakai tabel SAMA dengan modul B2-1..B2-5
 * (`entity-registry`) atau tabel tambahan yang sudah ada di schema — TANPA
 * migrasi, TANPA Supabase.from/RLS, TANPA dep baru.
 *
 * Guard/tenant/soft-delete mengikuti registry (default-deny). Baris sensitif
 * disaring `safeRow` sebelum dipakai CSV/PDF. Query `q`/filter DIBATASI agar
 * tidak bisa menyalonkan nama kolom bebas (hanya kolom tabel yang dikenal).
 */
import { and, asc, desc, eq, ilike, isNull, or } from "drizzle-orm";
import {
  briefRuns,
  documentAcknowledgmentSessions,
  documentManagementReviews,
  equipmentInspectionRecords,
  equipmentLogEntries,
  equipmentWorkOrders,
  formResponses,
  insightCards,
  ppeInspections,
  ppeIssues,
  reportRuns,
  safeDistanceRecords,
  trainingAssessmentTypes,
  trainingAssessments,
  trainingClasses,
  trainingCourses,
  trainingSkillAssignments,
} from "@beaconhs/db/schema";
import { getDb } from "./db";
import { publicApiEntity, safeRow, type EntityDef } from "./entity-registry";
import type { Principal } from "./principal";

type AnyTable = any;

export const EXPORT_MAX_ROWS = 10_000;

type ExtraTable = { table: AnyTable; searchColumns: string[] };

const EXTRA: Record<string, ExtraTable> = {
  "vehicle-log": { table: equipmentLogEntries, searchColumns: ["title", "details"] },
  "apps-responses": { table: formResponses, searchColumns: ["externalReference", "externalIssuer"] },
  "safe-distance": { table: safeDistanceRecords, searchColumns: ["reference", "name", "description"] },
  "training-courses": { table: trainingCourses, searchColumns: ["code", "name", "description"] },
  "insight-cards": { table: insightCards, searchColumns: ["name"] },
  "management-reviews": { table: documentManagementReviews, searchColumns: ["title"] },
  "sign-off-sessions": { table: documentAcknowledgmentSessions, searchColumns: [] },
  "equipment-inspections": { table: equipmentInspectionRecords, searchColumns: ["reference"] },
  "equipment-work-orders": { table: equipmentWorkOrders, searchColumns: ["reference", "title"] },
  "ppe-issues": { table: ppeIssues, searchColumns: [] },
  "ppe-inspections": { table: ppeInspections, searchColumns: [] },
  "brief-runs": { table: briefRuns, searchColumns: [] },
  "report-runs": { table: reportRuns, searchColumns: [] },
  "training-assessments": { table: trainingAssessments, searchColumns: ["title"] },
  "training-assessment-types": { table: trainingAssessmentTypes, searchColumns: ["name"] },
  "training-classes": { table: trainingClasses, searchColumns: ["title", "name"] },
  "training-skill-assignments": { table: trainingSkillAssignments, searchColumns: [] },
};

export function exportTable(key: string): { def: EntityDef | null; extra: ExtraTable | null } {
  const def = publicApiEntity(key) ?? null;
  const extra = def ? null : (EXTRA[key] ?? null);
  return { def, extra };
}

function tableOf(key: string): { table: AnyTable; searchColumns: string[] } | null {
  const { def, extra } = exportTable(key);
  if (def) return { table: def.table, searchColumns: def.searchColumns };
  if (extra) return extra;
  return null;
}

function tenantFilter(key: string, table: AnyTable, principal: Principal) {
  if (principal.kind === "apiKey" && table?.tenantId) return eq(table.tenantId, principal.tenantId);
  return undefined;
}

/** Session SSO admin/HSE → tenant mapping lokal (sama seperti modul lain). */
function tenantIdForSession(principal: Principal): string | null {
  return principal.kind === "apiKey" ? principal.tenantId : null;
}

export type ExportQuery = {
  q?: string;
  status?: string;
  sort?: string;
  dir?: string;
  filters?: Record<string, string | undefined>;
};

export type ExportRows = { rows: Record<string, unknown>[]; overflow: boolean };

/** Ambil maksimal 10.001 baris; overflow ditandai (kontrak 422 lama). */
export async function fetchExportRows(
  key: string,
  principal: Principal,
  query: ExportQuery = {},
  tenantId?: string | null,
): Promise<ExportRows> {
  const found = tableOf(key);
  if (!found) return { rows: [], overflow: false };
  const { table, searchColumns } = found;
  const filters: any[] = [tenantFilter(key, table, principal)];
  if (table?.deletedAt) filters.push(isNull(table.deletedAt));
  if (tenantId && table?.tenantId) filters.push(eq(table.tenantId, tenantId));

  const term = (query.q ?? "").trim().slice(0, 200);
  if (term) {
    const parts = searchColumns
      .map((name) => table?.[name])
      .filter(Boolean)
      .map((col: any) => ilike(col, `%${term}%`));
    if (parts.length > 0) filters.push(or(...parts));
  }
  const candidates = { status: query.status, ...(query.filters ?? {}) };
  for (const [name, value] of Object.entries(candidates)) {
    if (!value || !table?.[name]) continue;
    filters.push(eq(table[name], value));
  }

  const where = and(...filters.filter(Boolean));
  const sortCol = query.sort ? table?.[query.sort] : undefined;
  const orderCol = sortCol ?? table?.id;
  const order = orderCol ? (query.dir === "asc" ? asc(orderCol) : desc(orderCol)) : undefined;
  const db: any = getDb();
  let builder = db.select().from(table).where(where);
  if (order) builder = builder.orderBy(order);
  const raw = await builder.limit(EXPORT_MAX_ROWS + 1);
  return {
    rows: raw.slice(0, EXPORT_MAX_ROWS).map(safeRow),
    overflow: raw.length > EXPORT_MAX_ROWS,
  };
}

/** Satu baris untuk PDF/sertifikat/badge — TIDAK membocorkan tenant lain. */
export async function fetchExportRecord(
  key: string,
  principal: Principal,
  id: string,
  tenantId?: string | null,
): Promise<Record<string, unknown> | null> {
  const found = tableOf(key);
  if (!found || !found.table?.id) return null;
  const table = found.table;
  const filters: any[] = [eq(table.id, id), tenantFilter(key, table, principal)];
  if (table?.deletedAt) filters.push(isNull(table.deletedAt));
  if (tenantId && table?.tenantId) filters.push(eq(table.tenantId, tenantId));
  const [row] = await (getDb() as any).select().from(table).where(and(...filters.filter(Boolean))).limit(1);
  return row ? safeRow(row) : null;
}

/** Akses mentah HANYA untuk fields yang sengaja dipakai PDF (mis. qrToken). */
export async function fetchRawExportFields(
  key: string,
  id: string,
  fields: readonly string[],
  tenantId?: string | null,
): Promise<Record<string, unknown> | null> {
  const found = tableOf(key);
  if (!found || !found.table?.id) return null;
  const table = found.table;
  const selection: Record<string, any> = {};
  for (const field of fields) if (table?.[field]) selection[field] = table[field];
  if (Object.keys(selection).length === 0) return null;
  const filters: any[] = [eq(table.id, id)];
  if (table?.deletedAt) filters.push(isNull(table.deletedAt));
  if (tenantId && table?.tenantId) filters.push(eq(table.tenantId, tenantId));
  const [row] = await (getDb() as any).select(selection).from(table).where(and(...filters.filter(Boolean))).limit(1);
  return row ?? null;
}

/** Ringkasan baris untuk PDF — hanya field yang ada di row (TANPA secret). */
export function pdfLines(row: Record<string, unknown> | null, fields: readonly string[]): string[] {
  if (!row) return [];
  const lines: string[] = [];
  for (const field of fields) {
    const value = row[field];
    if (value === null || value === undefined || value === "") continue;
    lines.push(
      `${field.replace(/([A-Z])/g, " $1").replace(/^./, (ch) => ch.toUpperCase())}: ${
        value instanceof Date ? value.toISOString() : typeof value === "object" ? JSON.stringify(value) : String(value)
      }`,
    );
  }
  return lines;
}

export { tenantIdForSession };
