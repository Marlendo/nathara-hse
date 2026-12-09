/**
 * Callback tipis (SA-HSE-0011 §4 / §9): FE hanya membaca `?code&state`,
 * POST same-origin ke BE Hono, navigasi `safeNext`, lalu buang query dengan
 * `history.replaceState`. TIDAK ada PKCE/anon key/verifier di FE, TIDAK ada
 * localStorage/sessionStorage, TIDAK ada log yang memuat code/state/token.
 */
export type ExchangeResult = { status: number; next: string | null };

export async function exchangeCode(code: string, state: string): Promise<ExchangeResult> {
  try {
    const res = await fetch("/v1/auth/sso/exchange", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ code, state }),
    });
    const data = (await res.json().catch(() => null)) as { next?: unknown } | null;
    const next = typeof data?.next === "string" ? safeNext(data.next) : null;
    return { status: res.status, next };
  } catch {
    return { status: 0, next: null };
  }
}

/** Anti open-redirect: path internal saja; absolut, `//`, auth/api/stub ditolak. */
export function safeNext(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.length > 2048) {
    return "/dashboard";
  }
  const path = raw.split("?")[0] ?? "";
  if (/^\/(login|auth|api|403|no-access|maintenance|sso|invite|verify|kiosk|wopi)(\/|$)/.test(path)) {
    return "/dashboard";
  }
  if (path.includes("\\") || /[\u0000-\u0020\u007f]/.test(path)) return "/dashboard";
  return raw;
}

/** Bersihkan URL kembalian (code/state tidak boleh tinggal di address bar). */
export function stripCallbackQuery(): void {
  window.history.replaceState(null, "", window.location.pathname);
}

/**
 * Aksi orkestrasi callback — dipanggil sekali oleh `CallbackPage`.
 * Navigasi memakai `window.location.assign` (path dinamis hasil `safeNext`,
 * full reload setelah cookie sesi ter-set). Error copy verbatim dari UI lama.
 * TIDAK mencetak code/state ke console.
 */
export async function runCallback(search: {
  code?: string;
  state?: string;
  error?: string;
  next?: string;
}): Promise<void> {
  if (search.error || !search.code || !search.state) {
    stripCallbackQuery();
    window.location.assign("/login?error=sso-failed");
    return;
  }
  const result = await exchangeCode(search.code, search.state);
  stripCallbackQuery();
  if (result.status === 403) {
    window.location.assign("/403");
  } else if (result.status === 503) {
    window.location.assign("/maintenance");
  } else if (result.status !== 200) {
    window.location.assign("/login?error=sso-failed");
  } else {
    window.location.assign(safeNext(result.next ?? search.next ?? "/dashboard"));
  }
}
