/**
 * Sesi aplikasi HSE — cookie HMAC-SHA256 `hse-session` (httpOnly, SameSite=Lax,
 * Secure bila APP_URL https). Umur 12 jam, sliding re-issue bila sisa < 6 jam
 * (identitas SAMA, exp di-reset; gagal → sesi lama tetap sah s/d exp).
 * Secret HANYA `HSE_APP_SECRET` ≥32 char via file VPS 600 (TANPA fallback).
 *
 * Cookie alur login 3x (state [+nonce], verifier, next), 10 menit, bertanda
 * tangan & terikat `state` yang sama. TIDAK ADA token/code/verifier di FE.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import {
  SSO_FLOW_MAX_AGE_S,
  SSO_SESSION_MAX_AGE_S,
  SSO_SESSION_SECRET_MIN,
  SSO_SLIDING_THRESHOLD_S,
  getSsoConfig,
  requireSsoConfig,
} from "./config";

export const SSO_SESSION_COOKIE = "hse-session";
export const SSO_STATE_COOKIE = "hse-sso-state";
export const SSO_VERIFIER_COOKIE = "hse-sso-verifier";
export const SSO_NEXT_COOKIE = "hse-sso-next";

export type SsoSession = {
  userId: string;
  supabaseSub: string;
  email: string;
  name: string;
  role: string;
  scope: string;
};

type SessionPayload = SsoSession & { iat: number; exp: number };

function secret(): string {
  const s = getSsoConfig().sessionSecret;
  if (!s || s.length < SSO_SESSION_SECRET_MIN) {
    throw new Error(
      `[sso] HSE_APP_SECRET wajib ≥${SSO_SESSION_SECRET_MIN} char via file VPS`,
    );
  }
  return s;
}

function encode(payload: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", secret()).update(body).digest("base64url");
  return `v1.${body}.${sig}`;
}

function decode<T>(signed: string): T | null {
  const parts = signed.split(".");
  if (parts.length !== 3 || parts[0] !== "v1" || !parts[1] || !parts[2]) return null;
  let sig: Buffer;
  let expected: Buffer;
  try {
    sig = Buffer.from(parts[2], "base64url");
    expected = Buffer.from(createHmac("sha256", secret()).update(parts[1]).digest("base64url"), "base64url");
  } catch {
    return null;
  }
  if (sig.length !== expected.length || !timingSafeEqual(sig, expected)) return null;
  try {
    return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

function useSecureCookies(): boolean {
  const appUrl = process.env.APP_URL ?? "";
  if (appUrl.startsWith("https://")) return true;
  if (appUrl.startsWith("http://")) return false;
  return process.env.NODE_ENV === "production";
}

function flags(maxAgeS: number): string {
  return `Path=/; Max-Age=${maxAgeS}; HttpOnly; SameSite=Lax${useSecureCookies() ? "; Secure" : ""}`;
}

function clear(name: string): string {
  return `${name}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${useSecureCookies() ? "; Secure" : ""}`;
}

export function parseCookies(header: string | null): Map<string, string> {
  const jar = new Map<string, string>();
  if (!header) return jar;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0) jar.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  return jar;
}

export function createSsoSessionCookie(session: SsoSession): string {
  requireSsoConfig(getSsoConfig());
  const nowS = Math.floor(Date.now() / 1000);
  const value = encode({ ...session, iat: nowS, exp: nowS + SSO_SESSION_MAX_AGE_S });
  return `${SSO_SESSION_COOKIE}=${value}; ${flags(SSO_SESSION_MAX_AGE_S)}`;
}

function payloadFromCookie(raw: string | undefined): SessionPayload | null {
  if (!raw) return null;
  const p = decode<Partial<SessionPayload>>(raw);
  if (
    !p ||
    typeof p.userId !== "string" ||
    typeof p.supabaseSub !== "string" ||
    typeof p.email !== "string" ||
    typeof p.exp !== "number"
  ) {
    return null;
  }
  if (p.exp * 1000 <= Date.now()) return null;
  return p as SessionPayload;
}

export function readSsoSession(cookieHeader: string | null): SsoSession | null {
  const p = payloadFromCookie(parseCookies(cookieHeader).get(SSO_SESSION_COOKIE));
  if (!p) return null;
  return {
    userId: p.userId,
    supabaseSub: p.supabaseSub,
    email: p.email,
    name: typeof p.name === "string" ? p.name : "",
    role: typeof p.role === "string" ? p.role : "",
    scope: typeof p.scope === "string" ? p.scope : "",
  };
}

/** Sliding: sisa < 6 jam → re-sign identitas SAMA, exp = now + 12 jam. */
export function slidingSsoCookie(cookieHeader: string | null): string | null {
  const p = payloadFromCookie(parseCookies(cookieHeader).get(SSO_SESSION_COOKIE));
  if (!p) return null;
  const nowS = Math.floor(Date.now() / 1000);
  if (p.exp - nowS >= SSO_SLIDING_THRESHOLD_S) return null;
  try {
    return createSsoSessionCookie({
      userId: p.userId,
      supabaseSub: p.supabaseSub,
      email: p.email,
      name: typeof p.name === "string" ? p.name : "",
      role: typeof p.role === "string" ? p.role : "",
      scope: typeof p.scope === "string" ? p.scope : "",
    });
  } catch {
    return null;
  }
}

