/**
 * Pelapor insiden — FIELD ADITIF READ-ONLY untuk response DETAIL saja.
 *
 * Sumber: `incidents.reportedByTenantUserId` → `tenant_users` (id, tenant dari
 * sesi/prinsipal) → `user` (nama/email). Hanya `displayName`/`name`/`email`
 * yang diproyeksikan; `supabase_sub`, token, cookie, dan secret TIDAK pernah
 * masuk object yang dikembalikan (lihat `projectReporterView`).
 *
 * Query SELALU di dalam konteks tenant yang sama dengan query detail
 * (`withTenantDb` → GUC `app.tenant_id` transaksi-lokal) + predikat eksplisit
 * `tenant_users.tenant_id = tenantId`. Guard/auth/RLS tidak diubah.
 *
 * NOL perubahan skema/endpoint/migrasi. NOL dependency baru.
 */
import { and, eq } from "drizzle-orm";
import { tenantUsers as tenantUsersTable, users as usersTable } from "@beaconhs/db/schema";
import { withTenantDb } from "./db";
import { tenantIdFor, type Principal } from "./principal";

// Jembatan tipe seperti modul lain di BE (schema workspace 0.45.2 vs BE 0.45.4).
const tenantUsers = tenantUsersTable as any;
const users = usersTable as any;

export type ReporterView = {
  reportedByName: string | null;
  reportedByEmail: string | null;
};

function cleaned(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export function emptyReporterView(): ReporterView {
  return { reportedByName: null, reportedByEmail: null };
}

/** Proyeksi murni — allowlist field, bukan `safeRow` mentah. */
export function projectReporterView(row: unknown): ReporterView {
  const source = (row && typeof row === "object" ? row : {}) as Record<string, unknown>;
  return {
    reportedByName: cleaned(source.displayName) ?? cleaned(source.name) ?? null,
    reportedByEmail: cleaned(source.email) ?? null,
  };
}

/**
 * Satu query di `tx` yang SUDAH ber-GUC tenant. Inner join memastikan baris
 * tenant_users dan user masih ada; bila tidak, tampilan memakai fallback FE.
 * Fail-soft: kegagalan lookup tidak pernah mengubah status response detail.
 */
export async function reporterViewInTx(
  tx: any,
  tenantId: string,
  reportedByTenantUserId: unknown,
): Promise<ReporterView> {
  if (typeof reportedByTenantUserId !== "string" || reportedByTenantUserId === "") {
    return emptyReporterView();
  }
  try {
    const rows = await tx
      .select({
        displayName: tenantUsers.displayName,
        name: users.name,
        email: users.email,
      })
      .from(tenantUsers)
      .innerJoin(users, eq(users.id, tenantUsers.userId))
      .where(
        and(eq(tenantUsers.tenantId, tenantId), eq(tenantUsers.id, reportedByTenantUserId)),
      )
      .limit(1);
    return projectReporterView(rows[0]);
  } catch {
    // Additive/display-only — jangan menggagalkan endpointdetail karena ini.
    return emptyReporterView();
  }
}

/** Jalur A1 (`/v1/incidents/:id`): tenant dari prinsipal, bukan dari klien. */
export async function attachIncidentReporter<T extends Record<string, unknown>>(
  principal: Principal,
  row: T,
): Promise<T & ReporterView> {
  const tenantId = await tenantIdFor(principal);
  if (!tenantId) return { ...row, ...emptyReporterView() };
  const view = await withTenantDb(tenantId, (tx) =>
    reporterViewInTx(tx, tenantId, row.reportedByTenantUserId),
  );
  return { ...row, ...view };
}
