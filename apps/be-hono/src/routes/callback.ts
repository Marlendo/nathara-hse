/**
 * Route kompat untuk redirect_uri PRODUKSI yang dikunci PM:
 *   https://smk3.nathara.ac.id/api/auth/sso/callback
 * (allowlist exact — DILARANG diubah). IdP mengirim browser ke GET ini dengan
 * `?code&state`; belum ada handler di BE sehingga 404. Handler ini memanggil
 * inti exchange yang SAMA dengan POST /v1/auth/sso/exchange (runSsoExchange):
 * NOL duplikasi logika, kontrak edge sso-token (JSON + apikey, TANPA retry)
 * dan cookie/guard TETAP. Query code+state diteruskan apa adanya.
 */
import { Hono } from "hono";
import { errorResponse } from "../lib/errors";
import { runSsoExchange } from "./auth";

export const callbackRoutes = new Hono();

callbackRoutes.get("/callback", async (c) => {
  const code = c.req.query("code");
  const state = c.req.query("state");
  // Jujur: query wajib. Tanpa keduanya → 400 (BUKAN 404 / BUKAN redirect buta).
  if (!code || !state) {
    return errorResponse(c, 400, "invalid_body", "Query code dan state wajib.");
  }
  return runSsoExchange(c, code, state);
});
