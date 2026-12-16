/**
 * SA-HSE-0029 §6 — skema body strict endpoint admin Organisasi + Karyawan.
 *
 * Semua object `strictObject`: field asing (`tenantId`, `role`,
 * `isSuperAdmin`, `status` pada create member selain enum sah, `slug` pada
 * PATCH tenant) ditolak 400 `invalid_request`. Tenant hanya boleh datang
 * dari URL path yang sudah divalidasi UUID — tidak pernah dari body/query
 * mutasi. NOL dependency baru (zod sudah ada).
 */
import { z } from "zod";

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const MEMBER_STATUSES = ["active", "invited", "suspended"] as const;
export const TENANT_STATUSES = ["active", "suspended", "archived"] as const;
/** Label turunan §5.1 untuk filter daftar (removed menang atas status mentah). */
export const DERIVED_STATUSES = [
  "active",
  "invited",
  "suspended",
  "removed",
  "none",
] as const;

export type DerivedStatus = (typeof DERIVED_STATUSES)[number];
export type MemberStatus = (typeof MEMBER_STATUSES)[number];
export type TenantStatusValue = (typeof TENANT_STATUSES)[number];

/** E3 — buat organisasi pertama (single-org, D-ORG-2). */
export const createTenantBody = z.strictObject({
  name: z.string().trim().min(1).max(120),
  slug: z
    .string()
    .trim()
    .min(3)
    .max(63)
    .regex(SLUG_RE)
    .optional(),
  addSelf: z.boolean().optional().default(true),
});
export type CreateTenantBody = z.infer<typeof createTenantBody>;

/** E4 — ubah nama/status; `slug` immutable (D-ORG-3) → strict menolaknya 400. */
export const patchTenantBody = z
  .strictObject({
    name: z.string().trim().min(1).max(120).optional(),
    status: z.enum(TENANT_STATUSES).optional(),
  })
  .refine((v) => v.name !== undefined || v.status !== undefined, {
    message: "Minimal satu field (name/status)",
  });
export type PatchTenantBody = z.infer<typeof patchTenantBody>;

/** E6 — tambah anggota dari user terdaftar; default `active` (D-ORG-1 = A). */
export const addMemberBody = z.strictObject({
  userId: z.string().trim().min(1).max(200),
  status: z.enum(["active", "invited"]).optional().default("active"),
});
export type AddMemberBody = z.infer<typeof addMemberBody>;

/** E7 — ubah status anggota (bukan hapus; hapus = E8 soft remove). */
export const patchMemberBody = z.strictObject({
  status: z.enum(MEMBER_STATUSES),
});
export type PatchMemberBody = z.infer<typeof patchMemberBody>;
