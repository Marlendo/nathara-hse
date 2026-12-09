/**
 * B2-8 — WOPI token server-side SAJA (SA-HSE-0012 §5/§7.2).
 *
 * Token HMAC-SHA256 dengan kunci turunan HKDF `HSE_APP_SECRET` (SAMA dengan
 * sesi; NOL env/secret baru), TTL 12 jam, terikat SATU fileId + user + izin
 * tulis. Dibuat HANYA di BE Hono; FE menerima URL editor jadi (tidak pernah
 * melihat/menyimpan kredensial). TANPA fallback secret, TANPA log token.
 *
 * Discovery Collabora dibaca sekali per permintaan (bounded 1 MB, tanpa dep
 * XML parser) — gagal = fail-closed 503, BUKAN mengarang URL editor.
 */
import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { auditReject } from "./audit";
import { getSsoConfig, SSO_SESSION_SECRET_MIN } from "./config";

const HKDF_INFO = "nathara-hse.wopi.v1";
const GRANT_VERSION = 1;
const MAX_TOKEN_LENGTH = 4096;
const MAX_DISCOVERY_BYTES = 1024 * 1024;
const DISCOVERY_TIMEOUT_MS = 8000;
const MAX_NAME_LENGTH = 200;

export const WOPI_TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

export type WopiTarget = "document" | "lesson" | "content_item";

export type WopiGrant = {
  fileId: string;
  userId: string;
  userName: string;
  target: WopiTarget;
  targetId: string;
  canWrite: boolean;
  iat: number;
  exp: number;
};

let cachedKey: Buffer | null = null;

function secretKey(): Buffer {
  const secret = getSsoConfig().sessionSecret;
  if (!secret || secret.length < SSO_SESSION_SECRET_MIN) {
    throw new Error("[wopi] HSE_APP_SECRET wajib ≥32 char via file VPS 600");
  }
  cachedKey ??= Buffer.from(
    hkdfSync("sha256", Buffer.from(secret), Buffer.alloc(0), Buffer.from(HKDF_INFO), 32),
  );
  return cachedKey;
}

function sign(payload: string): Buffer {
  return createHmac("sha256", secretKey()).update(payload).digest();
}

function boundedString(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}

function safeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

/** Byte-size aman untuk body discovery tanpa mengubah encoding asal. */
function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

/** Collabora WAJIB dikonfigurasi eksplisit — kosong = editor dimatikan. */
export function wopiConfigured(): boolean {
  return Boolean(
    process.env.COLLABORA_URL?.trim() && process.env.COLLABORA_WOPI_URL?.trim(),
  );
}

export function wopiCallbackBase(): string {
  return (process.env.COLLABORA_WOPI_URL ?? "").trim().replace(/\/+$/, "");
}

export function mintWopiToken(
  input: Omit<WopiGrant, "iat" | "exp">,
  now = Date.now(),
): { token: string; exp: number } {
  if (!Number.isSafeInteger(now)) throw new Error("[wopi] waktu terbit tidak valid");
  const exp = now + WOPI_TOKEN_TTL_MS;
  const payload = Buffer.from(
    JSON.stringify({ v: GRANT_VERSION, iat: now, exp, ...input }),
  ).toString("base64url");
  return { token: `${payload}.${sign(payload).toString("base64url")}`, exp };
}

/** Verifikasi tanda tangan + ikatan fileId; TANPA detail token di log. */
export function verifyWopiToken(
  token: string,
  fileId: string,
  now = Date.now(),
): WopiGrant | null {
  const reject = (): null => {
    auditReject("wopi-token-invalid");
    return null;
  };
  if (!boundedString(token, MAX_TOKEN_LENGTH) || !Number.isSafeInteger(now)) return reject();
  const dot = token.indexOf(".");
  if (dot <= 0 || dot !== token.lastIndexOf(".") || dot === token.length - 1) return reject();

  const payload = token.slice(0, dot);
  let expected: Buffer;
  let provided: Buffer;
  try {
    expected = sign(payload);
    provided = Buffer.from(token.slice(dot + 1), "base64url");
  } catch {
    return reject();
  }
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) return reject();

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return reject();
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return reject();
  const g = parsed as Partial<WopiGrant> & { v?: unknown };
  if (
    g.v !== GRANT_VERSION ||
    !boundedString(g.fileId, 100) ||
    !boundedString(g.userId, 200) ||
    !boundedString(g.userName, MAX_NAME_LENGTH) ||
    !boundedString(g.targetId, 100) ||
    (g.target !== "document" && g.target !== "lesson" && g.target !== "content_item") ||
    typeof g.canWrite !== "boolean" ||
    !safeInteger(g.iat) ||
    !safeInteger(g.exp) ||
    g.exp <= g.iat ||
    g.exp - g.iat > WOPI_TOKEN_TTL_MS ||
    g.exp <= now
  ) {
    return reject();
  }
  if (g.fileId !== fileId) return reject();
  return {
    fileId: g.fileId,
    userId: g.userId,
    userName: g.userName,
    target: g.target,
    targetId: g.targetId,
    canWrite: g.canWrite,
    iat: g.iat,
    exp: g.exp,
  };
}

