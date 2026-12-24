/**
 * SA-HSE-0034 Step 4 — aturan murni alur Inspeksi (tanpa DB).
 *
 * Matrix RESMI (from → to), 4 state × 4 state (D1 = Ya, D2 = Tidak):
 *   draft → in_progress → submitted → closed → in_progress (buka lagi)
 * - Tepat 4 edge sah; `from === to` = no-op 200 idempotent tanpa audit
 *   (ditangani caller, BUKAN edge).
 * - 8 pasangan lain ilegal → 409 `invalid_transition` + `allowed`.
 * - `submitted → closed` wajib `locked=true` (D3), lock adalah toggle
 *   eksplisit terpisah (D4/D5: status+locked tidak boleh sekaligus).
 */
import { INSPECTION_STATUSES } from "../schemas/batch2";

export type InspectionStatus = (typeof INSPECTION_STATUSES)[number];

/** Matrix resmi SA-0034 §2 (diagram Alur 4). Edge kirim-balik D2 TIDAK termasuk. */
export const INSPECTION_TRANSITIONS: Record<InspectionStatus, readonly InspectionStatus[]> = {
  draft: ["in_progress"],
  in_progress: ["submitted"],
  submitted: ["closed"],
  closed: ["in_progress"], // buka lagi (D1)
};

/** Field yang HANYA boleh diisi server (bukan body klien). */
export const INSPECTION_MANAGED_FIELDS = [
  "submittedAt",
  "submittedByTenantUserId",
  "closedAt",
  "closedByTenantUserId",
] as const;

export function isInspectionStatus(value: string): value is InspectionStatus {
  return (INSPECTION_STATUSES as readonly string[]).includes(value);
}

export function allowedInspectionTransitions(from: string): readonly InspectionStatus[] {
  return isInspectionStatus(from) ? INSPECTION_TRANSITIONS[from] : [];
}

/** Referensi inspeksi `INS-<tahun>-<8 hex>` (pola `capaReference`/`incidentReference`). */
export function inspectionReference(now: Date, entropy: string): string {
  return `INS-${now.getFullYear()}-${entropy.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

/** Syarat `submitted -> closed` (§3): efektif locked wajib true. */
export function checkInspectionClose(input: { locked: boolean }):
  | { ok: true }
  | { ok: false; reason: "not_locked" } {
  return input.locked ? { ok: true } : { ok: false, reason: "not_locked" };
}

/** Validasi create inspeksi (§5): typeId + occurredAt wajib, status hanya draft, field managed ditolak. */
export function inspectionCreateIssues(body: Record<string, unknown>): string[] {
  const issues: string[] = [];
  if (typeof body.typeId !== "string" || body.typeId.trim() === "") issues.push("typeId");
  if (body.occurredAt === undefined || body.occurredAt === null || body.occurredAt === "") issues.push("occurredAt");
  if (body.status !== undefined && body.status !== "draft") issues.push("status");
  for (const field of INSPECTION_MANAGED_FIELDS) if (field in body) issues.push(field);
  return issues;
}
