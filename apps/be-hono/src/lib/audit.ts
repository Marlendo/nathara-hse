/**
 * Audit ringan lapisan HTTP. TIDAK pernah mencatat token/code/verifier/
 * apikey/secret/email/state mentah. Audit login sukses/gagal ke DB (bila
 * tenant tersedia) menyusul di batch provisioning penuh.
 */
function safeCode(value: string): string {
  return /^[a-z0-9_.-]{1,64}$/i.test(value) ? value : "unknown";
}

export function auditReject(
  label: string,
  detail: { status?: number; reason?: string } = {},
): void {
  const parts = ["hse-api", "audit", `code=${safeCode(label)}`];
  if (Number.isInteger(detail.status)) parts.push(`status=${String(detail.status)}`);
  if (detail.reason) parts.push(`reason=${safeCode(detail.reason)}`);
  console.warn(`[${parts.join(" ")}]`);
}

export function auditSsoEvent(
  event: "sso.login.success" | "sso.login.denied",
  detail: { reason?: string } = {},
): void {
  const parts = ["hse-api", "sso-audit", `event=${safeCode(event)}`];
  if (detail.reason) parts.push(`reason=${safeCode(detail.reason)}`);
  console.log(`[${parts.join(" ")}]`);
}
