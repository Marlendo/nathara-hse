/**
 * B2-5 — `GET /v1/documents/:id/master` + `GET /v1/documents/:id/versions/:versionId/download`.
 *
 * Port 1:1 kontrak `apps/web/src/app/(app)/documents/[id]/master/route.ts`
 * dan `.../versions/[versionId]/download/route.ts` (SA-HSE-0012 §6: 2 handler).
 * Objek dibaca dari Cloudflare R2 PRODUKSI bucket `nathara-hse` LEWAT BE —
 * FE tidak pernah menerima presigned URL/kredensial. NOL peran layanan
 * istimewa, NOL Supabase.from/RLS, NOL migrasi, NOL dep baru.
 *
 * Guard kanonis: denyNonHseSession (sesi non-admin/HSE → 403 + audit)
 * → requirePrincipal (tanpa sesi/key → 401 jujur) → permission dokumen
 * (`documents.manage` untuk master, `documents.read` untuk versi yang sudah
 * publish; versi unpublished butuh `documents.manage`). Semua kegagalan
 * akses mengembalikan 404/403 — tidak membocorkan keberadaan berkas.
 *
 * Catatan B2-6: render PDF on-demand (worker) TIDAK diport di sini. `kind=pdf`
 * menyajikan attachment PDF yang sudah ada (fallback attachment konten);
 * logika PDF/QR/CSV massal menyusul di modul ekspor.
 */
import { Hono } from "hono";
import type { Context } from "hono";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { attachments, documentVersions, documents } from "@beaconhs/db/schema";
import { auditDocumentExport, auditReject } from "../../lib/audit";
import { getDb } from "../../lib/db";
import { apiError, apiHeaders } from "../../lib/http";
import {
  hasPermission,
  requirePrincipal,
  tenantIdFor,
  type Principal,
  type PrincipalEnv,
} from "../../lib/principal";
import { getR2Object, r2Configured } from "../../lib/r2";
import { documentDownloadQuery } from "../../schemas/batch2";
import { denyNonHseSession } from "../../middlewares/guard";

export const documentDownloadRoutes = new Hono<PrincipalEnv>();

const docParam = z.object({ id: z.uuid("Document id must be a uuid") });
const versionParam = docParam.extend({ versionId: z.uuid("Version id must be a uuid") });

// Boundary any: schema `@beaconhs/db` terikat drizzle 0.45.2, BE 0.45.4
// (sama seperti boundary modul lain) — TANPA ubah dep/lockfile.
const documentsTable: any = documents;
const documentVersionsTable: any = documentVersions;
const attachmentsTable: any = attachments;

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Prefetch `<Link>` lama harus no-op (kontrak `isRouterPrefetch`). */
function isPrefetch(c: Context): boolean {
  return (
    c.req.header("next-router-prefetch") !== undefined ||
    c.req.header("purpose") === "prefetch" ||
    c.req.header("sec-purpose") === "prefetch"
  );
}

function prefetchResponse(): Response {
  return new Response(null, { status: 204 });
}

function safeFilename(value: unknown, fallback: string): string {
  return String(value ?? "")
    .replace(/[^\w.\- ]+/g, "_")
    .slice(0, 180) || fallback;
}

async function activeTenant(principal: Principal): Promise<string | null> {
  const tenantId = await tenantIdFor(principal);
  if (!tenantId) auditReject("document-download-tenant", { status: 403 });
  return tenantId;
}

function guardPermission(c: Context<PrincipalEnv>, principal: Principal, permission: string): Response | null {
  if (hasPermission(principal, permission)) return null;
  auditReject("document-download-permission", { status: 403, reason: permission.replace(/\./g, "-") });
  return apiError(c, 403, "forbidden", `Tidak memiliki izin ${permission} untuk dokumen ini.`);
}

