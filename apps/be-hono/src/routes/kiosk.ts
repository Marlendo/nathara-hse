/**
 * B2-8 — kiosk/equipment-kiosk kompat (SA-HSE-0012 §5/§7.2).
 *
 * Kiosk warisan memakai PIN/session lokal => DILARANG dibawa. Halaman FE sudah
 * berupa stub fail-closed; endpoint BE juga menjawab 404 jujur (bukan 200/302).
 */
import { Hono } from "hono";
import type { Context } from "hono";
import { auditGate } from "../lib/audit";
import { apiError } from "../lib/http";

export const kioskRoutes = new Hono();

function unavailable(c: Context, endpoint: string): Response {
  auditGate(endpoint, 404, "non-sso-disabled");
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  return apiError(c, 404, "not_found", "Kiosk tidak tersedia. Masuk dengan Nathara SSO.");
}

kioskRoutes.get("/kiosk", (c) => unavailable(c, "kiosk"));
kioskRoutes.get("/equipment-kiosk", (c) => unavailable(c, "equipment-kiosk"));
