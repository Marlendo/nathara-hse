/**
 * SA-HSE-0017 §5/§6.3 — status admin untuk KOSMETIK UI (nav/label).
 *
 * Keputusan otorisasi 100% di BE Hono (`/v1/*` default-deny `admin` + `HSE`).
 * `/v1/auth/me` dipakai HANYA untuk menyembunyikan/menampilkan link admin —
 * status 200 vs 403 BUKAN guard dan TIDAK memberi akses apa pun.
 * Refresh/revoke sesi → login ulang. NOL secret disimpan di FE.
 */
import { useEffect, useState } from "react";
import { fetchMe } from "./auth";

export function useIsAdmin(): boolean | null {
  const [admin, setAdmin] = useState<boolean | null>(null);
  useEffect(() => {
    let active = true;
    void fetchMe().then(({ status }) => {
      if (active) setAdmin(status === 200);
    });
    return () => {
      active = false;
    };
  }, []);
  return admin;
}
