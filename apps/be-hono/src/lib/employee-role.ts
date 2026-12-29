/**
 * Resolver peran DISPLAY untuk `/v1/admin/employees` (TANPA efek otorisasi).
 *
 * Inventaris sumber di kode aktif + skema `hse` (2026-12-29):
 *  1. `tenant_users.role` — TIDAK ADA (kolom tidak ada di `core.ts` maupun
 *     information_schema `tenant_users`; admin-org.ts:10 menegaskan hal ini).
 *  2. `role_assignments` → `roles.key` — SATU-SATUNYA peran keanggotaan tenant
 *     yang tersimpan di DB; dipakai bila baris penugasan ada.
 *  3. `users.isSuperAdmin` — flag global (bukan per-tenant), fallback bila
 *     tidak ada penugasan.
 *  4. `null` → FE `employeeRoleLabel` memberi fallback "Anggota".
 *
 * Guard admin/HSE TIDAK memakai tabel lokal: `requireSso`/`requirePrincipal`
 * membaca klaim JWT (`role == 'admin' AND scope == 'HSE'`) dari cookie sesi
 * HMAC (`apps/be-hono/src/lib/session.ts`), yang tidak dipersistenkan per-user
 * di DB. Karena itu proyeksi ini tidak dapat mengetahui admin HSE dari klaim
 * sesi pengguna lain tanpa sumber tersimpan.
 */
export type RoleAssignmentRow = {
  tenantUserId: unknown;
  roleKey: unknown;
};

/** Pilih satu kunci peran per `tenant_user_id` (prioritas kunci admin, lalu alfabetis). */
export function indexRoleAssignments(rows: readonly RoleAssignmentRow[]): Map<string, string> {
  const sorted = [...rows].sort((a, b) => {
    const aAdmin = /admin/i.test(String(a.roleKey ?? "")) ? 0 : 1;
    const bAdmin = /admin/i.test(String(b.roleKey ?? "")) ? 0 : 1;
    return aAdmin - bAdmin || String(a.roleKey ?? "").localeCompare(String(b.roleKey ?? ""));
  });
  const index = new Map<string, string>();
  for (const item of sorted) {
    const id = String(item.tenantUserId ?? "");
    const key = String(item.roleKey ?? "").trim();
    if (id && key && !index.has(id)) index.set(id, key);
  }
  return index;
}

/** Prioritas: penugasan peran tenant → flag superadmin → null (FE: "Anggota"). */
export function resolveEmployeeRole(input: {
  assignedRole?: string | null;
  isSuperAdmin?: unknown;
}): string | null {
  const assigned = String(input.assignedRole ?? "").trim();
  if (assigned) return assigned;
  return input.isSuperAdmin ? "admin" : null;
}
