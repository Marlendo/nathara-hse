/**
 * B2-7 — POST /apps/draft-save (stub fail-closed, TANPA tulis DB).
 *
 * Kontrak lama `app/api/apps/draft-save/route.ts` → `handleSyncRequest`:
 * same-origin (`sec-fetch-site`), auth, body dibatasi 1 MiB, scope wajib,
 * failure `{ ok:false, error, reason }` dengan 400/403/503. Urutan itu
 * dipertahankan; bagian `saveDraftRequest` (tulis DB) sengaja DIGANTI gate
 * 503 `reason:'unavailable'` — tidak ada write, tidak ada provider asing.
 */
import { Hono } from "hono";
import { auditReject } from "../lib/audit";
import { readBoundedBody } from "../lib/export-format";
import { gateRateLimit } from "../lib/gate";
import { apiError } from "../lib/http";
import {
  csrfGuard,
  hasPermission,
  requirePrincipal,
  type PrincipalEnv,
} from "../lib/principal";
import { denyNonHseSession } from "../middlewares/guard";

export const appsDraftRoutes = new Hono<PrincipalEnv>();

appsDraftRoutes.post(
  "/apps/draft-save",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    const principal = c.get("principal");
    if (!hasPermission(principal, "forms.response.create")) {
      auditReject("b27-draft-save-permission", { status: 403 });
      return apiError(c, 403, "forbidden", "Akses penyimpanan draf tidak diizinkan.");
    }

    // Header `Sec-Fetch-Site` dari browser: kiriman lintas-site ditolak (kontrak lama).
    const fetchSite = c.req.header("sec-fetch-site");
    if (fetchSite && fetchSite !== "same-origin") {
      auditReject("b27-draft-save-fetch-site", { status: 403 });
      return c.json(
        { ok: false, error: "You do not have access to this record.", reason: "forbidden" },
        403,
      );
    }

    const limited = gateRateLimit(c, principal, "apps-draft-save", 30, 60);
    if (limited) return limited;

    const parsed = await readBoundedBody(c, 1024 * 1024);
    if (!parsed.ok) {
      auditReject("b27-draft-save-body", { status: parsed.status });
      return c.json(
        {
          ok: false,
          error: parsed.status === 413 ? "These changes are too large to save." : "Invalid sync payload.",
          reason: parsed.status === 413 ? "too_large" : "invalid",
        },
        parsed.status,
      );
    }
    if (typeof parsed.body.scope !== "string" || !parsed.body.scope.trim()) {
      auditReject("b27-draft-save-scope", { status: 400 });
      return c.json({ ok: false, error: "Invalid sync payload.", reason: "invalid" }, 400);
    }

    // TANPA `saveDraftRequest`, TANPA write — lihat header modul.
    auditReject("b27-draft-save-gated", { status: 503, reason: "disabled" });
    c.header("Cache-Control", "no-store");
    c.header("X-Content-Type-Options", "nosniff");
    return c.json(
      {
        ok: false,
        error: "Sinkronisasi draf tidak tersedia untuk Nathara HSE saat ini.",
        reason: "unavailable",
      },
      503,
    );
  },
);
