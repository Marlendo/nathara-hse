/**
 * Guard SEJATI (default-deny): A1 `role == 'admin' AND scope == 'HSE'` exact;
 * G1 umum = sesi + sub + email asli, TANPA role/scope (SA-HSE-0016 §1).
 * Sesi dibaca dari cookie `hse-session` bertanda tangan HMAC. FE tidak
 * pernah dipercaya untuk mengambil keputusan autorisasi.
 */
import { createMiddleware } from "hono/factory";
import { auditReject } from "../lib/audit";
import { HSE_REQUIRED_ROLE, HSE_REQUIRED_SCOPE } from "../lib/config";
import { errorResponse } from "../lib/errors";
import { readSsoSession, type SsoSession } from "../lib/session";
import { normalizeEmail } from "../lib/verify";

export type AuthEnv = { Variables: { session: SsoSession } };

function readSession(header: string | null): SsoSession | null {
  try {
    return readSsoSession(header);
  } catch {
    return null;
  }
}

export const requireSso = createMiddleware<AuthEnv>(async (c, next) => {
  const session = readSession(c.req.header("cookie") ?? null);
  if (!session) {
    return errorResponse(c, 401, "unauthorized", "Sesi tidak ditemukan. Masuk dengan SSO Nathara.");
  }
  if (session.role !== HSE_REQUIRED_ROLE || session.scope !== HSE_REQUIRED_SCOPE) {
    auditReject("role-scope", { reason: "session-guard" });
    return errorResponse(c, 403, "forbidden", "Akun Anda tidak memiliki akses HSE — hubungi admin.");
  }
  c.set("session", session);
  await next();
});

export type IdentityProblem = "sub-missing" | "email-missing" | null;

/** Dipakai requireGeneralSession DAN requireGeneralPrincipal — satu definisi. */
export function generalIdentityProblem(session: SsoSession): IdentityProblem {
  if (!session.supabaseSub) return "sub-missing";
  if (!normalizeEmail(session.email)) return "email-missing";
  return null;
}

function identityForbidden(c: Parameters<typeof errorResponse>[0], reason: Exclude<IdentityProblem, null>) {
  auditReject("identity", { reason });
  return errorResponse(
    c,
    403,
    "forbidden",
    reason === "email-missing"
      ? "Lengkapi email SSO Anda untuk melanjutkan."
      : "Identitas SSO tidak lengkap. Masuk kembali dengan Nathara SSO.",
    { reason },
  );
}

/**
 * Lapis G1 — sesi HMAC valid + `sub` + email asli. SENGAJA TIDAK memanggil
 * `requireSso`/`isAdmin`: user SSO non-HSE lolos; cookie rusak/expired → 401.
 */
export const requireGeneralSession = createMiddleware<AuthEnv>(async (c, next) => {
  const session = readSession(c.req.header("cookie") ?? null);
  if (!session) {
    return errorResponse(c, 401, "unauthorized", "Sesi tidak ditemukan. Masuk dengan SSO Nathara.");
  }
  const problem = generalIdentityProblem(session);
  if (problem) return identityForbidden(c, problem);
  c.set("session", session);
  await next();
});
