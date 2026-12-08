import { NextResponse } from 'next/server'
import {
  buildSsoAuthorizeUrl,
  checkSsoRateLimit,
  clientIpFromHeaders,
  createPkcePair,
  createSsoFlowCookies,
  getSsoConfig,
  SsoNotConfiguredError,
} from '@beaconhs/auth/sso'
import { randomBytes } from 'node:crypto'
import { authContinuationPath } from '@/lib/auth-return-path'
import { appBaseUrl } from '@/lib/app-base-url'
import { pickString } from '@/lib/list-params'
import { ssoRateLimited } from '@/lib/sso-api-error'

export const dynamic = 'force-dynamic'

function loginUnavailable(): NextResponse {
  const login = new URL('/login', appBaseUrl())
  login.searchParams.set('sso', 'unavailable')
  return NextResponse.redirect(login, { status: 302 })
}

/**
 * GET /api/auth/sso/login — mulai login SSO (B) Nathara (PKCE S256).
 * Set cookie state+verifier+next (httpOnly, 10 mnt) lalu redirect ke
 * `SSO_AUTHORIZATION_URL` (env VPS). K-19: TANPA discovery/fallback —
 * kosong = fail-closed `?sso=unavailable`. G-6: initiate TIDAK butuh anonKey
 * (anon key hanya wajib saat exchange).
 */
export async function GET(req: Request) {
  const headers = req.headers
  const limit = checkSsoRateLimit(`sso-login:${clientIpFromHeaders(headers)}`)
  if (!limit.ok) return ssoRateLimited(req, limit.retryAfterS, 'login')

  let config: ReturnType<typeof getSsoConfig>
  try {
    config = getSsoConfig()
    if (!config.authorizationUrl || !config.clientId || !config.callbackUrl) {
      throw new SsoNotConfiguredError()
    }
  } catch {
    return loginUnavailable()
  }

  const url = new URL(req.url)
  const next = authContinuationPath(pickString(url.searchParams.get('next') ?? undefined))
  const state = randomBytes(32).toString('hex')
  const nonce = randomBytes(32).toString('hex')
  const pkce = createPkcePair()
  let authorizeUrl: string
  try {
    authorizeUrl = await buildSsoAuthorizeUrl({
      state,
      nonce,
      codeChallenge: pkce.challenge,
      redirectUri: config.callbackUrl,
    })
  } catch {
    return loginUnavailable()
  }
  const response = NextResponse.redirect(authorizeUrl, { status: 302 })
  for (const cookie of createSsoFlowCookies({ state, nonce, verifier: pkce.verifier, next })) {
    response.headers.append('Set-Cookie', cookie)
  }
  return response
}
