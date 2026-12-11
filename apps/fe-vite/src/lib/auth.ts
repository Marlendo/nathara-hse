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

/** SA-HSE-0016 — G1: respons minimal, TANPA role/scope (BE yang memutuskan). */
export type GeneralMeResponse = {
  user: { id: string; email: string; name: string };
  session: { id: string };
};
export type GeneralMeResult = {
  status: number;
  me?: GeneralMeResponse;
  reason?: "email-missing" | "sub-missing" | null;
};

export async function fetchGeneralMe(): Promise<GeneralMeResult> {
  try {
    const res = await fetch("/v1/auth/general-me", {
      credentials: "same-origin",
      headers: { accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as {
        error?: { details?: { reason?: unknown } };
      } | null;
      const raw = body?.error?.details?.reason;
      const reason =
        raw === "email-missing" || raw === "sub-missing" ? raw : null;
      return { status: res.status, reason };
    }
    return { status: res.status, me: (await res.json()) as GeneralMeResponse };
  } catch {
    return { status: 0 };
  }
}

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
