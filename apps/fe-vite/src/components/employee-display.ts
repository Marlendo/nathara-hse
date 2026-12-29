/**
 * Resolver nama tampilan karyawan (FE — cadangan defensif; proyeksi BE
 * `apps/be-hono/src/lib/admin-org.ts` sudah menghasilkan nama bersih).
 *
 * Aturan sama dengan BE: nama asli saja (tanpa sufiks "(username)"),
 * nama generik/kosong → lokal-part email, lokal-part kosong → "Tidak diketahui".
 */
const GENERIC_PREFIX = /^pengguna nathara hse(?:\s|$)/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const UNKNOWN_EMPLOYEE_NAME = "Tidak diketahui";

export function emailLocalPart(email: string | null | undefined): string {
  return String(email ?? "")
    .split("@")[0]
    ?.trim() ?? "";
}

export function isGenericEmployeeName(name: string | null | undefined): boolean {
  const trimmed = String(name ?? "").trim();
  if (!trimmed || GENERIC_PREFIX.test(trimmed)) return true;
  if (trimmed === "SSO User" || UUID_RE.test(trimmed)) return true;
  if (trimmed.includes("@")) return true;
  return false;
}

function stripUsernameSuffix(name: string, email: string | null | undefined): string {
  const local = emailLocalPart(email);
  if (!local) return name;
  const escaped = local.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const suffix = new RegExp(`\\s*\\(${escaped}\\)\\s*$`, "i");
  return name.replace(suffix, "").trim() || name;
}

export function resolveEmployeeName(
  name: string | null | undefined,
  email: string | null | undefined,
  fallbackName?: string | null,
): string {
  const primary = String(name ?? "").trim();
  if (!isGenericEmployeeName(primary)) return stripUsernameSuffix(primary, email);
  const secondary = String(fallbackName ?? "").trim();
  if (!isGenericEmployeeName(secondary)) return stripUsernameSuffix(secondary, email);
  return emailLocalPart(email) || UNKNOWN_EMPLOYEE_NAME;
}