function serveObject(
  c: Context<PrincipalEnv>,
  principal: Principal,
  object: { body: Uint8Array; contentType: string },
  attachment: { filename: unknown; contentType: unknown },
  fallbackContentType: string,
  inline: boolean,
): Response {
  const filename = safeFilename(attachment.filename, "document");
  const contentType = String(attachment.contentType || "") || object.contentType || fallbackContentType;
  apiHeaders(c, principal, {
    "Content-Type": contentType,
    "Content-Length": String(object.body.byteLength),
    "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${filename}"`,
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
  });
  return c.body(object.body as unknown as ArrayBuffer);
}

/** MASTER — DOCX working copy (unpublished edits), `documents.manage` SAJA. */
documentDownloadRoutes.get("/:id/master", denyNonHseSession, requirePrincipal, async (c) => {
  if (isPrefetch(c)) return prefetchResponse();
  try {
    const params = docParam.safeParse(c.req.param());
    if (!params.success) {
      auditReject("document-master-param", { status: 404 });
      return apiError(c, 404, "not_found", "Not found");
    }
    const principal = c.get("principal");
    const denied = guardPermission(c, principal, "documents.manage");
    if (denied) return denied;
    const tenantId = await activeTenant(principal);
    if (!tenantId) return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");
    if (!r2Configured()) return apiError(c, 503, "unavailable", "Penyimpanan R2 belum dikonfigurasi.");

    const db = getDb() as any;
    const [doc] = await db
      .select({ sourceAttachmentId: documentsTable.sourceAttachmentId })
      .from(documentsTable)
      .where(
        and(
          eq(documentsTable.id, params.data.id),
          eq(documentsTable.tenantId, tenantId),
          isNull(documentsTable.deletedAt),
        ),
      )
      .limit(1);
    if (!doc?.sourceAttachmentId) return apiError(c, 404, "not_found", "Not found");

    const [att] = await db
      .select({
        key: attachmentsTable.r2Key,
        filename: attachmentsTable.filename,
        contentType: attachmentsTable.contentType,
      })
      .from(attachmentsTable)
      .where(and(eq(attachmentsTable.id, doc.sourceAttachmentId), eq(attachmentsTable.tenantId, tenantId)))
      .limit(1);
    if (!att) return apiError(c, 404, "not_found", "Not found");

    const object = await getR2Object(att.key);
    if (!object) return apiError(c, 502, "bad_gateway", "Objek R2 tidak tersedia.");
    auditDocumentExport("master", params.data.id);
    return serveObject(c, principal, object, att, DOCX_MIME, false);
  } catch (err) {
    auditReject("document-master", { reason: err instanceof Error ? err.name : "unknown" });
    return apiError(c, 500, "internal", "Gagal memuat master dokumen.");
  }
});

/** VERSI — PDF (default) atau DOCX snapshot; `documents.read` (+ manage jika unpublished). */
documentDownloadRoutes.get("/:id/versions/:versionId/download", denyNonHseSession, requirePrincipal, async (c) => {
  if (isPrefetch(c)) return prefetchResponse();
  try {
    const params = versionParam.safeParse(c.req.param());
    if (!params.success) {
      auditReject("document-version-param", { status: 404 });
      return apiError(c, 404, "not_found", "Not found");
    }
    const query = documentDownloadQuery.safeParse(c.req.query());
    if (!query.success) return apiError(c, 400, "invalid_request", "Parameter unduh tidak valid.");
    const principal = c.get("principal");
    const denied = guardPermission(c, principal, "documents.read");
    if (denied) return denied;
    const tenantId = await activeTenant(principal);
    if (!tenantId) return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");
    if (!r2Configured()) return apiError(c, 503, "unavailable", "Penyimpanan R2 belum dikonfigurasi.");

    const db = getDb() as any;
    const [version] = await db
      .select({
        version: documentVersionsTable.version,
        publishedAt: documentVersionsTable.publishedAt,
        docxAttachmentId: documentVersionsTable.docxAttachmentId,
        pdfAttachmentId: documentVersionsTable.pdfAttachmentId,
        contentAttachmentId: documentVersionsTable.contentAttachmentId,
      })
      .from(documentVersionsTable)
      .innerJoin(documentsTable, eq(documentsTable.id, documentVersionsTable.documentId))
      .where(
        and(
          eq(documentVersionsTable.id, params.data.versionId),
          eq(documentVersionsTable.documentId, params.data.id),
          eq(documentVersionsTable.tenantId, tenantId),
          eq(documentsTable.tenantId, tenantId),
          isNull(documentsTable.deletedAt),
        ),
      )
      .limit(1);
    if (!version) return apiError(c, 404, "not_found", "Not found");
    if (!version.publishedAt && !hasPermission(principal, "documents.manage")) {
      return apiError(c, 404, "not_found", "Not found");
    }

    const attachmentId =
      query.data.kind === "docx"
        ? version.docxAttachmentId
        : (version.pdfAttachmentId ?? version.contentAttachmentId);
    if (!attachmentId) return apiError(c, 404, "not_found", "Not found");
    const [att] = await db
      .select({
        key: attachmentsTable.r2Key,
        filename: attachmentsTable.filename,
        contentType: attachmentsTable.contentType,
      })
      .from(attachmentsTable)
      .where(and(eq(attachmentsTable.id, attachmentId), eq(attachmentsTable.tenantId, tenantId)))
      .limit(1);
    if (!att) return apiError(c, 404, "not_found", "Not found");

    const object = await getR2Object(att.key);
    if (!object) return apiError(c, 502, "bad_gateway", "Objek R2 tidak tersedia.");
    auditDocumentExport("version", params.data.id, params.data.versionId);
    return serveObject(
      c,
      principal,
      object,
      att,
      query.data.kind === "pdf" ? "application/pdf" : DOCX_MIME,
      query.data.inline === "1",
    );
  } catch (err) {
    auditReject("document-version-download", { reason: err instanceof Error ? err.name : "unknown" });
    return apiError(c, 500, "internal", "Gagal mengunduh versi dokumen.");
  }
});
