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

/**
 * B2-5 — audit ekspor/unduh (kontrak lama `action: 'export'`). Hanya
 * menerima label/id yang sudah disanitasi — TIDAK ada filename/token/secret
 * atau isi dokumen yang masuk log.
 */
export function auditDocumentExport(action: "master" | "version", id: string, versionId?: string): void {
  const safeId = /^[A-Za-z0-9-]{1,64}$/.test(id) ? id : "unknown";
  const safeVersion = versionId && /^[A-Za-z0-9-]{1,64}$/.test(versionId) ? versionId : null;
  const parts = [
    "hse-api",
    "audit",
    "entity=document",
    `action=export-${safeCode(action)}`,
    `id=${safeId}`,
  ];
  if (safeVersion) parts.push(`version=${safeVersion}`);
  console.log(`[${parts.join(" ")}]`);
}

/**
 * B2-6 — audit ekspor massal (kontrak `action: 'export'` lama). Hanya
 * keluarga ekspor + id yang sudah divalidasi uuid; TIDAK ada filename,
 * query filter, token, secret, atau isi dokumen yang dicatat.
 */
export function auditExport(
  family: string,
  detail: { id?: string; format?: string; count?: number } = {},
): void {
  const parts = [
    "hse-api",
    "audit",
    "action=export",
    `family=${safeCode(family)}`,
  ];
  if (detail.id && /^[A-Za-z0-9-]{1,64}$/.test(detail.id)) parts.push(`id=${detail.id}`);
  if (detail.format) parts.push(`format=${safeCode(detail.format)}`);
  if (Number.isInteger(detail.count)) parts.push(`count=${String(detail.count)}`);
  console.log(`[${parts.join(" ")}]`);
}

/**
 * B2-7 — audit gate AI/apps (chat, journals/ai, feedback/turn, draft/fill).
 * Hanya nama endpoint/status/alasan yang sudah disanitasi; TIDAK ada prompt,
 * conversation id, email, token, atau isi body yang masuk log.
 */
export function auditGate(
  endpoint: string,
  status: number,
  reason: string,
): void {
  const parts = [
    "hse-api",
    "audit",
    "action=feature-gate",
    `endpoint=${safeCode(endpoint)}`,
    `status=${String(status)}`,
    `reason=${safeCode(reason)}`,
  ];
  console.log(`[${parts.join(" ")}]`);
}

export function auditSsoEvent(
  event: "sso.login.success" | "sso.login.denied",
  detail: { reason?: string } = {},
): void {
  const parts = ["hse-api", "sso-audit", `event=${safeCode(event)}`];
  if (detail.reason) parts.push(`reason=${safeCode(detail.reason)}`);
  console.log(`[${parts.join(" ")}]`);
}

/**
 * SA-HSE-0028 §5.8 — audit console auto-provision keanggotaan workspace.
 * Hanya label event + reason/tenantSource tersanitasi; TANPA userId/email/sub/
 * token/ klaim. Baris audit DB (`tenant.membership.auto_provisioned`) ditulis
 * helper HANYA bila INSERT benar-benar terjadi (tenant_id NOT NULL terpenuhi);
 * kasus skipped tanpa tenant yang diketahui cukup tercatat di sini.
 */
export function auditMembershipEvent(
  event:
    | "tenant.membership.auto_provisioned"
    | "tenant.membership.auto_provision_skipped",
  detail: { reason?: string; tenantSource?: string; errorCode?: string } = {},
): void {
  const parts = ["hse-api", "audit", `event=${safeCode(event)}`];
  if (detail.reason) parts.push(`reason=${safeCode(detail.reason)}`);
  if (detail.tenantSource) parts.push(`tenantSource=${safeCode(detail.tenantSource)}`);
  // SA-HSE-0030 §8.1 — hanya SQLSTATE 5 char; selain itu "unknown". TIDAK
  // PERNAH mencetak err.message/stack/query/parameter mentah.
  if (detail.errorCode !== undefined) {
    const errorCode = /^[0-9A-Z]{5}$/.test(detail.errorCode) ? detail.errorCode : "unknown";
    parts.push(`errorCode=${errorCode}`);
  }
  console.log(`[${parts.join(" ")}]`);
}
