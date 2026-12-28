/**
 * SA-HSE-0033 P9 — proyeksi/redaksi audit-log untuk list JSON + CSV.
 *
 * KEPUTUSAN D33-14 = A: TIDAK pernah mengembalikan `actorIp`,
 * `actorUserAgent`, `before`, `after` (mentah), atau `dedupKey`.
 * Perbaikan tampilan audit: TIDAK pernah mengembalikan `actorUserId`,
 * `entityId`, `summary` mentah (Inggris), atau `metadata` mentah.
 * Yang keluar adalah proyeksi manusiawi: `actorName`, `entityLabel`,
 * `actionLabel`, `summaryId`, `detailId` (Bahasa Indonesia).
 *
 * KEPUTUSAN D33-15 = A: CSV HIRA hanya header/kolom aman — TANPA `reviewNote`
 * (teks bebas berisiko PII). Kolom HIRA didefinisikan di `routes/v1/exports-csv.ts`.
 *
 * Modul ini MURNI (tanpa `getDb`, tanpa koneksi DB) supaya bisa diuji unit
 * tanpa secret/DB sungguhan. NOL dependency baru, NOL migrasi.
 */
import { and, count, desc, eq, gte, lte } from "drizzle-orm";
import { auditLog } from "@beaconhs/db/schema";
import {
  AUDIT_UNKNOWN_ACTOR,
  auditActionLabel,
  auditActorName,
  auditEntityLabel,
  auditStatusLabel,
  isAuditOpaqueValue,
} from "./audit-labels";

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

/** Kunci metadata yang BOLEH dirender ke `detailId` (`principal`, `reason`, dll. DILARANG). */
const AUDIT_RENDERABLE_KEYS = new Set(["from", "to", "state", "revision", "statusFrom", "statusTo"]);

export type AuditMetadataValue = string | number | boolean | null;

/** Proyeksi aman satu baris audit — TANPA id/UUID/actorUserId/mentah. */
export type AuditView = {
  occurredAt: string | null;
  entityType: string;
  entityLabel: string;
  action: string;
  actionLabel: string;
  actorName: string;
  summaryId: string;
  detailId: string;
};

/** Urutan kolom CSV audit — Bahasa Indonesia, TANPA kolom ID/UUID/mentah. */
export const AUDIT_CSV_COLUMNS: readonly (readonly [label: string, field: string])[] = [
  ["Waktu", "occurredAt"],
  ["Entitas", "entityLabel"],
  ["Aksi", "actionLabel"],
  ["Pengguna", "actorName"],
  ["Ringkasan", "summaryId"],
  ["Detail", "detailId"],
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

/* ---------------------- render proyeksi Bahasa Indonesia ------------------- */

function safeScalar(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "object") return null;
  const raw = String(value).trim().slice(0, 80);
  return raw && !isAuditOpaqueValue(raw) ? raw : null;
}

/** Nilai from/to/status dari metadata allowlist, diterjemahkan per entitas. */
function statusValue(value: unknown, entityType: string): string | null {
  const scalar = safeScalar(value);
  return scalar === null ? null : auditStatusLabel(scalar, entityType);
}

const STATUS_ARROW_PAIR = /\b([a-z][a-z0-9_]{0,40})\s*->\s*([a-z][a-z0-9_]{0,40})\b/i;
const KNOWN_TRANSITION_PREFIX =
  /^(?:hira review|corrective action status|incident status|inspection status|tenant member status changed)\s*:/i;

/**
 * Beberapa jalur BE (mis. review HIRA) menulis transisi hanya di `summary`
 * (`HIRA review: pending -> approved`) tanpa `from`/`to` di metadata.
 * Kami baca pasangan status dari pola tetap ini SAJA, lalu terjemahkan via
 * kamus — teks Inggris/kunci mentah TIDAK pernah dilewatkan.
 */
function summaryTransition(summary: unknown, entityType: string): { from: string | null; to: string | null } {
  const raw = text(summary, 2000)?.trim() ?? "";
  if (!KNOWN_TRANSITION_PREFIX.test(raw)) return { from: null, to: null };
  const match = raw.match(STATUS_ARROW_PAIR);
  if (!match || match.length < 3) return { from: null, to: null };
  return {
    from: statusValue(match[1], entityType),
    to: statusValue(match[2], entityType),
  };
}

function transitionOf(
  metadata: Record<string, AuditMetadataValue>,
  entityType: string,
  summary?: unknown,
): { from: string | null; to: string | null } {
  const from = statusValue(metadata.from ?? metadata.statusFrom, entityType);
  const to = statusValue(metadata.to ?? metadata.statusTo, entityType);
  if (from && to) return { from, to };
  const fallback = summaryTransition(summary, entityType);
  return { from: from ?? fallback.from, to: to ?? fallback.to };
}

