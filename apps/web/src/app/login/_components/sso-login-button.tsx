'use client'

import { useEffect, useState } from 'react'
import { Button } from '@beaconhs/ui'
import { GeneratedValue } from '@/i18n/generated'

/** Cooldown 60 detik (pelajaran SIMRS f): HANYA menghitung, TANPA auto-initiate. */
const SSO_COOLDOWN_S = 60

export function SsoLoginButton({
  returnPath,
  rateLimited = false,
}: {
  returnPath: string
  rateLimited?: boolean
}) {
  const [remaining, setRemaining] = useState(rateLimited ? SSO_COOLDOWN_S : 0)

  useEffect(() => {
    if (remaining <= 0) return
    const timer = setTimeout(() => setRemaining((value) => Math.max(0, value - 1)), 1000)
    return () => clearTimeout(timer)
  }, [remaining])

  const waiting = remaining > 0
  return (
    <form method="GET" action="/api/auth/sso/login">
      {returnPath ? <input type="hidden" name="next" value={returnPath} /> : null}
      <Button type="submit" className="w-full" disabled={waiting}>
        {waiting ? (
          `Coba lagi dalam ${remaining} detik`
        ) : (
          <GeneratedValue value="Sign in with Nathara SSO" />
        )}
      </Button>
    </form>
  )
}
