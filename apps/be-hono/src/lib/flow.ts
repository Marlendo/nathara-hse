/**
 * Alur SSO Model B FINAL (SA-HSE-0011 §4 / SA-HSE-0002):
 * - PKCE S256 + state + nonce dibuat & disimpan DI BE (cookie alur).
 * - Initiate 302 ke `SSO_AUTHORIZATION_URL` (env VPS, TANPA tebakan/discovery).
 *   Kontrak query TETAP: response_type=code, client_id=smk3, redirect_uri exact,
 *   scope KOSONG, state, nonce, code_challenge, code_challenge_method=S256.
 * - Exchange SEKALI-PAKAI via edge `SSO_TOKEN_URL`: header `apikey` anon
 *   (BE-only, TANPA role layanan istimewa), body exact. TANPA retry code lama.
 * - Email: Lapis A klaim/body edge → Lapis B userinfo self (SA-HSE-0015).
 *   Request/contract edge + IdP/redirect_uri TIDAK diubah.
 */
import { createHash, randomBytes } from "node:crypto";
import { getSsoConfig, ssoCallbackUrl } from "./config";
import { auditReject } from "./audit";
import {
  extractEmail,
  SsoAccessDeniedError,
  SsoJwtError,
  verifySupabaseJwt,
  verifySupabaseJwtForGeneral,
  type VerifiedClaims,
} from "./verify";

function b64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

export function createPkcePair(): { verifier: string; challenge: string } {
  const verifier = b64url(randomBytes(64));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  return { verifier, challenge };
}

export function createState(): string {
  return b64url(randomBytes(32));
}

export function createNonce(): string {
  return b64url(randomBytes(32));
}

export function buildAuthorizeUrl(input: {
  state: string;
  nonce: string;
  codeChallenge: string;
}): string {
  const config = getSsoConfig();
  if (!config.authorizationUrl) {
    throw new SsoJwtError("SSO_AUTHORIZATION_URL belum dikonfigurasi", "not-configured");
  }
  const params = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: config.callbackUrl,
    scope: "",
    state: input.state,
    nonce: input.nonce,
    code_challenge: input.codeChallenge,
    code_challenge_method: "S256",
  });
  return `${config.authorizationUrl}?${params.toString()}`;
}

export type CodeExchangeResult = { claims: VerifiedClaims; email: string };

function tokenFrom(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const obj = data as Record<string, unknown>;
  for (const key of ["access_token", "token", "id_token"]) {
    if (typeof obj[key] === "string" && obj[key]) return obj[key] as string;
  }
  return "";
}

function subFrom(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const obj = data as Record<string, unknown>;
  if (typeof obj.sub === "string") return obj.sub;
  const user = obj.user;
  if (user && typeof user === "object" && typeof (user as Record<string, unknown>).id === "string") {
    return (user as Record<string, unknown>).id as string;
  }
  return "";
}

/** `sub` userinfo: `sub` → `user.id` → `id` (bentuk standar Supabase self). */
function userinfoSubFrom(data: unknown): string {
  const sub = subFrom(data);
  if (sub) return sub;
  if (!data || typeof data !== "object") return "";
  const id = (data as Record<string, unknown>).id;
  return typeof id === "string" ? id : "";
}

/** Timeout keras Lapis B — ±5 dtk, SATU GET, TANPA retry. */
const USERINFO_TIMEOUT_MS = 5_000;

/**
 * Lapis B (SA-HSE-0015 §4.2 / paritas HelpDesk-0012): userinfo SELF
 * `GET {SUPABASE_URL}/auth/v1/user` memakai `Bearer` access_token milik sesi
 * exchange ini + `apikey` anon (BE-only). TANPA service_role, TANPA token
 * human, TANPA kunci istimewa, TANPA retry, `cache: no-store`.
 *
 * sub respons bila ada WAJIB === sub JWT → mismatch = penolakan akses (403
 * lewat SsoAccessDeniedError), TANPA provisioning. Gagal/timeout/non-200/JSON
 * tanpa email → "" → provision tetap fail-closed `email-missing` (403).
 * Audit HANYA reason/status — TANPA email/sub/token/apikey.
 */
