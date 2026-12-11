/**
 * Route kompat untuk redirect_uri PRODUKSI yang dikunci PM:
 *   https://smk3.nathara.ac.id/api/auth/sso/callback
 * (allowlist exact — DILARANG diubah). IdP mengirim browser ke GET ini dengan
 * `?code&state`; belum ada handler di BE sehingga 404. Handler ini memanggil
 * inti exchange yang SAMA dengan POST /v1/auth/sso/exchange (runSsoExchange):
 * NOL duplikasi logika, kontrak edge sso-token (JSON + apikey, TANPA retry)
 * dan cookie/guard TETAP. Query code+state diteruskan apa adanya.
 *
 * Browser (Accept: text/html) TIDAK boleh melihat JSON mentah: error dialihkan
 * ke `/login?error=<code>` (allow-list tertutup), sukses dialihkan ke `next`
 * internal via `safeNext`. Redirect sukses mempertahankan Set-Cookie sesi dari
 * exchange; redirect error mengikuti perilaku 9127eb01 (tanpa cookie).
 * Client API (Accept: application/json / tanpa text/html) tetap menerima
 * respons JSON kanonis { next } / { error: { code, message } } apa adanya.
 * Guard/audit/runSsoExchange TIDAK diubah; kontrak edge/IdP/redirect_uri TETAP.
 */
import { Hono, type Context } from "hono";
import { errorResponse } from "../lib/errors";
import { safeNext } from "../lib/session";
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

/** Ambil SEMUA Set-Cookie (beberapa cookie sesi/alur bisa hadir dalam 1 respons). */
function responseSetCookies(headers: Headers): string[] {
  const getter = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  if (typeof getter === "function") return getter.call(headers);
  const cookies: string[] = [];
  headers.forEach((value, key) => {
    if (key.toLowerCase() === "set-cookie") cookies.push(value);
  });
  return cookies;
}

/**
 * Bungkus sukses exchange (status < 400) untuk navigasi browser: 302 ke `next`
 * internal dengan Set-Cookie sesi dipertahankan. Klien API dan error dilewatkan
 * utuh. `next` dari body sudah disanitasi oleh runSsoExchange via safeNext,
 * tapi divalidasi ulang di sini (anti open-redirect, defense in depth).
 */
async function browserSafeSuccess(c: Context, response: Response): Promise<Response> {
  if (response.status >= 400 || !browserWantsHtml(c)) return response;

  let next: unknown = null;
  try {
    if ((response.headers.get("content-type") ?? "").includes("application/json")) {
      const body = (await response.clone().json()) as { next?: unknown };
      next = body?.next;
    }
  } catch {
    // Body tak terbaca → safeNext(null) = /dashboard.
  }

  const redirect = new Response(null, {
    status: 302,
    headers: {
      location: safeNext(typeof next === "string" ? next : null),
      "cache-control": "no-store",
    },
  });
  for (const cookie of responseSetCookies(response.headers)) {
    redirect.headers.append("set-cookie", cookie);
  }
  return redirect;
}

/** Bungkus HANYA respons error (status >= 400) untuk navigasi browser. */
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
  const exchange = await runSsoExchange(c, code, state);
  return browserSafeError(c, await browserSafeSuccess(c, exchange));
});