/** Ambil action URL edit dari discovery Collabora (regex bounded, TANPA dep). */
async function discoverEditUrl(app: "text" | "presentation"): Promise<string | null> {
  const rawBase = process.env.COLLABORA_URL?.trim();
  if (!rawBase) return null;
  let base: URL;
  try {
    base = new URL(rawBase);
  } catch {
    return null;
  }
  const safeBase =
    base.protocol === "https:" ||
    (base.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname));
  if (!safeBase || base.username || base.password || base.pathname !== "/" || base.search) {
    return null;
  }

  let xml: string;
  try {
    const res = await fetch(`${base.origin}/hosting/discovery`, {
      signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
      cache: "no-store",
      headers: { accept: "application/xml,text/xml" },
    });
    if (!res.ok) return null;
    xml = await res.text();
  } catch {
    return null;
  }
  if (byteLength(xml) > MAX_DISCOVERY_BYTES || /<!DOCTYPE/i.test(xml)) return null;

  const extension = app === "text" ? "docx" : "pptx";
  for (const match of xml.matchAll(/<action\b([^>]*)>/gi)) {
    const attrs = match[1] ?? "";
    const get = (name: string): string | null => {
      const found = new RegExp(`\\b${name}="([^"]*)"`, "i").exec(attrs);
      return found?.[1] ?? null;
    };
    const ext = get("ext") ?? get("extension");
    const urlsrc = get("urlsrc");
    if (get("name") !== "edit" || ext !== extension || !urlsrc) continue;
    // buang placeholder Collabora `<ui=UI_LLCC&>` sebelum ditambah query.
    const cleaned = urlsrc.replace(/<[^>]{1,128}>/g, "").trim();
    try {
      const action = new URL(cleaned);
      if (
        action.origin !== base.origin ||
        !action.pathname.startsWith("/browser/") ||
        action.username ||
        action.password ||
        action.hash
      ) {
        continue;
      }
      return action.toString();
    } catch {
      continue;
    }
  }
  return null;
}

/** URL iframe siap pakai — token HANYA dihasilkan/ditempel di BE. */
export async function wopiViewerUrl(input: {
  fileId: string;
  target: WopiTarget;
  userId: string;
  userName: string;
  canWrite: boolean;
}): Promise<string | null> {
  if (!wopiConfigured()) return null;
  const { token } = mintWopiToken({
    fileId: input.fileId,
    userId: input.userId,
    userName: input.userName,
    target: input.target,
    targetId: input.fileId,
    canWrite: input.canWrite,
  });
  const editUrl = await discoverEditUrl(input.target === "document" ? "text" : "presentation");
  if (!editUrl) return null;
  const viewer = new URL(editUrl);
  for (const key of [...viewer.searchParams.keys()]) {
    if (/^(access_token|access_token_ttl|wopisrc|ui_defaults)$/i.test(key)) {
      viewer.searchParams.delete(key);
    }
  }
  viewer.searchParams.set(
    "WOPISrc",
    `${wopiCallbackBase()}/wopi/files/${encodeURIComponent(input.fileId)}`,
  );
  // Collabora menerima access_token via query WOPI hosting; FE hanya menaruh
  // URL yang sudah jadi ke iframe.src (TIDAK menyimpan/mengirim kredensial).
  viewer.searchParams.set("access_token", token);
  return viewer.toString();
}
