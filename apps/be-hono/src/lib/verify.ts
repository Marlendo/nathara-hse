/**
 * Verifikasi JWT RS256 prod via JWKS + cache KUNCI-SAJA (SA-HSE-0011 §4).
 * `node:crypto` saja — TANPA dep baru di luar allow-list §12 (jadi TANPA jose).
 *
 * - RS256 wajib (tolak none/HS256/alg lain).
 * - JWKS di-cache 10 menit (floor 60 dtk), 1x retry bila `kid` tak dikenal.
 * - Cek `iss` exact + expiry/nbf/iat skew ±60 dtk. **TANPA AUD.**
 * - Guard kanonis `role == 'admin' AND scopes includes 'HSE'` exact, default-deny.
 * - Label log HANYA cabang numerik, TANPA token/code/email/state/secret.
 */
import { createPublicKey, createVerify, type JsonWebKey } from "node:crypto";
import {
  CLOCK_SKEW_S,
  HSE_REQUIRED_ROLE,
  HSE_REQUIRED_SCOPE,
  getSsoConfig,
  requireSsoConfig,
  type SsoConfig,
} from "./config";
import { auditReject } from "./audit";

export class SsoJwtError extends Error {
  readonly code: string;
  constructor(reason: string, code = "jwt-invalid") {
    super(`[sso] token SSO tidak valid: ${reason}`);
    this.name = "SsoJwtError";
    this.code = code;
  }
}

export class SsoAccessDeniedError extends Error {
  readonly sub?: string;
  constructor(reason?: string, sub?: string) {
    super(
      `[sso] Akun Anda tidak memiliki akses HSE — hubungi admin.${reason ? ` (${reason})` : ""}`,
    );
    this.name = "SsoAccessDeniedError";
    this.sub = sub;
  }
}

export type VerifiedClaims = {
  sub: string;
  email: string;
  name: string | null;
  role: string;
  scope: string;
  iat: number;
  exp: number;
};

type JwksKey = { kty: string; kid?: string; use?: string; alg?: string; [k: string]: unknown };
type JwksCache = { keys: JwksKey[]; fetchedAt: number };

let jwksCache: JwksCache | null = null;
let jwksUrlCached = "";

export function __testResetJwksCache(): void {
  jwksCache = null;
  jwksUrlCached = "";
}

async function fetchJwksKeys(jwksUrl: string): Promise<JwksKey[]> {
  let res: Response;
  try {
    res = await fetch(jwksUrl, { headers: { accept: "application/json" } });
  } catch {
    throw new SsoJwtError("JWKS prod tidak dapat dihubungi", "jwks-network");
  }
  if (!res.ok) throw new SsoJwtError(`JWKS prod HTTP ${res.status}`, "jwks-http");
  const data = (await res.json()) as { keys?: unknown };
  if (!data || !Array.isArray(data.keys) || data.keys.length === 0) {
    throw new SsoJwtError("JWKS prod kosong", "jwks-empty");
  }
  return data.keys as JwksKey[];
}

async function getJwksKeys(config: SsoConfig, forceRefresh: boolean): Promise<JwksKey[]> {
  const fresh =
    jwksCache &&
    jwksUrlCached === config.jwksUrl &&
    Date.now() - jwksCache.fetchedAt < config.jwksTtlMs;
  if (fresh && !forceRefresh) return jwksCache!.keys;
  const keys = await fetchJwksKeys(config.jwksUrl);
  jwksCache = { keys, fetchedAt: Date.now() };
  jwksUrlCached = config.jwksUrl;
  return keys;
}

function parseSegment<T>(segment: string, label: string): T {
  try {
    return JSON.parse(Buffer.from(segment, "base64url").toString("utf8")) as T;
  } catch {
    throw new SsoJwtError(`${label} JWT tidak dapat diparse`, `${label}-parse`);
  }
}

function verifyRs256(signingInput: string, signature: Buffer, key: JwksKey): boolean {
  try {
    const publicKey = createPublicKey({ key: key as JsonWebKey, format: "jwk" });
    return createVerify("RSA-SHA256").update(signingInput).verify(publicKey, signature);
  } catch {
    return false;
  }
}

function pickCandidates(keys: JwksKey[], kid: string | undefined): JwksKey[] {
  const rsa = keys.filter((k) => k.kty === "RSA");
  return kid ? rsa.filter((k) => k.kid === kid) : rsa;
}

