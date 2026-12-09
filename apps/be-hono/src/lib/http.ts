/** B2-1 — header HTTP seragam untuk semua endpoint `/v1/*` (kontrak lama). */
import { randomUUID } from "node:crypto";
import type { Context } from "hono";
import { errorResponse, type ErrorStatus } from "./errors";
import type { Principal } from "./principal";

export function apiHeaders(c: Context, principal: Principal, extra: Record<string, string> = {}) {
  c.header("Cache-Control", "no-store");
  c.header("Vary", "Authorization");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Request-ID", randomUUID());
  for (const [key, value] of Object.entries(principal.rateLimitHeaders)) c.header(key, value);
  for (const [key, value] of Object.entries(extra)) c.header(key, value);
}

/** Error envelope seragam: { error: { code, message, details? } }. */
export function apiError(
  c: Context,
  status: ErrorStatus,
  code: string,
  message: string,
  details?: unknown,
) {
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  return errorResponse(c, status, code, message, details);
}
