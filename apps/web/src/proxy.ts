import { NextRequest, NextResponse } from 'next/server'
import { contentSecurityPolicy } from '@/lib/security-headers'
import { maybeReissueSsoSessionCookie, SSO_SESSION_COOKIE } from '@beaconhs/auth/sso'

// Jangan menimpa cookie yang sedang ditulis/dihapus route alur auth itu sendiri.
const SSO_FLOW_PATHS = ['/api/auth/sso/', '/login', '/sso/link', '/no-access']

export function proxy(request: NextRequest) {
  const nonce = crypto.randomUUID().replaceAll('-', '')
  const policy = contentSecurityPolicy({
    nonce,
    isDevelopment: process.env.NODE_ENV === 'development',
    collaboraUrl: process.env.COLLABORA_URL,
    storageEndpoint: process.env.R2_ENDPOINT,
    sentryDsn: process.env.NEXT_PUBLIC_SENTRY_DSN ?? process.env.SENTRY_DSN,
  })
  const requestHeaders = new Headers(request.headers)
  requestHeaders.set('x-nonce', nonce)
  requestHeaders.set('x-nathara-return-path', request.nextUrl.pathname + request.nextUrl.search)
  requestHeaders.set('Content-Security-Policy', policy)

  const response = NextResponse.next({ request: { headers: requestHeaders } })
  response.headers.set('Content-Security-Policy', policy)

  // Sliding re-issue (pelajaran SIMRS e): sesi valid dengan sisa umur < 6 jam
  // di-sign ulang (exp +12 jam, identitas SAMA). Append MENTAH — DILARANG
  // response.cookies.set/delete (replace() bisa menyapu cookie lain).
  // Gagal re-issue → null → sesi lama tetap berlaku sampai exp.
  const path = request.nextUrl.pathname
  if (!SSO_FLOW_PATHS.some((prefix) => path === prefix || path.startsWith(prefix))) {
    const reissued = maybeReissueSsoSessionCookie(request.cookies.get(SSO_SESSION_COOKIE)?.value)
    if (reissued) response.headers.append('Set-Cookie', reissued)
  }
  return response
}

export const config = {
  matcher: [
    {
      source: '/((?!_next/static|_next/image|favicon.ico).*)',
      missing: [
        { type: 'header', key: 'next-router-prefetch' },
        { type: 'header', key: 'purpose', value: 'prefetch' },
      ],
    },
  ],
}
