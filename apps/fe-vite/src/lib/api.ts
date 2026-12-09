/**
 * Pemanggil API same-origin `/v1/*` (SA-HSE-0011 §9).
 * Semua secret (anon key, HSE_APP_SECRET, PKCE verifier) HANYA di BE Hono.
 * FE tidak pernah mengirim/menyimpannya (NOL localStorage/sessionStorage).
 */
export type ApiResult<T> = { ok: boolean; status: number; data: T | null };

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(`/v1${path.startsWith("/") ? path : `/${path}`}`, {
      credentials: "same-origin",
      cache: "no-store",
      ...init,
      headers: {
        accept: "application/json",
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...(init.headers ?? {}),
      },
    });
    let data: T | null = null;
    try {
      data = (await res.json()) as T;
    } catch {
      /* respons bukan JSON */
    }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}