/** Referensi bisnis manusiawi (CA-2026-..., INS-...) — BUKAN UUID. */
function businessRef(summary: unknown): string | null {
  const raw = text(summary, 2000);
  if (!raw) return null;
  const match = raw.match(/\b(?:CA|INS|HAZ|DOC|EQ|APT|TRN|OOB|OBS)-\d{4}-\d+(?:-[A-Z0-9]+)?\b/);
  return match ? match[0].slice(0, 40) : null;
}

type SummaryCtx = { entityLabel: string; actionLabel: string };

const CURATED_SUMMARIES: readonly (readonly [RegExp, (match: RegExpMatchArray, ctx: SummaryCtx) => string])[] = [
  [/^incident reported$/i, () => "Insiden dilaporkan"],
  [/^incident updated by reporter$/i, () => "Insiden diperbarui oleh pelapor"],
  [/^incident cancelled by reporter$/i, () => "Insiden dibatalkan oleh pelapor"],
  [/^hira draft created$/i, () => "Draft Penilaian HIRA dibuat"],
  [/^hira draft updated$/i, () => "Draft Penilaian HIRA diperbarui"],
  [/^hira submitted for review$/i, () => "Penilaian HIRA diajukan untuk tinjauan"],
  [/^hira draft cancelled$/i, () => "Draft Penilaian HIRA dibatalkan"],
  [/^corrective action progress updated$/i, () => "Progres CAPA diperbarui"],
  [/^inspection progress updated$/i, () => "Progres Inspeksi diperbarui"],
  [/^(?:assessment|inspection) locked$/i, (_m, ctx) => `${ctx.entityLabel} dikunci`],
  [/^(?:assessment|inspection) unlocked$/i, (_m, ctx) => `${ctx.entityLabel} dibuka kunci`],
  [/^added (\d+) signing crew$/i, (m) => `${m[1]} anggota regu penandatangan ditambahkan`],
  [/^signing started for revision (\d+)$/i, (m) => `Penandatanganan dimulai untuk revisi ${m[1]}`],
  [/^signed assessment revision (\d+)$/i, (m) => `Penilaian HIRA revisi ${m[1]} ditandatangani`],
  [/^tenant member added$/i, () => "Anggota organisasi ditambahkan"],
  [/^tenant member removed$/i, () => "Anggota organisasi dikeluarkan"],
  [/^tenant member status changed$/i, () => "Status anggota organisasi diubah"],
  [/^tenant created$/i, () => "Organisasi dibuat"],
  [/^tenant updated$/i, () => "Organisasi diperbarui"],
  [/^accepted membership invitation$/i, () => "Undangan keanggotaan diterima"],
  [/^embedded (\d+) legacy linked image\(s\) into .+ \(working master\)$/i, (m) => `${m[1]} gambar tertanam pada dokumen`],
];

/**
 * Kalimat Ringkasan Indonesia. Raw `summary` hanya dipakai untuk mencocokkan
 * pola known; TIDAK PERNAH dicetak langsung (bisa berbahasa Inggris/ber-UUID).
 */
export function renderAuditSummaryId(row: {
  entityType?: unknown;
  action?: unknown;
  summary?: unknown;
  metadata?: unknown;
}): string {
  const entityType = text(row.entityType, 120) ?? "";
  const entityLabel = auditEntityLabel(entityType);
  const action = text(row.action, 120) ?? "";
  const actionLabel = auditActionLabel(action);
  const metadata = safeAuditMetadata(row.metadata);
  const { from, to } = transitionOf(metadata, entityType, row.summary);

  if (from && to) {
    if (entityType === "hazid_assessment" || entityType === "hazard_assessment") {
      return action === "review"
        ? `Tinjauan Penilaian HIRA dari ${from} menjadi ${to}`
        : `Status Penilaian HIRA diubah dari ${from} menjadi ${to}`;
    }
    if (entityType === "corrective_action") return `Status CAPA diubah dari ${from} menjadi ${to}`;
    if (entityType === "incident") return `Status Insiden diubah dari ${from} menjadi ${to}`;
    if (entityType === "inspection_record" || entityType === "inspection") {
      return `Status Inspeksi diubah dari ${from} menjadi ${to}`;
    }
    if (entityType === "tenant_user") return `Status anggota organisasi diubah dari ${from} menjadi ${to}`;
    return `Status ${entityLabel} diubah dari ${from} menjadi ${to}`;
  }

  const rawSummary = text(row.summary, 2000)?.trim() ?? "";
  for (const [pattern, render] of CURATED_SUMMARIES) {
    const match = rawSummary.match(pattern);
    if (match) return render(match, { entityLabel, actionLabel });
  }
  return `${actionLabel} ${entityLabel}`.trim() || "Aktivitas tercatat";
}