async function fetchUserinfoEmail(accessToken: string, expectedSub: string): Promise<string> {
  const config = getSsoConfig();
  if (!config.anonKey || !config.supabaseUrl || !accessToken) return "";

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), USERINFO_TIMEOUT_MS);
  try {
    const res = await fetch(`${config.supabaseUrl}/auth/v1/user`, {
      method: "GET",
      headers: {
        apikey: config.anonKey,
        Authorization: `Bearer ${accessToken}`,
        accept: "application/json",
      },
      cache: "no-store",
      signal: controller.signal,
    });
    if (!res.ok) {
      auditReject("userinfo-error", { status: res.status, reason: "userinfo-http" });
      return "";
    }

    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null; // response bukan JSON → anggap kosong (fail-closed)
    }
    const returnedSub = userinfoSubFrom(body);
    if (returnedSub && returnedSub !== expectedSub) {
      auditReject("sub-mismatch", { reason: "userinfo-sub" });
      throw new SsoAccessDeniedError("sub userinfo tidak cocok", expectedSub, "sub-mismatch");
    }

    const email = extractEmail(body);
    if (!email) auditReject("userinfo-empty");
    return email;
  } catch (err) {
    if (err instanceof SsoAccessDeniedError || err instanceof SsoJwtError) throw err;
    auditReject("userinfo-error", {
      reason:
        err instanceof Error && err.name === "AbortError"
          ? "userinfo-timeout"
          : "userinfo-network",
    });
    return "";
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Satu code = SATU POST. TANPA role layanan istimewa, TANPA retry, TANPA log nilai.
 * JWT diverifikasi di sini juga (kanonis = signature terverifikasi).
 * Urutan email: klaim JWT terverifikasi → body edge (extractor SAMA,
 * pertama-VALID-menang, nested user/session) → Lapis B userinfo self.
 * Request/contract edge (url/body/header) TIDAK diubah.
 */
export async function exchangeAuthCode(
  input: {
    code: string;
    codeVerifier: string;
    redirectUri?: string;
  },
  forGeneral = false,
): Promise<CodeExchangeResult> {
  const config = getSsoConfig();
  if (!config.tokenUrl) throw new SsoJwtError("SSO_TOKEN_URL belum dikonfigurasi", "not-configured");
  if (!config.anonKey) throw new SsoJwtError("SUPABASE_ANON_KEY belum dikonfigurasi", "not-configured");

  let res: Response;
  try {
    res = await fetch(config.tokenUrl, {
      method: "POST",
      headers: { apikey: config.anonKey, "content-type": "application/json" },
      body: JSON.stringify({
        grant_type: "authorization_code",
        client_id: config.clientId,
        redirect_uri: input.redirectUri ?? config.callbackUrl ?? ssoCallbackUrl(),
        code: input.code,
        code_verifier: input.codeVerifier,
      }),
      cache: "no-store",
    });
  } catch {
    auditReject("idp-reject", { reason: "network" });
    throw new SsoJwtError("edge sso-token tidak dapat dihubungi", "network");
  }
  if (!res.ok) {
    auditReject(res.status === 429 ? "throttle-429" : "idp-reject", { status: res.status });
    throw new SsoJwtError(`pertukaran code HTTP ${res.status}`, "idp-reject");
  }
  const data = (await res.json().catch(() => null)) as unknown;
  const token = tokenFrom(data);
  if (!token) {
    auditReject("idp-reject", { reason: "token-missing" });
    throw new SsoJwtError("pertukaran code tanpa token", "token-missing");
  }
  // Kripto/issuer/expiry IDENTIK; beda hanya guard role/scope untuk G1.
  const claims = forGeneral
    ? await verifySupabaseJwtForGeneral(token)
    : await verifySupabaseJwt(token);
  const exchangeSub = subFrom(data);
  if (exchangeSub && exchangeSub !== claims.sub) {
    auditReject("sub-mismatch");
    throw new SsoJwtError("sub hasil exchange tidak cocok dengan sub JWT", "sub-mismatch");
  }
  // A: klaim JWT (sudah terverifikasi) → body edge — TANPA network tambahan.
  const fromA = claims.email || extractEmail({}, data);
  // B: userinfo self HANYA bila A kosong. Token milik sesi ini sendiri;
  // fail-closed → provision yang memutuskan `email-missing` (403).
  const email = fromA || (await fetchUserinfoEmail(token, claims.sub));
  return { claims, email };
}

/** SA-HSE-0016 — jalur G1: exchange IDENTIK, verifikasi tanpa guard role. */
export function exchangeAuthCodeForGeneral(input: {
  code: string;
  codeVerifier: string;
  redirectUri?: string;
}): Promise<CodeExchangeResult> {
  return exchangeAuthCode(input, true);
}
