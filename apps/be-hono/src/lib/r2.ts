/**
 * B2-1 — Cloudflare R2 PRODUKSI bucket `nathara-hse` (S3-compatible).
 * TANPA dependency baru: AWS Signature V4 ditandatangani dengan `node:crypto`.
 * Kredensial HANYA dari env file VPS 600 — TIDAK pernah dicetak/dikembalikan.
 */
import { createHash, createHmac } from "node:crypto";

export type R2Config = {
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicUrl: string;
};

export function r2Config(): R2Config | null {
  const endpoint = process.env.R2_ENDPOINT?.trim().replace(/\/+$/, "") ?? "";
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim() ?? "";
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim() ?? "";
  const bucket = process.env.R2_BUCKET?.trim() || "nathara-hse";
  if (!endpoint || !accessKeyId || !secretAccessKey) return null;
  return { endpoint, accessKeyId, secretAccessKey, bucket, publicUrl: process.env.R2_PUBLIC_URL?.trim() ?? "" };
}

export function r2Configured(): boolean {
  return r2Config() !== null;
}

function hmac(key: string | Buffer, value: string): Buffer {
  return createHmac("sha256", key).update(value).digest();
}

function sha256(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function amzDate(now: Date) {
  return now.toISOString().replace(/[:-]|\.\d{3}/g, "");
}

/**
 * Presign URL S3 (GET/PUT/DELETE). Header yang ikut ditandatangani: host +
 * (opsional) content-type. NOL body/secret masuk log.
 */
export function presignR2(
  method: "GET" | "PUT" | "DELETE",
  key: string,
  expiresInSeconds = 60,
  contentType?: string,
): string {
  const config = r2Config();
  if (!config) throw new Error("r2-unconfigured");
  const endpoint = new URL(config.endpoint);
  const host = endpoint.host;
  const cleanKey = key.replace(/^\/+/, "");
  const path = `/${config.bucket}/${cleanKey}`;
  const now = new Date();
  const dateStamp = amzDate(now).slice(0, 8);
  const dateTime = amzDate(now);
  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const signedHeaders = contentType ? "content-type;host" : "host";

  const params = new URLSearchParams({
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${config.accessKeyId}/${credentialScope}`,
    "X-Amz-Date": dateTime,
    "X-Amz-Expires": String(Math.max(1, Math.min(3600, expiresInSeconds))),
    "X-Amz-SignedHeaders": signedHeaders,
  });
  if (contentType) params.set("X-Amz-Content-Sha256", "UNSIGNED-PAYLOAD");
  const canonicalQuery = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  const canonicalHeaders = contentType
    ? `content-type:${contentType.trim().toLowerCase()}\nhost:${host}\n`
    : `host:${host}\n`;
  const canonicalRequest = [
    method,
    path,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    dateTime,
    credentialScope,
    sha256(canonicalRequest),
  ].join("\n");
  const signingKey = hmac(
    hmac(hmac(hmac(`AWS4${config.secretAccessKey}`, dateStamp), "auto"), "s3"),
    "aws4_request",
  );
  const signature = createHmac("sha256", signingKey).update(stringToSign).digest("hex");
  params.set("X-Amz-Signature", signature);
  return `${endpoint.origin}${path}?${params.toString()}`;
}

/** Upload langsung via presigned PUT — file tidak pernah lewat app selain body request. */
export async function putR2Object(
  key: string,
  body: Uint8Array | string,
  contentType: string,
): Promise<{ ok: boolean; status: number }> {
  const url = presignR2("PUT", key, 300, contentType);
  try {
    const res = await fetch(url, { method: "PUT", headers: { "content-type": contentType }, body });
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 502 };
  }
}

/** Ambil objek via BE (same-origin FE), TANPA expose secret. */
export async function getR2Object(key: string): Promise<{ body: Uint8Array; contentType: string } | null> {
  try {
    const res = await fetch(presignR2("GET", key, 60));
    if (!res.ok) return null;
    return {
      body: new Uint8Array(await res.arrayBuffer()),
      contentType: res.headers.get("content-type") ?? "application/octet-stream",
    };
  } catch {
    return null;
  }
}

/** Kompensasi upload yatim (mis. transaksi DB gagal). Best effort, tanpa secret di log. */
export async function deleteR2Object(key: string): Promise<void> {
  try {
    await fetch(presignR2("DELETE", key, 60), { method: "DELETE" });
  } catch {
    /* best effort */
  }
}

export function r2Key(prefix: string, fileName: string): string {
  const safeName = fileName.replace(/[^A-Za-z0-9._-]/g, "_").slice(-120);
  const stamp = Date.now().toString(36);
  return `${prefix}/${stamp}-${safeName}`;
}
