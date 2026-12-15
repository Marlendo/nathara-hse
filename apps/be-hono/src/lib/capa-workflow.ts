/**
 * SA-HSE-0026 Step 3 — aturan murni workflow CAPA (tanpa DB).
 *
 * Matrix RESMI (from → to), 5 state × 5 state:
 *   open → in_progress → pending_verification → closed → open (buka lagi)
 *   open|in_progress|pending_verification → cancelled
 *   pending_verification → in_progress (D1 YA — kembalikan hasil pemeriksaan)
 * - Tepat 8 edge sah; `from === to` = no-op 200 idempotent tanpa audit
 *   (ditangani caller, BUKAN edge).
 * - 12 pasangan lain ilegal → 409 `invalid_transition` + `allowed`.
 * - Close wajib permission `ca.verify`; bila `verificationRequired=true`
 *   verifier wajib sesi dan verifier ≠ owner (D2).
 */
import { CA_STATUSES } from "../schemas/batch2";

export type CapaStatus = (typeof CA_STATUSES)[number];

/** Matrix resmi SA-0026 §2 + D1 (PM: pending_verification → in_progress sah). */
export const CAPA_TRANSITIONS: Record<CapaStatus, readonly CapaStatus[]> = {
  open: ["in_progress", "cancelled"],
  in_progress: ["pending_verification", "cancelled"],
  pending_verification: ["closed", "in_progress", "cancelled"],
  closed: ["open"],
  cancelled: [],
};

/** Field yang HANYA boleh diisi server (bukan body klien). */
export const CAPA_MANAGED_FIELDS = ["verifiedByTenantUserId", "verifiedAt", "closedAt"] as const;

export function isCapaStatus(value: string): value is CapaStatus {
  return (CA_STATUSES as readonly string[]).includes(value);
}

export function allowedCapaTransitions(from: string): readonly CapaStatus[] {
  return isCapaStatus(from) ? CAPA_TRANSITIONS[from] : [];
}

/** Referensi CAPA `CA-<tahun>-<8 hex>` (entropy = uuid acak; tanpa unique index). */
export function capaReference(now: Date, entropy: string): string {
  return `CA-${now.getFullYear()}-${entropy.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

export type CapaCloseCheck =
  | { ok: true }
  | { ok: false; reason: "verify_forbidden" | "verifier_required" | "verifier_is_owner" };

/** Syarat `pending_verification → closed` (§3). Urutan wajib. */
export function checkCapaClose(input: {
  hasVerifyPermission: boolean;
  verificationRequired: boolean;
  actorIsSession: boolean;
  actorTenantUserId: string | null;
  ownerTenantUserId: string | null;
}): CapaCloseCheck {
  if (!input.hasVerifyPermission) return { ok: false, reason: "verify_forbidden" };
  if (!input.verificationRequired) return { ok: true };
  if (!input.actorIsSession || !input.actorTenantUserId) {
    return { ok: false, reason: "verifier_required" };
  }
  if (input.ownerTenantUserId && input.ownerTenantUserId === input.actorTenantUserId) {
    return { ok: false, reason: "verifier_is_owner" };
  }
  return { ok: true };
}

/** Validasi create CAPA (§5): title wajib, status hanya open, field managed ditolak. */
export function capaCreateIssues(body: Record<string, unknown>): string[] {
  const issues: string[] = [];
  if (typeof body.title !== "string" || body.title.trim() === "") issues.push("title");
  if (body.status !== undefined && body.status !== "open") issues.push("status");
  for (const field of CAPA_MANAGED_FIELDS) if (field in body) issues.push(field);
  return issues;
}
