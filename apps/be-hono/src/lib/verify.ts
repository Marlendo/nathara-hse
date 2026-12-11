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
  /** Label audit stabil (role-mismatch | scope-missing | claim-shape). TANPA nilai sensitif. */
  readonly auditReason?: string;
  constructor(reason?: string, sub?: string, auditReason?: string) {
    super(
      `[sso] Akun Anda tidak memiliki akses HSE — hubungi admin.${reason ? ` (${reason})` : ""}`,
    );
    this.name = "SsoAccessDeniedError";
    this.sub = sub;
    this.auditReason = auditReason;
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

/**
 * Label audit stabil — TANPA nilai klaim/email/sub/token (SA-HSE-0014 §8.2).
 * `email-missing` dipakai di route exchange (SsoEmailLinkRequiredError).
 */
export type RoleScopeRejectReason = "role-mismatch" | "scope-missing" | "claim-shape";
export type RoleScopeResult =
  | { ok: true; role: string; scope: string }
  | { ok: false; reason: RoleScopeRejectReason };

/** Pemisah multi-nilai: spasi/koma PLUS `;` dan `|` (perluasan SA-HSE-0014 §8.1c). */
const CLAIM_SEPARATOR = /[\s,;|]+/;

/** Ambil nilai pada path dotted (`app_metadata.scope`); `undefined` bila bukan objek. */
function claimAt(payload: Record<string, unknown>, path: string): unknown {
  let cur: unknown = payload;
  for (const part of path.split(".")) {
    if (cur === null || typeof cur !== "object" || Array.isArray(cur)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/** Kandidat PERTAMA yang benar-benar ada (bukan `undefined`) yang menang. */
function firstPresent(payload: Record<string, unknown>, paths: string[]): unknown {
  for (const path of paths) {
    const value = claimAt(payload, path);
    if (value !== undefined) return value;
  }
  return undefined;
}

/**
 * Ekstraksi email Lapis A — paritas HelpDesk (SA-HSE-0015 §4.1).
 * Kandidat berurutan: PERTAMA yang VALID menang (BUKAN pertama yang hadir):
 * `email` → `user.email` → `user_metadata.email` → `app_metadata.email` →
 * `emails[]` (item pertama valid) → `upn` → `preferred_username` (wajib @).
 *
 * Argumen `data` opsional = body edge (bukan request): path root + nested
 * `user` / `session.user` / `data.user` / `claims` memakai kandidat SAMA.
 * Request/body/header edge DAN IdP/redirect_uri TIDAK diubah — ini pembacaan
 * saja. `normalizeEmail` tetap fail-closed per kandidat (format @ + titik),
 * tetapi kandidat invalid TIDAK mengunci hasil: lanjut ke kandidat berikutnya.
 * Trim + lowercase terjadi di sini; TIDAK ADA nilai email/sub/token yang
 * dicatat ke log (pemanggil hanya memakai label reason stabil).
 */
const EMAIL_FORMAT = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const email = raw.trim().toLowerCase();
  if (!email || !EMAIL_FORMAT.test(email)) return "";
  return email;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function emailFromRecord(obj: Record<string, unknown> | null): string {
  if (!obj) return "";
  const candidates: Array<() => string> = [
    () => normalizeEmail(obj.email),
    () => normalizeEmail(claimAt(obj, "user.email")),
    () => normalizeEmail(claimAt(obj, "user_metadata.email")),
    () => normalizeEmail(claimAt(obj, "app_metadata.email")),
    () => {
      const emails = obj.emails;
      if (!Array.isArray(emails)) return "";
      for (const item of emails) {
        const email = normalizeEmail(item);
        if (email) return email;
      }
      return "";
    },
    () => normalizeEmail(obj.upn),
    () => normalizeEmail(obj.preferred_username),
  ];
  for (const candidate of candidates) {
    const email = candidate();
    if (email) return email;
  }
  return "";
}

export function extractEmail(payload: unknown, data?: unknown): string {
  const fromPayload = emailFromRecord(asRecord(payload));
  if (fromPayload) return fromPayload;
  if (data === undefined) return "";
  const root = asRecord(data);
  if (!root) return "";
  const user = asRecord(root.user);
  const session = asRecord(root.session);
  const sessionUser = asRecord(session?.user);
  const inner = asRecord(root.data);
  const innerUser = asRecord(inner?.user);
  const claims = asRecord(root.claims);
  const claimsUser = asRecord(claims?.user);
  for (const obj of [root, user, session, sessionUser, inner, innerUser, claims, claimsUser]) {
    const email = emailFromRecord(obj);
    if (email) return email;
  }
  return "";
}

/**
 * Terima `string | string[]`; tiap elemen array boleh multi-nilai (gabung lalu
 * split). `null` = bentuk klaim salah (number/object/null) → pemanggil memberi
 * reason `claim-shape`. Elemen array bukan-string DIABAIKAN — tidak pernah
 * dipaksa jadi token (tidak melonggarkan guard).
 *
 * Split-then-`===` (BUKAN `String.includes` mentah) mencegah bypass substring:
 * `"HSEX"`, `"XHSE"`, `"HSE2"`, `"hse"` TIDAK pernah sama dengan `"HSE"`.
 */
function claimTokens(raw: unknown): string[] | null {
  if (typeof raw === "string") return raw.split(CLAIM_SEPARATOR).filter(Boolean);
  if (Array.isArray(raw)) {
    const tokens: string[] = [];
    for (const item of raw) {
      if (typeof item === "string") tokens.push(...item.split(CLAIM_SEPARATOR).filter(Boolean));
    }
    return tokens;
  }
  return null;
}

/**
 * Ekstraksi role + scope — perluasan LOKASI/TIPE klaim SA-HSE-0014 §8.1
 * (cermin HelpDesk-0011 §4). Guard EXACT case-sensitive TETAP di hilir: sesi
 * hanya menyimpan normalisasi tunggal `{role:"admin", scope:"HSE"}`.
 *
 * Prioritas (first-present-wins, fail-closed):
 *   scope: config.scopeClaim → "scope" → "scopes" → app_metadata.scope(s) → user_metadata.scope(s)
 *   role:  config.roleClaim  → "role"  → app_metadata.role → user_metadata.role
 */
export function extractRoleScope(
  payload: Record<string, unknown>,
  config: SsoConfig = getSsoConfig(),
): RoleScopeResult {
  const roleRaw = firstPresent(payload, [
    config.roleClaim,
    "role",
    "app_metadata.role",
    "user_metadata.role",
  ]);
  const roleTokens = claimTokens(roleRaw);
  if (roleTokens === null) return { ok: false, reason: "claim-shape" };
  if (!roleTokens.includes(HSE_REQUIRED_ROLE)) return { ok: false, reason: "role-mismatch" };

  const scopeRaw = firstPresent(payload, [
    config.scopeClaim,
    "scope",
    "scopes",
    "app_metadata.scope",
    "app_metadata.scopes",
    "user_metadata.scope",
    "user_metadata.scopes",
  ]);
  const scopeTokens = claimTokens(scopeRaw);
  if (scopeTokens === null) return { ok: false, reason: "claim-shape" };
  if (!scopeTokens.includes(HSE_REQUIRED_SCOPE)) return { ok: false, reason: "scope-missing" };

  return { ok: true, role: HSE_REQUIRED_ROLE, scope: HSE_REQUIRED_SCOPE };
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

/**
 * SA-HSE-0016 — pembacaan role/scope MENTAH tanpa guard admin/HSE. Dipakai
 * HANYA oleh jalur umum G1. Token-boundary exact TETAP dipertahankan: hanya
 * klaim `admin` + `HSE` persis yang dinormalisasi; `HSEX`/`hse`/`ADMIN`
 * tidak pernah berubah menjadi kredensial A1 (regresi 0014-T5).
 */
export function extractRawRoleScope(
  payload: Record<string, unknown>,
  config: SsoConfig = getSsoConfig(),
): { role: string; scope: string } {
  const roleRaw = firstPresent(payload, [
    config.roleClaim,
    "role",
    "app_metadata.role",
    "user_metadata.role",
  ]);
  const scopeRaw = firstPresent(payload, [
    config.scopeClaim,
    "scope",
    "scopes",
    "app_metadata.scope",
    "app_metadata.scopes",
    "user_metadata.scope",
    "user_metadata.scopes",
  ]);
  const roles = claimTokens(roleRaw) ?? [];
  const scopes = claimTokens(scopeRaw) ?? [];
  if (roles.includes(HSE_REQUIRED_ROLE) && scopes.includes(HSE_REQUIRED_SCOPE)) {
    return { role: HSE_REQUIRED_ROLE, scope: HSE_REQUIRED_SCOPE };
  }
  return { role: (roles[0] ?? "").slice(0, 64), scope: (scopes[0] ?? "").slice(0, 64) };
}

async function verifyInner(token: string, enforceRoleScope = true): Promise<VerifiedClaims> {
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
  // A1: guard exact TIDAK berubah. G1: kripto/iss/exp SAMA, role/scope dibaca
  // apa adanya supaya detect-role pasca-exchange bisa membedakan pengguna.
  let role: string;
  let scope: string;
  if (enforceRoleScope) {
    const mapped = extractRoleScope(payload, config);
    if (!mapped.ok) {
      auditReject("role-scope", { reason: mapped.reason });
      throw new SsoAccessDeniedError(
        `klaim role/scopes bukan admin+HSE exact (${mapped.reason})`,
        payload.sub,
        mapped.reason,
      );
    }
    role = mapped.role;
    scope = mapped.scope;
  } else {
    const raw = extractRawRoleScope(payload, config);
    role = raw.role;
    scope = raw.scope;
  }
  const email = extractEmail(payload);
  const name =
    (typeof payload.name === "string" && payload.name.trim()) ||
    (typeof payload.preferred_username === "string" && payload.preferred_username.trim()) ||
    null;
  return { sub: payload.sub, email, name, role, scope, iat, exp };
}

export async function verifySupabaseJwt(token: string): Promise<VerifiedClaims> {
  try {
    return await verifyInner(token, true);
  } catch (err) {
    if (err instanceof SsoJwtError) auditReject("jwt-invalid", { reason: err.code });
    throw err;
  }
}

/**
 * SA-HSE-0016 — verifikasi kriptografi IDENTIK (RS256/JWKS prod cache key-only,
 * iss exact, skew ±60 dtk, TANPA AUD), TANPA guard role/scope.
 */
export async function verifySupabaseJwtForGeneral(token: string): Promise<VerifiedClaims> {
  try {
    return await verifyInner(token, false);
  } catch (err) {
    if (err instanceof SsoJwtError) auditReject("jwt-invalid", { reason: err.code });
    throw err;
  }
}
