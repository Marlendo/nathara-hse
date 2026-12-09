/**
 * Guard SEJATI (default-deny): `role == 'admin' AND scope == 'HSE'` exact.
 * Sesi dibaca dari cookie `hse-session` bertanda tangan HMAC. FE tidak
 * pernah dipercaya untuk mengambil keputusan autorisasi.
 */
import { createMiddleware } from "hono/factory";
import { auditReject } from "../lib/audit";
import { HSE_REQUIRED_ROLE, HSE_REQUIRED_SCOPE } from "../lib/config";
import { errorResponse } from "../lib/errors";
import { readSsoSession, type SsoSession } from "../lib/session";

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
