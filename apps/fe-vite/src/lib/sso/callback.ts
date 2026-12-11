/**
 * Callback tipis (SA-HSE-0011 §4 / §9): FE hanya membaca `?code&state`,
 * POST same-origin ke BE Hono, navigasi `safeNext`, lalu buang query dengan
 * `history.replaceState`. TIDAK ada PKCE/anon key/verifier di FE, TIDAK ada
 * localStorage/sessionStorage, TIDAK ada log yang memuat code/state/token.
 */
export type ExchangeResult = { status: number; next: string | null; reason: string | null };

export async function exchangeCode(code: string, state: string): Promise<ExchangeResult> {
  try {
    const res = await fetch("/v1/auth/sso/exchange", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ code, state }),
    });
    const data = (await res.json().catch(() => null)) as {
      next?: unknown;
      error?: { details?: { reason?: unknown } };
    } | null;
    const reason =
      typeof data?.error?.details?.reason === "string" ? data.error.details.reason : null;
    const next = typeof data?.next === "string" ? data.next : null;
    return { status: res.status, next, reason };
  } catch {
    return { status: 0, next: null, reason: null };
  }
}

/**
 * Allowlist internal TERTUTUP — WAJIB sinkron dengan BE `lib/session.ts`.
 * `?next=https://evil`, `//evil`, stub/auth/API, backslash dan kontrol ditolak.
 */
const INTERNAL_NEXT = [
  "/dashboard", "/my", "/notifications", "/account", "/help",
  "/training/learn", "/training/library", "/search", "/feed",
  "/training", "/admin", "/platform", "/incidents", "/corrective-actions",
  "/hazard-assessments", "/inspections", "/equipment", "/locations",
  "/people", "/ppe", "/documents", "/compliance", "/journals", "/reports",
  "/apps", "/assistant", "/insights", "/tools", "/kiosk-history",
] as const;

/** Fallback untuk nilai TIDAK valid = `/login` (BUKAN /dashboard). */
export function safeNext(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.length > 2048) {
    return "/login";
  }
  if (raw.includes("\\") || /[\u0000-\u0020\u007f]/.test(raw)) return "/login";
  const path = raw.split("?")[0] ?? "";
  if (!INTERNAL_NEXT.some((p) => path === p || path.startsWith(`${p}/`))) return "/login";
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
    const reason =
      result.reason === "email-missing" || result.reason === "sub-missing" ? result.reason : null;
    window.location.assign(reason ? `/403?reason=${reason}` : "/403");
  } else if (result.status === 503) {
    window.location.assign("/maintenance");
  } else if (result.status !== 200) {
    window.location.assign("/login?error=sso-failed");
  } else {
    // Konstanta BE `/dashboard` untuk generik; nilai tak-valid → /login.
    window.location.assign(safeNext(result.next ?? search.next ?? null));
  }
}
