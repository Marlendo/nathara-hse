import { NextResponse } from 'next/server'
import {
  auditSsoEvent,
  checkSsoRateLimit,
  clearSsoFlowCookies,
  clientIpFromHeaders,
  createSsoLinkCookie,
  createSsoSessionCookie,
  logSsoAuthReject,
  provisionUser,
  readSsoLinkCookie,
  requestEmailOtp,
  SsoAccessDeniedError,
  SsoEmailLinkRequiredError,
  verifyEmailOtp,
} from '@beaconhs/auth/sso'
import { appBaseUrl } from '@/lib/app-base-url'
import { assertSameOrigin } from '@/lib/same-origin'
import {
  ssoAccessDenied,
  ssoError,
  ssoMethodNotAllowed,
  ssoRateLimited,
} from '@/lib/sso-api-error'

export const dynamic = 'force-dynamic'

function linkPage(error?: string): NextResponse {
  const url = new URL('/sso/link', appBaseUrl())
  url.searchParams.set('stage', 'code')
  if (error) url.searchParams.set('error', error)
  return NextResponse.redirect(url, { status: 302 })
}

/**
 * POST /api/auth/sso/link — OTP-linking untuk sub terverifikasi tanpa email.
 * GAP-OTP: mekanisme GoTrue (`/auth/v1/otp` + `/auth/v1/verify`,
 * `create_user:false`) DIPERTAHANKAN fail-closed sampai jawaban PM Production —
 * DILARANG diubah/dihapus menebak. Email input TIDAK pernah dipercaya:
 * user.id hasil verify WAJIB sama dengan sub pending-cookie.
 */
export async function POST(req: Request) {
  // L-2: route state-changing wajib same-origin (SameSite=Lax tetap aktif).
  if (!assertSameOrigin(req)) {
    return ssoError('CSRF_REJECTED', 'Permintaan tidak berasal dari aplikasi ini.', 403)
  }
  const headers = req.headers
  const limit = checkSsoRateLimit(`sso-link:${clientIpFromHeaders(headers)}`, 5)
  if (!limit.ok) {
    logSsoAuthReject('throttle-429')
    return ssoRateLimited(req, limit.retryAfterS, 'link')
  }

  const pending = readSsoLinkCookie(headers)
  if (!pending) {
    const login = new URL('/login', appBaseUrl())
    login.searchParams.set('sso', 'unavailable')
    return NextResponse.redirect(login, { status: 302 })
  }
  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return linkPage('invalid')
  }
  const stage = String(form.get('stage') ?? '')
  try {
    if (stage === 'request') {
      const email = String(form.get('email') ?? '')
        .trim()
        .toLowerCase()
      await requestEmailOtp(email)
      const next = linkPage()
      next.headers.append(
        'Set-Cookie',
        createSsoLinkCookie({ sub: pending.sub, role: pending.role, scope: pending.scope, email }),
      )
      return next
    }
    if (stage === 'verify') {
      const email = (String(form.get('email') ?? '').trim().toLowerCase() || pending.email || '')
      const code = String(form.get('code') ?? '')
      if (!email || (pending.email && pending.email !== email)) {
        logSsoAuthReject('state-mismatch')
        return linkPage('mismatch')
      }
      const verified = await verifyEmailOtp({ email, code })
      if (verified.sub !== pending.sub) {
        await auditSsoEvent({
          event: 'sso.login.denied',
          sub: pending.sub,
          email,
          role: pending.role,
          scope: pending.scope,
          reason: 'OTP valid tetapi sub tidak cocok dengan pending-link',
        })
        logSsoAuthReject('sub-mismatch')
        return linkPage('mismatch')
      }
      // Klaim pending cookie sudah exact admin/HSE (dijamin callback).
      const { userId } = await provisionUser({
        sub: pending.sub,
        email: verified.email,
        name: null,
        role: pending.role,
        scope: pending.scope,
      })
      const response = NextResponse.redirect(new URL('/auth/continue', appBaseUrl()), {
        status: 302,
      })
      // (a) sapu cookie alur DULU, baru append cookie sesi.
      for (const cookie of clearSsoFlowCookies()) response.headers.append('Set-Cookie', cookie)
      response.headers.append(
        'Set-Cookie',
        createSsoSessionCookie({
          userId,
          supabaseSub: pending.sub,
          email: verified.email,
          name: verified.email.split('@')[0] ?? '',
          role: pending.role,
          scope: pending.scope,
        }),
      )
      return response
    }
    return linkPage('invalid')
  } catch (err) {
    if (err instanceof SsoEmailLinkRequiredError) return linkPage('invalid')
    if (err instanceof SsoAccessDeniedError) {
      await auditSsoEvent({
        event: 'sso.login.denied',
        sub: err.sub ?? pending.sub,
        role: err.role ?? pending.role,
        scope: err.scope ?? pending.scope,
        reason: err.message,
      })
      logSsoAuthReject('jwt-invalid')
      return ssoAccessDenied()
    }
    return linkPage('invalid')
  }
}

// GET tidak dipakai (halaman /sso/link yang me-render form).
export async function GET() {
  return ssoMethodNotAllowed()
}
