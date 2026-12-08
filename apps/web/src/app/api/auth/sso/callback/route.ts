import { NextResponse } from 'next/server'
import {
  auditSsoEvent,
  checkSsoRateLimit,
  claimState,
  clearSsoFlowCookies,
  clientIpFromHeaders,
  createSsoLinkCookie,
  createSsoSessionCookie,
  exchangeAuthCode,
  getSsoConfig,
  getSsoSession,
  logSsoAuthReject,
  provisionUser,
  readSsoFlowCookies,
  ssoRejectBranchFromError,
  ssoRejectStatus,
  SsoAccessDeniedError,
  SsoEmailLinkRequiredError,
  SsoNotConfiguredError,
  verifySupabaseJwt,
} from '@beaconhs/auth/sso'
import { timingSafeEqual } from 'node:crypto'
import { appBaseUrl } from '@/lib/app-base-url'
import { authReturnPath } from '@/lib/auth-return-path'
import { ssoAccessDenied, ssoMethodNotAllowed, ssoRateLimited } from '@/lib/sso-api-error'

export const dynamic = 'force-dynamic'

function loginUnavailable(): NextResponse {
  const login = new URL('/login', appBaseUrl())
  login.searchParams.set('sso', 'unavailable')
  const response = NextResponse.redirect(login, { status: 302 })
  for (const cookie of clearSsoFlowCookies()) response.headers.append('Set-Cookie', cookie)
  return response
}

function clearFlowFirst(response: NextResponse): void {
  // Pelajaran SIMRS (a): sapu cookie alur DULU, baru append cookie sesi.
  // DILARANG memakai API cookies respons (set/delete) di callback —
  // replace() menyapu Set-Cookie sesi yang di-append mentah.
  for (const cookie of clearSsoFlowCookies()) response.headers.append('Set-Cookie', cookie)
}

/**
 * GET /api/auth/sso/callback — endpoint kembalian login SSO Nathara.
 * Path EXACT allowlist portal prod
 * (https://smk3.nathara.ac.id/api/auth/sso/callback) — JANGAN diubah.
 *
 * Alur (B): state → claim anti-replay → tukar code via EDGE `sso-token`
 * (JSON + apikey, SATU POST) → verifikasi JWT → guard admin/HSE → provision
 * → cookie `hse-session` → redirect `next`. Label `sso-auth-reject` HANYA
 * cabang + status numerik (TANPA token/code/verifier/key/email/body).
 */
export async function GET(req: Request) {
  const headers = req.headers
  const limit = checkSsoRateLimit(`sso-callback:${clientIpFromHeaders(headers)}`)
  if (!limit.ok) {
    logSsoAuthReject('throttle-429')
    return ssoRateLimited(req, limit.retryAfterS, 'login')
  }

  const url = new URL(req.url)
  if (url.searchParams.get('error')) {
    logSsoAuthReject('idp-reject')
    return loginUnavailable()
  }

  // L-1: cookie `next` bertanda-tangan + divalidasi authReturnPath (open-redirect).
  const flow = readSsoFlowCookies(headers, (value) => Boolean(authReturnPath(value)))
  const code = url.searchParams.get('code')
  const state = url.searchParams.get('state')
  if (!flow || !code || !state) {
    logSsoAuthReject('state-mismatch')
    return loginUnavailable()
  }
  const stateBuf = Buffer.from(state)
  const expectedBuf = Buffer.from(flow.state)
  if (stateBuf.length !== expectedBuf.length || !timingSafeEqual(stateBuf, expectedBuf)) {
    logSsoAuthReject('state-mismatch')
    return loginUnavailable()
  }

  // (a) Anti double-exchange: klaim state SEBELUM fetch edge. Replay state
  // sama → bila sesi v1.* sudah ada = 302 idempoten ke next, else initiate ulang.
  if (!claimState(state).ok) {
    const existing = await getSsoSession(headers)
    if (existing) {
      const response = NextResponse.redirect(new URL(flow.next, appBaseUrl()), { status: 302 })
      clearFlowFirst(response)
      return response
    }
    logSsoAuthReject('state-mismatch')
    return loginUnavailable()
  }

  const config = getSsoConfig()
  if (!config.anonKey || !config.tokenUrl) return loginUnavailable()
  try {
    const exchanged = await exchangeAuthCode({
      code,
      codeVerifier: flow.verifier,
      redirectUri: config.callbackUrl,
    })
    const claims = await verifySupabaseJwt(exchanged.idToken)
    // Nonce tidak di-echo portal — state yang mengikat (signed cookie + equality).
    const { userId } = await provisionUser({
      sub: claims.sub,
      email: exchanged.user.email || claims.email,
      name: claims.name,
      role: claims.role,
      scope: claims.scope,
    })
    const response = NextResponse.redirect(new URL(flow.next, appBaseUrl()), { status: 302 })
    clearFlowFirst(response)
    response.headers.append(
      'Set-Cookie',
      createSsoSessionCookie({
        userId,
        supabaseSub: claims.sub,
        email: exchanged.user.email || claims.email,
        name: claims.name ?? '',
        role: claims.role,
        scope: claims.scope,
      }),
    )
    return response
  } catch (err) {
    if (err instanceof SsoEmailLinkRequiredError) {
      const response = NextResponse.redirect(new URL('/sso/link', appBaseUrl()), {
        status: 302,
      })
      clearFlowFirst(response)
      response.headers.append(
        'Set-Cookie',
        createSsoLinkCookie({ sub: err.sub, role: 'admin', scope: 'HSE' }),
      )
      return response
    }
    if (err instanceof SsoAccessDeniedError) {
      await auditSsoEvent({
        event: 'sso.login.denied',
        sub: err.sub ?? 'unknown',
        role: err.role,
        scope: err.scope,
        reason: err.message,
      })
      logSsoAuthReject('jwt-invalid')
      // Warisan L-3: penolakan di route API = 403 JSON kanonis; halaman
      // /no-access tetap 200 + dokumentasi keputusan produk.
      return ssoAccessDenied()
    }
    if (err instanceof SsoNotConfiguredError) return loginUnavailable()
    logSsoAuthReject(ssoRejectBranchFromError(err), ssoRejectStatus(err))
    return loginUnavailable()
  }
}

export async function POST() {
  return ssoMethodNotAllowed()
}
