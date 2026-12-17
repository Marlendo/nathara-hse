/**
 * SA-HSE-0033 P9 — proyeksi/redaksi audit-log untuk list JSON + CSV.
 *
 * KEPUTUSAN D33-14 = A: kolom aman + `summary`, DILARANG `actorIp`,
 * `actorUserAgent`, `before`, `after` (mentah), dan `dedupKey`. `metadata`
 * hanya boleh memuat key yang di-allow dengan nilai primitif.
 *
 * KEPUTUSAN D33-15 = A: CSV HIRA hanya header/kolom aman — TANPA `reviewNote`
 * (teks bebas berisiko PII). Kolom HIRA didefinisikan di `routes/v1/exports-csv.ts`.
 *
 * Modul ini MURNI (tanpa `getDb`, tanpa koneksi DB) supaya bisa diuji unit
 * tanpa secret/DB sungguhan. NOL dependency baru, NOL migrasi.
 */
import { and, count, desc, eq, gte, lte } from "drizzle-orm";
import { auditLog } from "@beaconhs/db/schema";

const auditTable: any = auditLog;

export const AUDIT_MAX_ROWS = 10_000;
export const AUDIT_PAGE_SIZE = 25;
export const AUDIT_MAX_PAGE_SIZE = 100;
export const AUDIT_DEFAULT_DAYS = 30;
export const AUDIT_MAX_DAYS = 366;

/** Field yang pernah dipakai alur bisnis HSE; di luar ini DIBUANG. */
export const AUDIT_METADATA_KEYS = new Set([
  "revision",
  "principal",
  "from",
  "to",
  "state",
  "reason",
]);

export type AuditMetadataValue = string | number | boolean | null;

export type AuditView = {
  occurredAt: string | null;
  entityType: string;
  entityId: string | null;
  action: string;
  actorUserId: string | null;
  summary: string | null;
  metadata: Record<string, AuditMetadataValue>;
};

/** Urutan kolom CSV audit — TANPA IP/user-agent/before/after. */
export const AUDIT_CSV_COLUMNS: readonly (readonly [label: string, field: string])[] = [
  ["Occurred", "occurredAt"],
  ["Entity type", "entityType"],
  ["Entity", "entityId"],
  ["Action", "action"],
  ["Actor", "actorUserId"],
  ["Summary", "summary"],
  ["Metadata", "metadata"],
];

function text(value: unknown, max: number): string | null {
  return typeof value === "string" && value.length > 0 ? value.slice(0, max) : null;
}

/** Metadata disaring per-key — nilai objek/array tidak pernah dilewatkan. */
export function safeAuditMetadata(value: unknown): Record<string, AuditMetadataValue> {
  const out: Record<string, AuditMetadataValue> = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    if (!AUDIT_METADATA_KEYS.has(key)) continue;
    if (raw === null || typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean") {
      out[key] = raw;
    }
  }
  return out;
}

/**
 * Satu-satunya proyeksi baris audit keluar endpoint. Meski row mentah memuat
 * `actorIp`/`actorUserAgent`/`before`/`after`, field itu TIDAK ada di output.
 */
export function projectAuditRow(row: unknown): AuditView {
  const raw = (row && typeof row === "object" ? row : {}) as Record<string, unknown>;
  const occurred = raw.occurredAt;
  return {
    occurredAt:
      occurred instanceof Date
        ? occurred.toISOString()
        : typeof occurred === "string"
          ? occurred
          : null,
    entityType: text(raw.entityType, 120) ?? "",
    entityId: text(raw.entityId, 64),
    action: text(raw.action, 120) ?? "",
    actorUserId: text(raw.actorUserId, 64),
    summary: text(raw.summary, 2000),
    metadata: safeAuditMetadata(raw.metadata),
  };
}

export function auditCsvValue(row: AuditView, field: string): string {
  if (field === "metadata") {
    const keys = Object.keys(row.metadata).sort();
    if (keys.length === 0) return "";
    return JSON.stringify(Object.fromEntries(keys.map((key) => [key, row.metadata[key]])));
  }
  const value = (row as unknown as Record<string, unknown>)[field];
  return value === null || value === undefined ? "" : String(value);
}