/** Klaim role + scopes — EXACT, case-sensitive, tanpa normalisasi. */
export function extractRoleScope(
  payload: Record<string, unknown>,
  config: SsoConfig = getSsoConfig(),
): { role: string; scope: string } | null {
  const role = payload[config.roleClaim];
  if (typeof role !== "string" || role !== HSE_REQUIRED_ROLE) return null;
  const raw = payload[config.scopeClaim];
  const scopes = Array.isArray(raw)
    ? raw.filter((s): s is string => typeof s === "string")
    : typeof raw === "string"
      ? raw.split(/[\s,]+/).filter(Boolean)
      : [];
  if (!scopes.includes(HSE_REQUIRED_SCOPE)) return null;
  return { role: HSE_REQUIRED_ROLE, scope: HSE_REQUIRED_SCOPE };
}

function checkTimeClaims(payload: Record<string, unknown>): { iat: number; exp: number } {
  const nowS = Math.floor(Date.now() / 1000);
  const exp = payload.exp;
  const nbf = payload.nbf;
  const iat = payload.iat;
  if (typeof exp !== "number") throw new SsoJwtError("klaim exp hilang", "exp-missing");
  if (exp + CLOCK_SKEW_S <= nowS) throw new SsoJwtError("token kedaluwarsa", "expired");
  if (typeof nbf === "number" && nbf - CLOCK_SKEW_S > nowS) {
    throw new SsoJwtError("token belum berlaku (nbf)", "nbf");
  }
  if (typeof iat === "number" && iat - CLOCK_SKEW_S > nowS) {
    throw new SsoJwtError("token dari masa depan (iat)", "iat");
  }
  return { iat: typeof iat === "number" ? iat : 0, exp };
}

/** Model B FINAL: `iss` exact WAJIB; AUD SENGAJA TIDAK DIVALIDASI. */
function checkIssuer(payload: Record<string, unknown>, config: SsoConfig): void {
  if (payload.iss !== config.issuer) throw new SsoJwtError("issuer tidak cocok", "issuer");
}

async function verifyInner(token: string): Promise<VerifiedClaims> {
  const config = getSsoConfig();
  requireSsoConfig(config);

  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new SsoJwtError("format token bukan JWT", "format");
  }
  const [hB64, pB64, sB64] = parts as [string, string, string];
  const header = parseSegment<{ alg?: unknown; kid?: unknown }>(hB64, "header");
  if (header.alg !== "RS256") {
    throw new SsoJwtError(`algoritma ditolak: ${String(header.alg ?? "?")} (wajib RS256)`, "algorithm");
  }
  const kid = typeof header.kid === "string" ? header.kid : undefined;
  const signingInput = `${hB64}.${pB64}`;
  const signature = Buffer.from(sB64, "base64url");

  let ok = false;
  for (const key of pickCandidates(await getJwksKeys(config, false), kid)) {
    if (verifyRs256(signingInput, signature, key)) {
      ok = true;
      break;
    }
  }
  if (!ok) {
    // kid tak dikenal (rotasi) → refresh sekali lalu coba semua RSA key.
    for (const key of pickCandidates(await getJwksKeys(config, true), undefined)) {
      if (verifyRs256(signingInput, signature, key)) {
        ok = true;
        break;
      }
    }
  }
  if (!ok) throw new SsoJwtError("signature tidak valid", "signature");

  const payload = parseSegment<Record<string, unknown>>(pB64, "payload");
  if (typeof payload.sub !== "string" || !payload.sub) {
    throw new SsoJwtError("klaim sub hilang", "sub-missing");
  }
  checkIssuer(payload, config);
  const { iat, exp } = checkTimeClaims(payload);
  const mapped = extractRoleScope(payload, config);
  if (!mapped) {
    auditReject("role-scope");
    throw new SsoAccessDeniedError("klaim role/scopes bukan admin+HSE exact", payload.sub);
  }
  const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  const name =
    (typeof payload.name === "string" && payload.name.trim()) ||
    (typeof payload.preferred_username === "string" && payload.preferred_username.trim()) ||
    null;
  return { sub: payload.sub, email, name, role: mapped.role, scope: mapped.scope, iat, exp };
}

export async function verifySupabaseJwt(token: string): Promise<VerifiedClaims> {
  try {
    return await verifyInner(token);
  } catch (err) {
    if (err instanceof SsoJwtError) auditReject("jwt-invalid", { reason: err.code });
    throw err;
  }
}
