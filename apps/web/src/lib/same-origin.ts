import { appBaseUrl } from './app-base-url'

/**
 * CSRF guard untuk route state-changing (warisan L-2): bandingkan Origin /
 * Referer dengan host APP_URL. `SameSite=Lax` dipertahankan sebagai lapisan
 * kedua. Tidak ada ip/tracker/token yang dicatat.
 */
export function assertSameOrigin(req: Request): boolean {
  const expected = new URL(appBaseUrl()).host
  const fetchSite = req.headers.get('sec-fetch-site')
  if (fetchSite === 'cross-site' || fetchSite === 'none') return false
  if (fetchSite === 'same-origin') return true
  for (const header of ['origin', 'referer']) {
    const raw = req.headers.get(header)
    if (raw) {
      try {
        return new URL(raw).host === expected
      } catch {
        return false
      }
    }
  }
  return false
}