/** Detail Indonesia dari metadata allowlist; `principal` & kunci lain disembunyikan. */
export function renderAuditDetailId(row: {
  entityType?: unknown;
  action?: unknown;
  summary?: unknown;
  metadata?: unknown;
}): string {
  const entityType = text(row.entityType, 120) ?? "";
  const safe = safeAuditMetadata(row.metadata);
  const parts: string[] = [];

  // Hanya kunci renderable yang dikenal (termasuk statusFrom/statusTo bila ada).
  const { from, to } = transitionOf(safe, entityType, row.summary);
  if (from && to) parts.push(`Dari ${from} menjadi ${to}`);
  else {
    if (from) parts.push(`Sebelumnya: ${from}`);
    if (to) parts.push(`Sesudahnya: ${to}`);
  }
  if (!from && !to) {
    const state = statusValue(safe.state, entityType);
    if (state) parts.push(`Status: ${state}`);
  }
  for (const key of Object.keys(safe).sort()) {
    if (!AUDIT_RENDERABLE_KEYS.has(key)) continue; // `principal` & kunci tak dikenal → disembunyikan
    if (key === "from" || key === "to" || key === "statusFrom" || key === "statusTo" || key === "state") continue;
    const scalar = safeScalar(safe[key]);
    if (scalar === null) continue;
    if (key === "revision") parts.push(`Revisi ${scalar}`);
  }
  const ref = businessRef(row.summary);
  if (ref) parts.push(`Referensi: ${ref}`);
  return parts.join(" · ");
}

/**
 * Satu-satunya proyeksi baris audit keluar endpoint. Meski row mentah memuat
 * `actorIp`/`actorUserAgent`/`before`/`after`/`entityId`/`actorUserId`, field
 * itu TIDAK ada di output.
 */
export function projectAuditRow(row: unknown, actorName?: unknown): AuditView {
  const raw = (row && typeof row === "object" ? row : {}) as Record<string, unknown>;
  const occurred = raw.occurredAt;
  const entityType = text(raw.entityType, 120) ?? "";
  const action = text(raw.action, 120) ?? "";
  return {
    occurredAt:
      occurred instanceof Date
        ? occurred.toISOString()
        : typeof occurred === "string"
          ? occurred
          : null,
    entityType,
    entityLabel: auditEntityLabel(entityType),
    action,
    actionLabel: auditActionLabel(action),
    actorName: actorName === undefined ? AUDIT_UNKNOWN_ACTOR : auditActorName(actorName),
    summaryId: renderAuditSummaryId(raw),
    detailId: renderAuditDetailId(raw),
  };
}

export function auditCsvValue(row: AuditView, field: string): string {
  const value = (row as unknown as Record<string, unknown>)[field];
  return value === null || value === undefined ? "" : String(value);
}

/** Resolver nama actors opsional (disediakan route dengan konteks tenant DB). */
export type AuditActorResolver = (actorIds: string[]) => Promise<Map<string, string>>;

async function projectRows(raw: unknown[], resolveActors?: AuditActorResolver): Promise<AuditView[]> {
  const names = new Map<string, string>();
  if (resolveActors) {
    const ids = [
      ...new Set(
        raw
          .map((row) => (row && typeof row === "object" ? (row as Record<string, unknown>).actorUserId : null))
          .filter((id): id is string => typeof id === "string" && id.length > 0),
      ),
    ];
    if (ids.length > 0) {
      const resolved = await resolveActors(ids);
      for (const [id, name] of resolved.entries()) names.set(id, name);
    }
  }
  return raw.map((row) => {
    const id = (row as Record<string, unknown>)?.actorUserId;
    return projectAuditRow(row, typeof id === "string" ? names.get(id) ?? AUDIT_UNKNOWN_ACTOR : AUDIT_UNKNOWN_ACTOR);
  });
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
  resolveActors?: AuditActorResolver,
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
  return { rows: await projectRows(raw as unknown[], resolveActors), total: Number(countRow?.c ?? 0) };
}

export type AuditExportRows = { rows: AuditView[]; overflow: boolean };

/** Ekspor maks 10.000 baris; overflow ditandai (422 + header di handler). */
export async function fetchAuditExportRows(
  db: any,
  tenantId: string,
  filter: AuditFilter,
  resolveActors?: AuditActorResolver,
): Promise<AuditExportRows> {
  const raw = await (db as any)
    .select()
    .from(auditTable)
    .where(auditWhere(tenantId, filter))
    .orderBy(desc(auditTable.occurredAt), desc(auditTable.id))
    .limit(AUDIT_MAX_ROWS + 1);
  const rows = raw as unknown[];
  return {
    rows: await projectRows(rows.slice(0, AUDIT_MAX_ROWS), resolveActors),
    overflow: rows.length > AUDIT_MAX_ROWS,
  };
}
