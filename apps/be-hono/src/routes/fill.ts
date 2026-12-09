/**
 * B2-7 — GET /apps/by-key/:key/fill (stub fail-closed, TANPA query DB).
 *
 * Kontrak lama `(app)/apps/by-key/[key]/fill/route.ts`: GET, param `key`,
 * auth → permission `forms.response.create` → lookup template → 307 ke
 * `/apps/templates/:id/records` (404 bila key tidak ada). Karena batch ini
 * DILARANG menambah handler/kontrak baru, lookup/redirect sengaja digate:
 * 503 jujur tanpa query dan tanpa mengarang id template.
 */
import { Hono } from "hono";
import { auditGate, auditReject } from "../lib/audit";
import { gateRateLimit } from "../lib/gate";
import { apiError } from "../lib/http";
import {
  csrfGuard,
  hasPermission,
  requirePrincipal,
  type PrincipalEnv,
} from "../lib/principal";
import { denyNonHseSession } from "../middlewares/guard";

export const fillRoutes = new Hono<PrincipalEnv>();

fillRoutes.get(
  "/apps/by-key/:key/fill",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    const principal = c.get("principal");
    if (!hasPermission(principal, "forms.response.create")) {
      auditReject("b27-fill-permission", { status: 403 });
      return apiError(c, 403, "forbidden", "Akses formulir tidak diizinkan.");
    }
    const key = c.req.param("key") ?? "";
    if (!/^[a-z0-9-]{1,64}$/.test(key)) {
      auditReject("b27-fill-key", { status: 404 });
      return apiError(c, 404, "not_found", "Form tidak ditemukan.");
    }

    const limited = gateRateLimit(c, principal, "apps-fill", 30, 60);
    if (limited) return limited;

    auditGate("apps.fill", 503, "disabled");
    return apiError(
      c,
      503,
      "feature_disabled",
      "Formulir berbasis key tidak tersedia untuk Nathara HSE saat ini.",
      { enabled: false },
    );
  },
);
