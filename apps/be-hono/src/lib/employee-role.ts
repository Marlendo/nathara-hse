/**
 * Resolver peran DISPLAY untuk `/v1/admin/employees` (TANPA efek otorisasi).
 *
 * Inventaris sumber di kode aktif + skema `hse` (2026-12-29, SA-HSE-0039):
 *  1. `tenant_users.display_role` — label DISPLAY-ONLY yang disync dari klaim
 *     SSO terverifikasi saat login (`syncEmployeeDisplayRole` di `provision.ts`);
 *     menang atas semua sumber lama bila terisi.
 *  2. `role_assignments` → `roles.key` — peran keanggotaan tenant warisan;
 *     dipakai bila `display_role` NULL (baris lama belum login ulang).
 *  3. `users.isSuperAdmin` — flag global (bukan per-tenant), fallback lama.
 *  4. `null` → FE `employeeRoleLabel` memberi fallback "Anggota".
 *
 * Guard admin/HSE TIDAK memakai tabel lokal: `requireSso`/`requirePrincipal`
 * membaca klaim JWT (`role == 'admin' AND scope == 'HSE'`) dari cookie sesi
 * HMAC (`apps/be-hono/src/lib/session.ts`), yang tidak dipersistenkan per-user
 * di DB. Nilai `display_role` DILARANG dibaca file guard mana pun.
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

/**
 * SA-0039 §2.2 — mapping kanonis klaim terverifikasi → label display.
 * Predikat exact sejajar guard (`provision.ts`, `middlewares/auth.ts`):
 * TIDAK tokenisasi ulang, TIDAK case-insensitive, TIDAK substring.
 */
export function employeeDisplayRoleFromClaims(input: {
  role: string;
  scope: string;
}): "admin" | "member" {
  return input.role === "admin" && input.scope === "HSE" ? "admin" : "member";
}

/**
 * Prioritas SA-0039 §2.5: display_role (klaim login terakhir) → penugasan
 * peran tenant → flag superadmin → null (FE: "Anggota").
 */
export function resolveEmployeeRole(input: {
  displayRole?: string | null;
  assignedRole?: string | null;
  isSuperAdmin?: unknown;
}): string | null {
  const display = String(input.displayRole ?? "").trim();
  if (display) return display;
  const assigned = String(input.assignedRole ?? "").trim();
  if (assigned) return assigned;
  return input.isSuperAdmin ? "admin" : null;
}
