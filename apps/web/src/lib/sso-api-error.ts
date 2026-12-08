import { NextResponse } from 'next/server'
import { SSO_ACCESS_DENIED_MESSAGE } from '@beaconhs/auth/sso'
import { appBaseUrl } from './app-base-url'

/** Kode error kanonis SSO (SOP §8 butir 7, warisan L-4). */
export type SsoErrorCode =
  | 'SSO_UNAVAILABLE'
  | 'RATE_LIMITED'
  | 'METHOD_NOT_ALLOWED'
  | 'ACCESS_DENIED'
  | 'CSRF_REJECTED'
  | 'SSO_REJECT'

export const SSO_RATE_LIMIT_MESSAGE =
  'Terlalu banyak permintaan, tunggu ±60 detik lalu 1x initiate baru. Jangan refresh/klik berulang.'

/** Bentuk kanonis `{ error: { code, message } }` — TANPA token/code/email/body. */
export function ssoError(
  code: SsoErrorCode,
  message: string,
  status: number,
  headers?: HeadersInit,
): NextResponse {
  return NextResponse.json({ error: { code, message } }, { status, headers })
}

function wantsJson(req: Request): boolean {
  return (req.headers.get('accept') ?? '').includes('application/json')
}

/**
 * 429 — klien API menerima error kanonis + `Retry-After`; navigasi browser
 * (form GET ke `/api/auth/sso/login` / kembalian IdP) diarahkan ke halaman
 * dengan `?sso=rate-limited` atau `?error=rate-limited` agar FE countdown
 * 60 detik tampil TANPA auto-initiate. Satu-satunya jalan initiate tetap
 * tombol SSO di `/login` (bukan href portal mentah).
 */
export function ssoRateLimited(
  req: Request,
  retryAfterS: number,
  target: 'login' | 'link',
): NextResponse {
  const headers = { 'Retry-After': String(retryAfterS) }
  if (wantsJson(req)) {
    return ssoError('RATE_LIMITED', SSO_RATE_LIMIT_MESSAGE, 429, headers)
  }
  const url = new URL(target === 'login' ? '/login' : '/sso/link', appBaseUrl())
  if (target === 'login') url.searchParams.set('sso', 'rate-limited')
  else url.searchParams.set('error', 'rate-limited')
  return NextResponse.redirect(url, { status: 302, headers })
}

/** Penolakan guard untuk route API → 403 JSON (warisan L-3, putusan PM). */
export function ssoAccessDenied(): NextResponse {
  return ssoError('ACCESS_DENIED', SSO_ACCESS_DENIED_MESSAGE, 403)
}

/** Method tidak diizinkan → error kanonis (warisan L-4). */
export function ssoMethodNotAllowed(): NextResponse {
  return ssoError('METHOD_NOT_ALLOWED', 'Method Not Allowed', 405)
}
