/**
 * B2-1 — attachments via Cloudflare R2 `nathara-hse` (BE SAJA).
 * Kontrak lama: `GET /api/attachments/[id]?cap=…` → 307 presigned URL,
 * capability HMAC + tenant RLS. Kini: `GET /v1/attachments/:id?cap=…` + upload
 * `POST /v1/attachments` + proxy same-origin `/v1/attachments/:id/content`.
 * NOL secret/capability mentah di log.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import { attachments } from "@beaconhs/db/schema";
import { auditReject } from "../../lib/audit";
import { getDb } from "../../lib/db";
import { apiError, apiHeaders } from "../../lib/http";
import { csrfGuard, requirePrincipal, tenantIdFor, type PrincipalEnv } from "../../lib/principal";
import { getR2Object, presignR2, putR2Object, r2Configured, r2Key } from "../../lib/r2";
import { attachmentQuery, attachmentUploadBody, idParam } from "../../schemas/v1";

export const attachmentRoutes = new Hono<PrincipalEnv>();
const attachmentTable: any = attachments;

const CAP_TTL_MS = 10 * 60 * 1000;

function secret(): string {
  const value = process.env.HSE_APP_SECRET?.trim() ?? "";
  if (value.length < 32) throw new Error("attachment-secret-unconfigured");
  return value;
}

/** Capability stabil, terikat id + expiry. TIDAK bergantung pada cookie. */
export function issueAttachmentCapability(id: string, expiresAt = Date.now() + CAP_TTL_MS): string {
  const payload = `${id}.${expiresAt}`;
  const sig = createHmac("sha256", secret()).update(payload).digest("base64url");
  return `${expiresAt}.${sig}`;
}

function verifyCapability(id: string, cap: string): boolean {
  const [rawExp, sig] = cap.split(".");
  const exp = Number(rawExp);
  if (!Number.isSafeInteger(exp) || exp <= Date.now() || !sig) return false;
  const expected = createHmac("sha256", secret()).update(`${id}.${exp}`).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function kindOf(contentType: string): "image" | "document" | "video" | "audio" | "signature" | "other" {
  if (contentType.startsWith("image/")) return "image";
  if (contentType.startsWith("video/")) return "video";
  if (contentType.startsWith("audio/")) return "audio";
  if (contentType.startsWith("text/") || contentType.includes("pdf") || contentType.includes("word")) return "document";
  return "other";
}

/** POST /v1/attachments — upload JSON(base64) → R2 → insert metadata drizzle. */
attachmentRoutes.post("/", requirePrincipal, csrfGuard, async (c) => {
  const principal = c.get("principal");
  if (!r2Configured()) {
    return apiError(c, 503, "unavailable", "Penyimpanan R2 belum dikonfigurasi.");
  }
  const parsed = attachmentUploadBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return apiError(c, 400, "invalid_request", "Body upload tidak valid.");
  const bytes = Buffer.from(parsed.data.contentBase64, "base64");
  if (bytes.length === 0 || bytes.length > 16 * 1024 * 1024) {
    return apiError(c, 413, "payload_too_large", "Ukuran lampiran tidak valid.");
  }
  const tenantId = await tenantIdFor(principal);
  if (!tenantId) return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");
  const key = r2Key("attachments", parsed.data.fileName);
  const uploaded = await putR2Object(key, bytes, parsed.data.contentType);
  if (!uploaded.ok) {
    auditReject("r2-upload", { status: uploaded.status });
    return apiError(c, 502, "bad_gateway", "Gagal menyimpan lampiran ke R2.");
  }
  try {
    const [row] = await (getDb() as any)
      .insert(attachmentTable)
      .values({
        tenantId,
        kind: kindOf(parsed.data.contentType),
        r2Key: key,
        contentType: parsed.data.contentType,
        sizeBytes: bytes.length,
        filename: parsed.data.fileName,
        uploadedBy: principal.kind === "session" ? principal.session.userId : null,
      } as never)
      .returning();
    apiHeaders(c, principal);
    return c.json(
      { data: row, cap: issueAttachmentCapability(String(row.id)) },
      201 as never,
    );
  } catch {
    auditReject("attachments-insert", { status: 500 });
    return apiError(c, 500, "internal", "Gagal menyimpan metadata lampiran.");
  }
});

async function findAttachment(id: string, tenantId: string | null) {
  const where = tenantId
    ? and(eq(attachmentTable.id, id), eq(attachmentTable.tenantId, tenantId))
    : eq(attachmentTable.id, id);
  const [row] = await (getDb() as any).select().from(attachmentTable).where(where).limit(1);
  return row ?? null;
}

/** GET /v1/attachments/:id?cap=… — 307 ke presigned R2 (kontrak lama). */
attachmentRoutes.get("/:id", requirePrincipal, async (c) => {
  const params = idParam.safeParse(c.req.param());
  if (!params.success) return apiError(c, 404, "not_found", "Not found");
  const query = attachmentQuery.safeParse(c.req.query());
  if (!query.success || !verifyCapability(params.data.id, query.data.cap)) {
    return apiError(c, 404, "not_found", "Not found");
  }
  const principal = c.get("principal");
  const tenantId = await tenantIdFor(principal);
  const row = await findAttachment(params.data.id, tenantId);
  if (!row) return apiError(c, 404, "not_found", "Not found");
  try {
    const url = presignR2("GET", row.r2Key, 60);
    c.header("Cache-Control", "private, no-store");
    c.header("Referrer-Policy", "no-referrer");
    return c.redirect(url, 307);
  } catch {
    return apiError(c, 503, "unavailable", "Penyimpanan R2 belum dikonfigurasi.");
  }
});

/** GET /v1/attachments/:id/content — baca balik via BE (same-origin CSP). */
attachmentRoutes.get("/:id/content", requirePrincipal, async (c) => {
  const params = idParam.safeParse(c.req.param());
  if (!params.success) return apiError(c, 404, "not_found", "Not found");
  const principal = c.get("principal");
  const tenantId = await tenantIdFor(principal);
  const row = await findAttachment(params.data.id, tenantId);
  if (!row) return apiError(c, 404, "not_found", "Not found");
  const object = await getR2Object(row.r2Key);
  if (!object) return apiError(c, 502, "bad_gateway", "Objek R2 tidak tersedia.");
  apiHeaders(c, principal);
  c.header("Content-Type", row.contentType || object.contentType);
  c.header("Content-Length", String(object.body.byteLength));
  c.header("Cache-Control", "private, no-store");
  return c.body(object.body as unknown as ArrayBuffer);
});
