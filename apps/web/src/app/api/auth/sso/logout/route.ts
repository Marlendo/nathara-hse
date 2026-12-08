import { NextResponse } from 'next/server'
import {
  buildSsoLogoutUrl,
  clearSsoFlowCookies,
  clearSsoSessionCookie,
  getSsoConfig,
} from '@beaconhs/auth/sso'
import { appBaseUrl } from '@/lib/app-base-url'
import { assertSameOrigin } from '@/lib/same-origin'
import { ssoError } from '@/lib/sso-api-error'

export const dynamic = 'force-dynamic'

/** Hapus sesi app server-side DULU (cookie header mentah), baru redirect IdP. */
function cleared(response: NextResponse): NextResponse {
  response.headers.append('Set-Cookie', clearSsoSessionCookie())
  for (const cookie of clearSsoFlowCookies()) response.headers.append('Set-Cookie', cookie)
  return response
}

function logoutUnavailable(): NextResponse {
  const login = new URL('/login', appBaseUrl())
  login.searchParams.set('sso', 'unavailable')
  return cleared(NextResponse.redirect(login, { status: 302 }))
}

/**
 * GET /api/auth/sso/logout — keluar sesi aplikasi HSE lalu redirect
 * `SSO_LOGOUT_URL` + param kontrak (`client_id`, `post_logout_redirect_uri`).
 * Endpoint WAJIB env: kosong = fail-closed (tetap hapus sesi app dulu).
 */
export async function GET() {
  const target = buildSsoLogoutUrl(getSsoConfig())
  if (!target) return logoutUnavailable()
  return cleared(NextResponse.redirect(target, { status: 302 }))
}

/** POST — same-origin only (warisan L-2); respons JSON `{ok, redirectTo}`. */
export async function POST(req: Request) {
  if (!assertSameOrigin(req)) {
    return ssoError('CSRF_REJECTED', 'Permintaan logout tidak berasal dari aplikasi ini.', 403)
  }
  const target = buildSsoLogoutUrl(getSsoConfig())
  const response = cleared(
    NextResponse.json({ ok: true, redirectTo: target ?? '/login?sso=unavailable' }),
  )
  return response
}
