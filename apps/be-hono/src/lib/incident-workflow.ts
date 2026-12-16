/**
 * SA-HSE-0024 Step 1 — state machine status insiden (murni, tanpa DB).
 *
 * Matrix RESMI (from → to), 5 edge sah:
 *   reported → under_investigation → pending_review → closed → reopened
 *   → under_investigation.
 * - `to === from` = no-op 200 idempotent (ditangani route, BUKAN edge).
 * - 15 pasangan lain = ilegal → 409 `invalid_transition`.
 * - Default D1: `pending_review → under_investigation` TIDAK diizinkan
 *   sampai PM/human menyetujui (SA §11).
 */
import { INCIDENT_STATUSES } from "../schemas/batch2";

export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];

export const INCIDENT_TRANSITIONS: Record<IncidentStatus, readonly IncidentStatus[]> = {
  reported: ["under_investigation"],
  under_investigation: ["pending_review"],
  pending_review: ["closed"],
  closed: ["reopened"],
  reopened: ["under_investigation"],
};

export function isIncidentStatus(value: string): value is IncidentStatus {
  return (INCIDENT_STATUSES as readonly string[]).includes(value);
}

export function allowedIncidentTransitions(from: string): readonly IncidentStatus[] {
  return isIncidentStatus(from) ? INCIDENT_TRANSITIONS[from] : [];
}

/**
 * SA-HSE-0027 P1-NA-2 / D-N7 A — referensi insiden dibuat server
 * `INC-<tahun>-<8 hex>` (pola sama seperti `capaReference` SA-0026).
 */
export function incidentReference(now: Date, entropy: string): string {
  return `INC-${now.getFullYear()}-${entropy.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}
