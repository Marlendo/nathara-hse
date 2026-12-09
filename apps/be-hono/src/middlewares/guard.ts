/**
 * B2-2 — guard kanonis `role == 'admin' AND scope == 'HSE'` (SA-0012 §2).
 *
 * Dipasang SEBELUM `requirePrincipal` pada endpoint baru B2-2 supaya sesi
 * SSO yang valid tetapi bukan admin/HSE ditolak 403 JELAS + audit
 * `sso.login.denied` — bukan 401 generik. Tanpa sesi/kredensial tetap 401
 * jujur dari `requirePrincipal` (BUKAN redirect/404). Default-deny.
 */
import { createMiddleware } from "hono/factory";
import { auditSsoEvent } from "../lib/audit";
import { HSE_REQUIRED_ROLE, HSE_REQUIRED_SCOPE } from "../lib/config";
import { apiError } from "../lib/http";
import { readSsoSession } from "../lib/session";

export const denyNonHseSession = createMiddleware(async (c, next) => {
  const session = readSsoSession(c.req.header("cookie") ?? null);
  if (session && (session.role !== HSE_REQUIRED_ROLE || session.scope !== HSE_REQUIRED_SCOPE)) {
    auditSsoEvent("sso.login.denied", { reason: "role-scope" });
    return apiError(c, 403, "forbidden", "Akun Anda tidak memiliki akses HSE — hubungi admin.");
  }
  await next();
});
