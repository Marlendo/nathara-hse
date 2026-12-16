/**
 * SA-HSE-0028 §5/§6 — auto-provision keanggotaan workspace non-admin (D-N2 B).
 *
 * Dipanggil dari `runSsoExchange` (`routes/auth.ts`) HANYA bila exchange SSO
 * sukses lewat jalur umum non-admin (`detect || generalPath`, `adminByClaim
 * === false`), SETELAH `users` diprovision dan SEBELUM cookie sesi dibuat.
 * Admin/HSE (guard A1 `admin`+`HSE`) tidak pernah sampai ke helper ini.
 *
 * Jaminan keras (SA §5.2–§5.10):
 * - Baris `tenant_users` existing (≥1) = STOP total: tidak insert/update/
 *   reactivate. `suspended`/`invited`/`removed_at` tetap nonaktif.
 * - Tenant: env `HSE_TENANT_SLUG` bila di-set (tepat 1 tenant aktif), else
 *   fallback tepat-1 tenant aktif. 0 atau 2+ = fail-closed tanpa insert.
 * - INSERT `ON CONFLICT (tenant_id,user_id) DO NOTHING RETURNING id`
 *   (unique index `tenant_users_tenant_user_ux`, `core.ts:196`) → race-safe.
 * - Audit DB `tenant.membership.auto_provisioned` HANYA bila INSERT terjadi
 *   (`RETURNING` non-kosong); skipped/fail cukup audit console (tanpa
 *   email/sub/token/klaim). `audit_log.tenant_id` NOT NULL.
 * - TIDAK ADA penulisan role/scope/`is_super_admin` apa pun; klaim `role`/
 *   `scope` tidak dibaca di sini dan tidak pernah auto-grant admin/HSE.
 *   Helper TIDAK PERNAH throw: kegagalan = `{status:"unmapped",
 *   reason:"insert-failed"}` → login tetap lanjut, FE menampilkan banner.
 * SA-HSE-0030: helper yang sama dipanggil endpoint ensure (`source:"ensure"`,
 * semantik STOP tidak berubah); skipped insert-failed membawa `errorCode`
 * SQLSTATE tersanitasi; production tanpa `SUPERADMIN_DATABASE_URL` fail-closed
 * `reason=admin-db-missing` tanpa query (return tetap `insert-failed`).
 */
import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  auditLog as auditLogTable,
  tenantUsers as tenantUsersTable,
  tenants as tenantsTable,
} from "@beaconhs/db/schema";
import { auditMembershipEvent } from "./audit";
import { getHseTenantSlug } from "./config";
import { getAdminDb, hasAdminDatabaseUrl } from "./db";

/**
 * Jembatan tipe (pola `provision.ts`): schema workspace drizzle 0.45.2 vs BE
 * 0.45.4 — objek runtime kompatibel patch-level.
 */
const tenantUsers = tenantUsersTable as any;
const tenants = tenantsTable as any;
const auditLog = auditLogTable as any;

export type TenantSource = "env" | "single" | "existing";

export type EnsureMembershipResult =
  | {
      status: "active";
      tenantUserId: string;
      tenantId: string;
      tenantSource: TenantSource;
    }
  | { status: "inactive"; tenantUserId: string }
  | {
      status: "unmapped";
      reason: "tenant-none" | "tenant-ambiguous" | "insert-failed";
    };

export type EnsureMembershipOptions = {
  source: "login" | "ensure";
  displayName?: string | null;
  /** Override slug untuk test; default = env `HSE_TENANT_SLUG`. */
  tenantSlug?: string;
};

type ResolvedTenant =
  | { tenantId: string; tenantSource: "env" | "single" }
  | { tenantId: null; reason: "tenant-none" | "tenant-ambiguous" };

/**
 * SA §5.3 — resolusi tenant default fail-closed. Slug env di-set → harus
 * tepat 1 tenant `active` dengan slug itu; tidak di-set → harus tepat 1
 * tenant `active`. 0 = `tenant-none`, >1 = `tenant-ambiguous`. Tanpa
 * tebakan baris pertama, tanpa hardcode id/slug.
 */
export async function resolveDefaultTenant(
  db: any,
  slug: string,
): Promise<ResolvedTenant> {
  const rows = slug
    ? await db
        .select({ id: tenants.id })
        .from(tenants)
        .where(and(eq(tenants.slug, slug), eq(tenants.status, "active")))
        .limit(2)
    : await db
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.status, "active"))
        .limit(2);
  if (rows.length === 1) {
    return {
      tenantId: String(rows[0]!.id),
      tenantSource: slug ? "env" : "single",
    };
  }
  return {
    tenantId: null,
    reason: rows.length === 0 ? "tenant-none" : "tenant-ambiguous",
  };
}

function skipped(reason: string, errorCode?: string): void {
  auditMembershipEvent(
    "tenant.membership.auto_provision_skipped",
    errorCode !== undefined ? { reason, errorCode } : { reason },
  );
}

