/**
 * CSRF untuk POST /v1/*: Origin/Referer harus sama-origin dengan basis publik
 * env-driven + cookie SameSite=Lax. Tanpa token CSRF ganda di FE (PKCE di BE).
 */
import { createMiddleware } from "hono/factory";
import { auditReject } from "../lib/audit";
import { appBase } from "../lib/config";
import { errorResponse } from "../lib/errors";

function matches(raw: string | undefined, host: string): boolean {
  if (!raw) return true; // klien non-browser (curl) — dicatat di laporan smoke
  try {
    return new URL(raw).host.toLowerCase() === host;
  } catch {
    return false;
  }
}

export const csrfGuard = createMiddleware(async (c, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(c.req.method)) return next();
  let host = "";
  try {
    host = new URL(appBase()).host.toLowerCase();
  } catch {
    host = "";
  }
  if (!host || !matches(c.req.header("origin"), host) || !matches(c.req.header("referer"), host)) {
    auditReject("csrf", { reason: "origin-mismatch" });
    return errorResponse(c, 403, "csrf", "Origin/Referer tidak diizinkan.");
  }
  await next();
});
