/**
 * B2-8 — verify kompat (SA-HSE-0012 §5/§7.2).
 *
 * Verifikasi lama (token/PIN publik) DIMATIKAN — SSO adalah satu-satunya jalan
 * masuk. Stub 404 jujur, tanpa input kredensial, tanpa pengalihan login loop.
 */
import { Hono } from "hono";
import type { Context } from "hono";
import { auditGate } from "../lib/audit";
import { apiError } from "../lib/http";

export const verifyRoutes = new Hono();

function unavailable(c: Context, endpoint: string): Response {
  auditGate(endpoint, 404, "non-sso-disabled");
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  return apiError(c, 404, "not_found", "Verifikasi tidak tersedia. Masuk dengan Nathara SSO.");
}

verifyRoutes.get("/", (c) => unavailable(c, "verify"));
verifyRoutes.get("/person", (c) => unavailable(c, "verify.person"));
verifyRoutes.get("/:token", (c) => unavailable(c, "verify.token"));
