/**
 * Konfigurasi SSO PROD Nathara HSE (SSOT: SA-HSE-0002 § SSO Contract +
 * SA-HSE-0011 §4). SEMUA nilai env-driven via file VPS 600.
 *
 * DILARANG hardcode iss/JWKS/URL edge/klaim/secret di kode.
 * Role layanan istimewa DILARANG total — anon/publishable key BE-only.
 * Model B FINAL: initiate ke `SSO_AUTHORIZATION_URL`, exchange SEKALI-PAKAI
 * via edge `SSO_TOKEN_URL`. TANPA validasi AUD. Guard exact `admin` + `HSE`.
 */

export const HSE_REQUIRED_ROLE = "admin";
export const HSE_REQUIRED_SCOPE = "HSE";

/** Callback client tipis SA-0011 §4. Override human via `SSO_CALLBACK_URL`. */
export const CALLBACK_PATH = "/auth/callback";

export const JWKS_CACHE_TTL_MS = 10 * 60 * 1000;
export const JWKS_CACHE_TTL_MIN_MS = 60 * 1000;
export const CLOCK_SKEW_S = 60;
export const SSO_SESSION_MAX_AGE_S = 12 * 60 * 60;
export const SSO_SLIDING_THRESHOLD_S = SSO_SESSION_MAX_AGE_S / 2;
export const SSO_FLOW_MAX_AGE_S = 10 * 60;
export const SSO_SESSION_SECRET_MIN = 32;

export type SsoConfig = {
  appUrl: string;
  portalUrl: string;
  issuer: string;
  jwksUrl: string;
  roleClaim: string;
  scopeClaim: string;
  clientId: string;
  authorizationUrl: string;
  tokenUrl: string;
  logoutUrl: string;
  callbackUrl: string;
  supabaseUrl: string;
  anonKey: string;
  sessionSecret: string;
  jwksTtlMs: number;
  /** SA-HSE-0028 §5.3 — slug tenant default opsional (BUKAN secret). Kosong = fallback tepat-satu tenant aktif. */
  hseTenantSlug: string;
};

function trimSlash(v: string): string {
  return v.replace(/\/+$/, "");
}

export function appBase(): string {
  return trimSlash(process.env.APP_URL?.trim() || "http://localhost:4000");
}

export function ssoCallbackUrl(): string {
  const override = process.env.SSO_CALLBACK_URL?.trim();
  if (override) return override;
  return `${appBase()}${CALLBACK_PATH}`;
}

function resolveJwksTtlMs(): number {
  const raw = process.env.SSO_JWKS_TTL_MS?.trim();
  if (!raw) return JWKS_CACHE_TTL_MS;
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return JWKS_CACHE_TTL_MS;
  return Math.max(parsed, JWKS_CACHE_TTL_MIN_MS);
}

export function getSsoConfig(): SsoConfig {
  return {
    appUrl: appBase(),
    portalUrl: trimSlash(process.env.SSO_PORTAL_URL?.trim() || "https://sso.nathara.ac.id"),
    issuer: process.env.SSO_ISSUER_URL?.trim() || "https://sso.nathara.ac.id",
    jwksUrl:
      process.env.SSO_JWKS_URL?.trim() ||
      "https://api.nathara.ac.id/functions/v1/sso-jwks",
    roleClaim: process.env.SSO_ROLE_CLAIM?.trim() || "role",
    scopeClaim: process.env.SSO_SCOPE_CLAIM?.trim() || "scopes",
    clientId: process.env.SSO_CLIENT_ID?.trim() || "smk3",
    authorizationUrl: process.env.SSO_AUTHORIZATION_URL?.trim() || "",
    tokenUrl: process.env.SSO_TOKEN_URL?.trim() || "",
    logoutUrl: process.env.SSO_LOGOUT_URL?.trim() || "",
    callbackUrl: ssoCallbackUrl(),
    supabaseUrl: trimSlash(process.env.SUPABASE_URL?.trim() || "https://api.nathara.ac.id"),
    anonKey: process.env.SUPABASE_ANON_KEY?.trim() || "",
    sessionSecret: process.env.HSE_APP_SECRET?.trim() || "",
    jwksTtlMs: resolveJwksTtlMs(),
    hseTenantSlug: getHseTenantSlug(),
  };
}

/**
 * SA-HSE-0028 §5.3/D-N2a — slug tenant default dari env (trim; TANPA default
 * id/slug di kode). Kosong → helper memakai fallback tepat-satu tenant aktif;
 * 0 atau 2+ tenant aktif = fail-closed (tanpa insert).
 */
export function getHseTenantSlug(): string {
  return process.env.HSE_TENANT_SLUG?.trim() || "";
}

export class SsoNotConfiguredError extends Error {
  constructor(detail: string) {
    super(`[sso] belum dikonfigurasi: ${detail}. Hubungi admin HSE.`);
    this.name = "SsoNotConfiguredError";
  }
}

/** Fail-closed: endpoint/secret wajib ada; TANPA fallback/tebakan. */
export function requireSsoConfig(config: SsoConfig): void {
  const missing: string[] = [];
  if (!config.authorizationUrl) missing.push("SSO_AUTHORIZATION_URL");
  if (!config.tokenUrl) missing.push("SSO_TOKEN_URL");
  if (!config.clientId) missing.push("SSO_CLIENT_ID");
  if (!config.issuer) missing.push("SSO_ISSUER_URL");
  if (!config.jwksUrl) missing.push("SSO_JWKS_URL");
  if (!config.anonKey) missing.push("SUPABASE_ANON_KEY");
  if (!config.sessionSecret) missing.push("HSE_APP_SECRET");
  if (missing.length > 0) throw new SsoNotConfiguredError(`env hilang: ${missing.join(", ")}`);
  if (config.sessionSecret.length < SSO_SESSION_SECRET_MIN) {
    throw new SsoNotConfiguredError(
      `HSE_APP_SECRET minimal ${SSO_SESSION_SECRET_MIN} karakter (file VPS 600)`,
    );
  }
  if (config.jwksTtlMs < JWKS_CACHE_TTL_MIN_MS) {
    throw new SsoNotConfiguredError("TTL cache JWKS di bawah floor 60 dtk");
  }
}