export function withSlidingSsoSession<T extends Response>(response: T, cookieHeader: string | null): T {
  const rotated = slidingSsoCookie(cookieHeader);
  if (rotated) response.headers.append("set-cookie", rotated);
  return response;
}

export function clearSsoSessionCookie(): string {
  return clear(SSO_SESSION_COOKIE);
}

/* ---------- Cookie alur login (3x, 10 mnt, nonce di dalam cookie state) ---------- */

export function createSsoFlowCookies(input: {
  state: string;
  nonce: string;
  verifier: string;
  next: string;
}): string[] {
  const iat = Date.now();
  return [
    `${SSO_STATE_COOKIE}=${encode({ state: input.state, nonce: input.nonce, iat })}; ${flags(SSO_FLOW_MAX_AGE_S)}`,
    `${SSO_VERIFIER_COOKIE}=${encode({ verifier: input.verifier, state: input.state, iat })}; ${flags(SSO_FLOW_MAX_AGE_S)}`,
    `${SSO_NEXT_COOKIE}=${encode({ next: input.next, state: input.state, iat })}; ${flags(SSO_FLOW_MAX_AGE_S)}`,
  ];
}

export type SsoFlowCookies = { state: string; verifier: string; next: string };

export function readSsoFlowCookies(cookieHeader: string | null): SsoFlowCookies | null {
  const jar = parseCookies(cookieHeader);
  const s = decode<{ state: string; iat: number }>(jar.get(SSO_STATE_COOKIE) ?? "");
  const v = decode<{ verifier: string; state: string; iat: number }>(
    jar.get(SSO_VERIFIER_COOKIE) ?? "",
  );
  const n = decode<{ next: string; state: string; iat: number }>(jar.get(SSO_NEXT_COOKIE) ?? "");
  if (!s || !v || !n || !s.state || s.state !== v.state || s.state !== n.state) return null;
  if (Date.now() - s.iat > SSO_FLOW_MAX_AGE_S * 1000) return null;
  return { state: s.state, verifier: v.verifier, next: n.next };
}

export function clearSsoFlowCookies(): string[] {
  return [SSO_STATE_COOKIE, SSO_VERIFIER_COOKIE, SSO_NEXT_COOKIE].map(clear);
}

/* ---------- SA-HSE-0016 §5 — allowlist `next` TERTUTUP (FE disinkronkan) ---------- */

/** Sentinel kelas-C (generik): penanda di cookie alur, BUKAN path navigasi. */
export const SSO_DETECT_NEXT = "__detect__";

/** Rute umum G1 — dipakai exchange untuk memilih provision cabang umum. */
const GENERAL_NEXT = [
  "/dashboard",
  "/notifications",
  "/account",
  "/help",
  "/training/learn",
  "/training/library",
  "/search",
  "/feed",
] as const;

/**
 * Allowlist keluarga rute internal. DILARANG wildcard: path luar/host/stub/
 * publik/auth ditolak. `?next=/incidents` internal (B dipertahankan),
 * lalu provision A1 memutuskan 403 untuk non-HSE (fail-closed eksplisit).
 *
 * SA-HSE-0022 — `/admin` + `/platform` DIHAPUS dari allowlist (FE disinkronkan);
 * `?next` usang jatuh ke fallback `/dashboard`, bukan ke 404.
 */
const INTERNAL_NEXT = [
  ...GENERAL_NEXT,
  "/training",
  "/incidents",
  "/corrective-actions",
  "/hazard-assessments",
  "/inspections",
  "/equipment",
  "/locations",
  "/people",
  "/ppe",
  "/documents",
  "/compliance",
  "/journals",
  "/reports",
  "/apps",
  "/assistant",
  "/insights",
  "/tools",
  "/kiosk-history",
] as const;

function internalNext(raw: string): boolean {
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.length > 2048) return false;
  if (raw.includes("\\") || /[\u0000-\u0020\u007f]/.test(raw)) return false;
  const path = raw.split("?")[0] ?? "";
  return INTERNAL_NEXT.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

/** Anti open-redirect: HANYA keluarga di allowlist; sisanya → konstanta `/dashboard`. */
export function safeNext(raw: string | null | undefined): string {
  if (!raw || !internalNext(raw)) return "/dashboard";
  return raw;
}

/** Klasifikasi saat initiate: absen/invalid → sentinel detect-role (kelas C). */
export function classifyNext(raw: string | null | undefined): string {
  if (typeof raw !== "string" || !internalNext(raw)) return SSO_DETECT_NEXT;
  return raw;
}

/** True bila nilai cookie alur adalah sentinel detect-role. */
export function isDetectNext(raw: string | null | undefined): boolean {
  return raw === SSO_DETECT_NEXT;
}

/** True bina rute umum G1 (bukan `/training` global / A1). */
export function isGeneralNext(raw: string | null | undefined): boolean {
  if (typeof raw !== "string" || !internalNext(raw)) return false;
  const path = raw.split("?")[0] ?? "";
  return GENERAL_NEXT.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}
