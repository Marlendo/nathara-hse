/**
 * Guard tipis client (SA-HSE-0011 §6.3). Guard SEJATI = BE Hono default-deny
 * `admin` + `HSE` exact. FE hanya menerjemahkan status:
 * 401 → /login?next=, 403 → /403, 503 → /maintenance.
 */
export type MeResponse = {
  user: {
    id: string;
    email: string;
    name: string;
    role: string;
    scope: string;
  };
  session: { id: string };
};

export type MeResult = { status: number; me?: MeResponse };

export async function fetchMe(): Promise<MeResult> {
  try {
    const res = await fetch("/v1/auth/me", {
      credentials: "same-origin",
      headers: { accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) return { status: res.status };
    return { status: res.status, me: (await res.json()) as MeResponse };
  } catch {
    return { status: 0 };
  }
}