/**
 * SA-HSE-0030 §8.1 — SQLSTATE tersanitasi dari error insert/lookup: terima
 * hanya `code` string 5 char `[0-9A-Z]`; selain itu `"unknown"`. `err.message`,
 * stack, query, parameter, dan PII TIDAK PERNAH diteruskan ke audit/log.
 */
function safeSqlState(err: unknown): string {
  const code = (err as { code?: unknown } | null | undefined)?.code;
  return typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : "unknown";
}

/**
 * SA §6.1 — pastikan user punya baris `tenant_users` aktif (bila belum punya
 * sama sekali). Lihat header modul untuk jaminan kerasnya. Tidak pernah
 * throw; kegagalan provisioning tidak menggagalkan login.
 */
export async function ensureTenantMembership(
  userId: string,
  opts: EnsureMembershipOptions,
): Promise<EnsureMembershipResult> {
  // SA-HSE-0030 §8.2 — production tanpa SUPERADMIN_DATABASE_URL: fail-closed
  // TANPA query (hindari fallback buta getAdminDb -> getDb FORCE RLS).
  // Kontrak return tetap insert-failed; endpoint ensure memetakannya ke 503.
  if (process.env.NODE_ENV === "production" && !hasAdminDatabaseUrl()) {
    skipped("admin-db-missing");
    return { status: "unmapped", reason: "insert-failed" };
  }
  try {
    const db: any = getAdminDb();

    // §5.2 — baris existing (≥1) = STOP total, tanpa update/reactivate.
    const existing = await db
      .select()
      .from(tenantUsers)
      .where(eq(tenantUsers.userId, userId))
      .limit(10);
    if (Array.isArray(existing) && existing.length > 0) {
      const active = (existing as any[]).find(
        (r) => r.status === "active" && !r.removedAt,
      );
      skipped("existing");
      if (active) {
        return {
          status: "active",
          tenantUserId: String(active.id),
          tenantId: String(active.tenantId),
          tenantSource: "existing",
        };
      }
      return { status: "inactive", tenantUserId: String(existing[0]!.id) };
    }

    // §5.3 — resolve tenant (env slug / tepat-satu aktif), fail-closed.
    const slug =
      opts.tenantSlug !== undefined
        ? opts.tenantSlug.trim()
        : getHseTenantSlug();
    const resolved = await resolveDefaultTenant(db, slug);
    if (resolved.tenantId === null) {
      skipped(resolved.reason);
      return { status: "unmapped", reason: resolved.reason };
    }

    const displayName = opts.displayName?.trim()
      ? opts.displayName.trim().slice(0, 200)
      : null;

    // §5.6 — race-safe: unique index (tenant_id,user_id) + DO NOTHING.
    const [inserted] = await db
      .insert(tenantUsers)
      .values({
        id: randomUUID(),
        tenantId: resolved.tenantId,
        userId,
        displayName,
        status: "active",
        joinedAt: new Date(),
      })
      .onConflictDoNothing({
        target: [tenantUsers.tenantId, tenantUsers.userId],
      })
      .returning({ id: tenantUsers.id });

    if (!inserted) {
      // Race / login paralel: baris sudah ada → pakai apa adanya, TANPA
      // audit create kedua (SA §5.6).
      const [row] = await db
        .select()
        .from(tenantUsers)
        .where(
          and(
            eq(tenantUsers.tenantId, resolved.tenantId),
            eq(tenantUsers.userId, userId),
          ),
        )
        .limit(1);
      skipped("existing");
      if (!row) return { status: "unmapped", reason: "insert-failed" };
      if (row.status === "active" && !row.removedAt) {
        return {
          status: "active",
          tenantUserId: String(row.id),
          tenantId: resolved.tenantId,
          tenantSource: resolved.tenantSource,
        };
      }
      return { status: "inactive", tenantUserId: String(row.id) };
    }

    // §5.8 — audit DB HANYA bila insert terjadi. Gagal audit DB tidak
    // menggagalkan login (audit console di bawah tetap tercatat).
    try {
      await db.insert(auditLog).values({
        tenantId: resolved.tenantId,
        actorUserId: userId,
        entityType: "tenant_user",
        entityId: String(inserted.id),
        action: "tenant.membership.auto_provisioned",
        summary: "Tenant membership auto-provisioned at login",
        metadata: {
          userId,
          source: opts.source,
          tenantSource: resolved.tenantSource,
        },
      });
    } catch {
      // sengaja: login tidak boleh gagal karena audit (§5.1)
    }
    auditMembershipEvent("tenant.membership.auto_provisioned", {
      tenantSource: resolved.tenantSource,
    });
    return {
      status: "active",
      tenantUserId: String(inserted.id),
      tenantId: resolved.tenantId,
      tenantSource: resolved.tenantSource,
    };
  } catch (err) {
    // §5.1 — kegagalan provisi TIDAK menggagalkan login; FE menampilkan banner.
    // SA-HSE-0030 §8.1 — audit skipped membawa errorCode SQLSTATE tersanitasi.
    skipped("insert-failed", safeSqlState(err));
    return { status: "unmapped", reason: "insert-failed" };
  }
}
