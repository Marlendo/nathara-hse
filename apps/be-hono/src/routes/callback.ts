/**
 * Route kompat untuk redirect_uri PRODUKSI yang dikunci PM:
 *   https://smk3.nathara.ac.id/api/auth/sso/callback
 * (allowlist exact — DILARANG diubah). IdP mengirim browser ke GET ini dengan
 * `?code&state`; belum ada handler di BE sehingga 404. Handler ini memanggil
 * inti exchange yang SAMA dengan POST /v1/auth/sso/exchange (runSsoExchange):
 * NOL duplikasi logika, kontrak edge sso-token (JSON + apikey, TANPA retry)
 * dan cookie/guard TETAP. Query code+state diteruskan apa adanya.
 *
 * Browser (Accept: text/html) TIDAK boleh melihat JSON error mentah: error
 * dialihkan ke `/login?error=<code>` dengan code dari allow-list tertutup.
 * Client API (Accept: application/json / tanpa text/html) tetap menerima
 * respons JSON kanonis { error: { code, message } } persis seperti sebelumnya.
 * Alur sukses TIDAK diubah (cookie + respons exchange apa adanya).
 */
import { Hono, type Context } from "hono";
import { errorResponse } from "../lib/errors";
import { runSsoExchange } from "./auth";

export const callbackRoutes = new Hono();

/** Satu-satunya code yang boleh muncul di query `/login?error=` (anti XSS/open-redirect). */
const BROWSER_ERROR_CODES = ["sso_state", "invalid_body", "sso_failed", "forbidden"] as const;
type BrowserErrorCode = (typeof BROWSER_ERROR_CODES)[number];
const ALLOWED_BROWSER_ERRORS: ReadonlySet<string> = new Set(BROWSER_ERROR_CODES);

function browserWantsHtml(c: Context): boolean {
  const accept = c.req.header("accept") ?? "";
  // JSON eksplisit menang: klien API tetap kanonis walaupun Accept mengirim keduanya.
  if (accept.includes("application/json")) return false;
  return accept.includes("text/html");
}

/**
 * Bungkus HANYA respons error untuk navigasi browser. Sukses (status < 400)
 * dan semua klien API dilewatkan utuh — termasuk Set-Cookie dari exchange.
 */
async function browserSafeError(c: Context, response: Response): Promise<Response> {
  if (response.status < 400 || !browserWantsHtml(c)) return response;

  let code: BrowserErrorCode = "sso_failed";
  try {
    if ((response.headers.get("content-type") ?? "").includes("application/json")) {
      const body = (await response.clone().json()) as { error?: { code?: unknown } };
      const candidate = body?.error?.code;
      if (typeof candidate === "string" && ALLOWED_BROWSER_ERRORS.has(candidate)) {
        code = candidate as BrowserErrorCode;
      }
    }
  } catch {
    // Body tak terbaca → fallback code generik yang masih di allow-list.
  }

  return new Response(null, {
    status: 302,
    headers: {
      location: `/login?error=${code}`,
      "cache-control": "no-store",
    },
  });
}

callbackRoutes.get("/callback", async (c) => {
  const code = c.req.query("code");
  const state = c.req.query("state");
  // Jujur: query wajib. Tanpa keduanya → 400 (BUKAN 404 / BUKAN redirect buta).
  if (!code || !state) {
    return browserSafeError(
      c,
      errorResponse(c, 400, "invalid_body", "Query code dan state wajib."),
    );
  }
  return browserSafeError(c, await runSsoExchange(c, code, state));
});
