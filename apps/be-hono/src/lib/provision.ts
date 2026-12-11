/**
 * Auto-provision `users.supabase_sub` (unique+index, warisan 0106).
 * Prioritas: sub terikat → pakai; email terikat sub lain → TOLAK;
 * email bebas → tautkan sub sekali; tanpa baris → buat HANYA bila guard
 * admin/HSE lolos. NOL password (kolom account.password dihapus 0107).
 */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { users as usersTable } from "@beaconhs/db/schema";

/**
 * Jembatan tipe: `@beaconhs/db/schema` dikompilasi workspace dengan
 * drizzle-orm 0.45.2, sedangkan BE baru memin 0.45.4 (SA §12). Objek runtime
 * kompatibel patch-level; bridge eksplisit di sINI, TANPA menaikkan versi
 * app lama / mengubah root overrides.
 */
const users = usersTable as any;
import { HSE_REQUIRED_ROLE, HSE_REQUIRED_SCOPE } from "./config";
import { getAdminDb } from "./db";
import { auditSsoEvent } from "./audit";
import { normalizeEmail, SsoAccessDeniedError } from "./verify";

export class SsoEmailLinkRequiredError extends Error {
  constructor() {
    super("[sso] email belum terverifikasi untuk identitas ini. Hubungi admin HSE.");
    this.name = "SsoEmailLinkRequiredError";
  }
}

function isFallbackName(name: string | null | undefined): boolean {
  if (!name) return true;
  return /^Pengguna Nathara HSE/i.test(name.trim());
}

function deriveDisplayName(name: string | null | undefined, email: string): string {
  const trimmed = name?.trim();
  if (trimmed && !isFallbackName(trimmed)) return trimmed;
  const local = email.split("@")[0]?.trim();
  return local ? `Pengguna Nathara HSE (${local})` : "Pengguna Nathara HSE";
}

export type ProvisionInput = {
  sub: string;
  email: string;
  name?: string | null;
  role: string;
  scope: string;
};

export async function provisionUser(input: ProvisionInput): Promise<{ userId: string }> {
  if (!input.sub) throw new SsoAccessDeniedError("sub kosong");
  if (input.role !== HSE_REQUIRED_ROLE || input.scope !== HSE_REQUIRED_SCOPE) {
    auditSsoEvent("sso.login.denied", { reason: "role-scope" });
    throw new SsoAccessDeniedError("guard admin/HSE gagal");
  }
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
    auditSsoEvent("sso.login.success", { reason: "sub-bound" });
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
    auditSsoEvent("sso.login.success", { reason: byEmail.supabaseSub ? "email-bound" : "linked" });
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
  auditSsoEvent("sso.login.success", { reason: "auto-provision" });
  return { userId: created.id };
}
