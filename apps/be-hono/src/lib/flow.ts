/**
 * Alur SSO Model B FINAL (SA-HSE-0011 §4 / SA-HSE-0002):
 * - PKCE S256 + state + nonce dibuat & disimpan DI BE (cookie alur).
 * - Initiate 302 ke `SSO_AUTHORIZATION_URL` (env VPS, TANPA tebakan/discovery).
 *   Kontrak query TETAP: response_type=code, client_id=smk3, redirect_uri exact,
 *   scope KOSONG, state, nonce, code_challenge, code_challenge_method=S256.
 * - Exchange SEKALI-PAKAI via edge `SSO_TOKEN_URL`: header `apikey` anon
 *   (BE-only, TANPA role layanan istimewa), body exact. TANPA retry code lama.
 */
import { createHash, randomBytes } from "node:crypto";
import { getSsoConfig, ssoCallbackUrl } from "./config";
import { auditReject } from "./audit";
import { SsoJwtError, verifySupabaseJwt, type VerifiedClaims } from "./verify";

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

function emailFrom(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const user = (data as Record<string, unknown>).user;
  if (user && typeof user === "object") {
    const email = (user as Record<string, unknown>).email;
    if (typeof email === "string") return email;
  }
  return "";
}

/**
 * Satu code = SATU POST. TANPA role layanan istimewa, TANPA retry, TANPA log nilai.
 * JWT diverifikasi di sini juga (kanonis = signature terverifikasi).
 */
export async function exchangeAuthCode(input: {
  code: string;
  codeVerifier: string;
  redirectUri?: string;
}): Promise<CodeExchangeResult> {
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
  const claims = await verifySupabaseJwt(token);
  const exchangeSub = subFrom(data);
  if (exchangeSub && exchangeSub !== claims.sub) {
    auditReject("sub-mismatch");
    throw new SsoJwtError("sub hasil exchange tidak cocok dengan sub JWT", "sub-mismatch");
  }
  return { claims, email: claims.email || emailFrom(data) };
}
