/**
 * Provisioning identitas `users.supabase_sub` (unique+index, warisan 0106).
 * Prioritas: sub terikat → pakai; email terikat sub lain → TOLAK;
 * email bebas → tautkan sub sekali; tanpa baris → buat HANYA bila guard
 * admin/HSE lolos. NOL password (kolom account.password dihapus 0107).
 */
import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { tenantUsers as tenantUsersTable, users as usersTable } from "@beaconhs/db/schema";

/**
 * Jembatan tipe: `@beaconhs/db/schema` dikompilasi workspace dengan
 * drizzle-orm 0.45.2, sedangkan BE baru memin 0.45.4 (SA §12). Objek runtime
 * kompatibel patch-level; bridge eksplisit di sINI, TANPA menaikkan versi
 * app lama / mengubah root overrides.
 */
const users = usersTable as any;
const tenantUsers = tenantUsersTable as any;
import { HSE_REQUIRED_ROLE, HSE_REQUIRED_SCOPE } from "./config";
import { getAdminDb } from "./db";
import { auditSsoEvent } from "./audit";
import { normalizeEmail, SsoAccessDeniedError } from "./verify";
import { isGenericEmployeeName, resolveEmployeeName } from "./employee-display";
import { employeeDisplayRoleFromClaims } from "./employee-role";

export class SsoEmailLinkRequiredError extends Error {
  constructor() {
    super("[sso] email belum terverifikasi untuk identitas ini. Hubungi admin HSE.");
    this.name = "SsoEmailLinkRequiredError";
  }
}

const isFallbackName = isGenericEmployeeName;

/** Generator nama: nama asli saja, atau lokal-part email (tanpa prefiks generik). */
function deriveDisplayName(name: string | null | undefined, email: string): string {
  return resolveEmployeeName(name, email);
}

export type ProvisionInput = {
  sub: string;
  email: string;
  name?: string | null;
  role: string;
  scope: string;
};

export type ProvisionBranch = "admin-login" | "general-login";

/**
 * Identitas fail-closed + lookup/link `supabaseSub` — dipakai KEDUA cabang.
 * NOL guard role/scope di sini (milik `provisionUser` A1), NOL tulis
 * `isSuperAdmin` ke baris existing, NOL kolom role (skema tidak punya).
 */
async function provisionIdentity(
  input: ProvisionInput,
  loginReason: ProvisionBranch,
): Promise<{ userId: string }> {
  if (!input.sub) throw new SsoAccessDeniedError("sub kosong");
  // Fail-closed: trim + lowercase + format sederhana. Email kosong ATAU
  // format tak valid → SsoEmailLinkRequiredError → 403 reason=email-missing
  // (routes/auth.ts), TANPA nilai email masuk log.
  const email = normalizeEmail(input.email);
  if (!email) throw new SsoEmailLinkRequiredError();

  const db = getAdminDb();
  const [bySub] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.supabaseSub, input.sub))
    .limit(1);
  if (bySub) {
    auditSsoEvent("sso.login.success", { reason: loginReason });
    return { userId: bySub.id };
  }

  const [byEmail] = await db
    .select({ id: users.id, name: users.name, supabaseSub: users.supabaseSub })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  if (byEmail) {
    if (byEmail.supabaseSub && byEmail.supabaseSub !== input.sub) {
      auditSsoEvent("sso.login.denied", { reason: "email-bound-other-sub" });
      throw new SsoAccessDeniedError("email terikat identitas SSO lain");
    }
    if (!byEmail.supabaseSub) {
      await db
        .update(users)
        .set({ supabaseSub: input.sub, emailVerified: true, updatedAt: new Date() })
        .where(eq(users.id, byEmail.id));
    }
    // SIMRS-0017: perbaiki nama HANYA bila masih fallback/kosong.
    if (isFallbackName(byEmail.name)) {
      const nextName = deriveDisplayName(input.name, email);
      if (!isFallbackName(nextName)) {
        await db
          .update(users)
          .set({ name: nextName, updatedAt: new Date() })
          .where(eq(users.id, byEmail.id));
      }
    }
    auditSsoEvent("sso.login.success", { reason: loginReason });
    return { userId: byEmail.id };
  }

  const [created] = await db
    .insert(users)
    .values({
      id: randomUUID(),
      email,
      emailVerified: true,
      name: deriveDisplayName(input.name, email),
      supabaseSub: input.sub,
      isSuperAdmin: false,
    })
    .returning({ id: users.id });
  if (!created) throw new SsoAccessDeniedError("provisioning gagal");
  auditSsoEvent("sso.login.success", { reason: loginReason });
  return { userId: created.id };
}

/** A1 — guard admin/HSE exact TIDAK berubah (warisan 0011/0014). */
export async function provisionUser(input: ProvisionInput): Promise<{ userId: string }> {
  if (!input.sub) throw new SsoAccessDeniedError("sub kosong");
  if (input.role !== HSE_REQUIRED_ROLE || input.scope !== HSE_REQUIRED_SCOPE) {
    auditSsoEvent("sso.login.denied", { reason: "role-scope" });
    throw new SsoAccessDeniedError("guard admin/HSE gagal");
  }
  return provisionIdentity(input, "admin-login");
}

/**
 * SA-HSE-0016 §5e — G1 umum: SENGAJA tanpa guard role/scope. Identitas
 * fail-closed sama; hanya taut/link `supabaseSub` + `emailVerified` +
 * nama-fallback, insert baru `isSuperAdmin:false`, TANPA upgrade hak.
 */
export async function provisionGeneralUser(input: ProvisionInput): Promise<{ userId: string }> {
  return provisionIdentity(input, "general-login");
}

/**
 * SA-HSE-0039 §2.3 — sync DISPLAY-ONLY `tenant_users.display_role` dari klaim
 * SSO terverifikasi hasil provision. Tepat satu UPDATE per `user_id` dengan
 * `removed_at IS NULL`, overwrite tiap login (upgrade & downgrade). NOL INSERT:
 * user tanpa keanggotaan = 0 baris, sukses diam (manual-only SA-0031 utuh).
 * TIDAK mengubah status keanggotaan; TIDAK ada efek otorisasi (JWT otoritatif).
 * Dipanggil fail-soft dari `runSsoExchange` — kontrak `provisionIdentity` utuh.
 */
export async function syncEmployeeDisplayRole(
  userId: string,
  claims: { role: string; scope: string },
): Promise<void> {
  const displayRole = employeeDisplayRoleFromClaims(claims);
  await getAdminDb()
    .update(tenantUsers)
    .set({ displayRole, updatedAt: new Date() })
    .where(and(eq(tenantUsers.userId, userId), isNull(tenantUsers.removedAt)));
}
