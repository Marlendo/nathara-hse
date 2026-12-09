/**
 * B2-8 — invite/accept kompat (SA-HSE-0012 §5/§7.2).
 *
 * Undangan lama berbasis grant token + magic-link DIMATIKAN. Tidak ada jalur
 * PIN/password/verifikasi lokal yang dibawa ke app baru. Semua akses pakai SSO;
 * stub menjawab 404 jujur + audit feature-gate (BUKAN redirect login loop).
 */
import { Hono } from "hono";
import type { Context } from "hono";
import { auditGate } from "../lib/audit";
import { apiError } from "../lib/http";

export const inviteRoutes = new Hono();

function unavailable(c: Context, endpoint: string): Response {
  auditGate(endpoint, 404, "non-sso-disabled");
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  return apiError(c, 404, "not_found", "Undangan tidak tersedia. Masuk dengan Nathara SSO.");
}

inviteRoutes.get("/accept", (c) => unavailable(c, "invite.accept"));
inviteRoutes.get("/status", (c) => unavailable(c, "invite.status"));
inviteRoutes.get("/:grant", (c) => unavailable(c, "invite.grant"));