/* --------------------------- window/filter tanggal -------------------------- */

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?$/;

export type AuditWindowOk = {
  ok: true;
  from: Date;
  to: Date;
  fromLabel: string;
  toLabel: string;
};
export type AuditWindowErr = { ok: false; reason: "invalid_date" | "range" };
export type AuditWindow = AuditWindowOk | AuditWindowErr;

function boundary(value: string, endOfDay: boolean): Date | null {
  const trimmed = value.trim();
  if (DATE_ONLY.test(trimmed)) {
    const date = new Date(`${trimmed}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (DATE_TIME.test(trimmed)) {
    const date = new Date(trimmed);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

function dayLabel(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/**
 * Default 30 hari terakhir (inklusif), rentang maks 366 hari.
 * `from > to` dan tanggal invalid → 400 di handler.
 */
export function parseAuditWindow(
  params: URLSearchParams,
  now: Date = new Date(),
): AuditWindow {
  const toParam = params.get("to")?.trim();
  const fromParam = params.get("from")?.trim();
  if ((toParam && !boundary(toParam, true)) || (fromParam && !boundary(fromParam, false))) {
    return { ok: false, reason: "invalid_date" };
  }

  const to = toParam ? boundary(toParam, true)! : new Date(`${dayLabel(now)}T23:59:59.999Z`);
  const defaultFrom = new Date(to.getTime() - AUDIT_DEFAULT_DAYS * 86_400_000);
  const from = fromParam ? boundary(fromParam, false)! : new Date(dayLabel(defaultFrom) + "T00:00:00.000Z");
  if (from.getTime() > to.getTime()) return { ok: false, reason: "range" };
  if (to.getTime() - from.getTime() > AUDIT_MAX_DAYS * 86_400_000) {
    return { ok: false, reason: "range" };
  }
  return { ok: true, from, to, fromLabel: dayLabel(from), toLabel: dayLabel(to) };
}

export type AuditFilter = {
  from: Date;
  to: Date;
  entityType?: string;
  action?: string;
};

/** Predikat SELALU memuat `tenant_id` eksplisit, walau RLS sudah aktif. */
export function auditWhere(tenantId: string, filter: AuditFilter) {
  return and(
    eq(auditTable.tenantId, tenantId),
    gte(auditTable.occurredAt, filter.from),
    lte(auditTable.occurredAt, filter.to),
    filter.entityType ? eq(auditTable.entityType, filter.entityType) : undefined,
    filter.action ? eq(auditTable.action, filter.action) : undefined,
  );
}

export type AuditPage = { rows: AuditView[]; total: number };

/** List JSON terpaginsi (urutan deterministik: occurredAt DESC, id DESC). */
export async function fetchAuditPage(
  db: any,
  tenantId: string,
  filter: AuditFilter,
  limit: number,
  offset: number,
): Promise<AuditPage> {
  const where = auditWhere(tenantId, filter);
  const [countRow] = await (db as any)
    .select({ c: count() })
    .from(auditTable)
    .where(where);
  const raw = await (db as any)
    .select()
    .from(auditTable)
    .where(where)
    .orderBy(desc(auditTable.occurredAt), desc(auditTable.id))
    .limit(limit)
    .offset(offset);
  return { rows: (raw as unknown[]).map(projectAuditRow), total: Number(countRow?.c ?? 0) };
}

export type AuditExportRows = { rows: AuditView[]; overflow: boolean };

/** Ekspor maks 10.000 baris; overflow ditandai (422 + header di handler). */
export async function fetchAuditExportRows(
  db: any,
  tenantId: string,
  filter: AuditFilter,
): Promise<AuditExportRows> {
  const raw = await (db as any)
    .select()
    .from(auditTable)
    .where(auditWhere(tenantId, filter))
    .orderBy(desc(auditTable.occurredAt), desc(auditTable.id))
    .limit(AUDIT_MAX_ROWS + 1);
  const rows = raw as unknown[];
  return {
    rows: rows.slice(0, AUDIT_MAX_ROWS).map(projectAuditRow),
    overflow: rows.length > AUDIT_MAX_ROWS,
  };
}
