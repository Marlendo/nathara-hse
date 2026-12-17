/**
 * SA-HSE-0025 Step 2 — aturan murni workflow HIRA (tanpa DB).
 *
 * Matrix `reviewStatus` resmi: `pending | approved | rejected`; semua
 * transisi antar-status sah KECUALI `→ approved` yang wajib tanda tangan
 * lengkap (frozen + roster > 0 + semua signed). `from === to` = no-op
 * 200 idempotent tanpa audit (ditangani caller, BUKAN syarat approve).
 * Penolakan approve satu-satunya: 409 `signatures_incomplete`.
 */
import { HAZID_REVIEW_STATUSES } from "../schemas/batch2";

export type HazidReviewStatus = (typeof HAZID_REVIEW_STATUSES)[number];
export const MAX_SIGNING_CREW = 250;

/** Field yang hanya boleh ditulis server — PATCH klien atas field ini → 400. */
export const HAZID_MANAGED_FIELDS = [
  "signingRevision",
  "signingFrozenAt",
  // SA-0033 P1 (D33-1=A): Draft = in_progress. Hanya transisi server yang
  // boleh menulisnya (submit/freeze/revisi); PATCH klien → 400.
  "inProgress",
  "lockedAt",
  "lockedByTenantUserId",
  "reviewedAt",
  "reviewedByTenantUserId",
] as const;

export type ApproveProgress = { frozen: boolean; crewTotal: number; signed: number };
export type ApproveCheck =
  | { ok: true }
  | { ok: false; reason: "not_frozen" | "no_crew" | "unsigned"; crewTotal: number; signed: number };

export function checkApprove(progress: ApproveProgress): ApproveCheck {
  if (!progress.frozen) {
    return { ok: false, reason: "not_frozen", crewTotal: progress.crewTotal, signed: progress.signed };
  }
  if (progress.crewTotal <= 0) {
    return { ok: false, reason: "no_crew", crewTotal: 0, signed: progress.signed };
  }
  if (progress.signed < progress.crewTotal) {
    return { ok: false, reason: "unsigned", crewTotal: progress.crewTotal, signed: progress.signed };
  }
  return { ok: true };
}

export function isHazidReviewStatus(value: string): value is HazidReviewStatus {
  return (HAZID_REVIEW_STATUSES as readonly string[]).includes(value);
}

/**
 * SA-HSE-0033 P2 — referensi HIRA dibuat SERVER `HAZ-<tahun>-<8 hex>`
 * (pola sama `incidentReference`, `incident-workflow.ts:36`). `reference`
 * dari klien tidak pernah dipercaya (field server-managed).
 */
export function hazidReference(now: Date, entropy: string): string {
  return `HAZ-${now.getFullYear()}-${entropy.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}
