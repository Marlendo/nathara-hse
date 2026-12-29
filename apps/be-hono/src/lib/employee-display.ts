/**
 * Resolver nama tampilan karyawan (BE — proyeksi + provisioning).
 *
 * Aturan tunggal (human 2026-12-29):
 *  - nama asli bermakna → tampilkan nama saja, tanpa sufiks "(username)";
 *  - nama kosong / generik "Pengguna Nathara HSE (...)" → lokal-part email
 *    apa adanya (sebelum "@");
 *  - lokal-part kosong → "Tidak diketahui".
 *
 * Dipakai di `provision.ts` (generator saat login) dan `admin-org.ts`
 * (proyeksi `/v1/admin/employees`), tanpa migrasi / update massal DB.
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

/** Satu pintu resolver nama: `name` utama, `fallbackName` opsional (displayName). */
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
