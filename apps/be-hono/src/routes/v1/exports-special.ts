/**
 * B2-6 — handler ekspor POST + unduhan biner khusus (kontrak method/body/
 * query/header TETAP): badge/certificate print, wallet-cards, credential
 * preview, PPTX master via R2, skill view redirect.
 *
 * Guard kanonis: denyNonHseSession → requirePrincipal → permission → tenant.
 * Mutasi POST memakai csrfGuard (Origin/Referer same-origin). Body dibatasi.
 * Audit TANPA filename/token/secret/isi dokumen — hanya keluarga + id uuid.
 */
import { Hono } from "hono";
import type { Context } from "hono";
import { and, eq, isNull } from "drizzle-orm";
import {
  attachments,
  trainingContentItems,
  trainingLessons,
  trainingSkillAssignments,
  trainingSkillTypes,
} from "@beaconhs/db/schema";
import { auditExport, auditReject } from "../../lib/audit";
import { appBase } from "../../lib/config";
import { getDb } from "../../lib/db";
import { fetchExportRecord } from "../../lib/export-data";
import {
  fileResponse,
  isPrefetch,
  isUuid,
  pdfResponse,
  prefetchResponse,
  readBoundedBody,
} from "../../lib/export-format";
import { apiError, apiHeaders } from "../../lib/http";
import { getR2Object, r2Configured } from "../../lib/r2";
import {
  csrfGuard,
  hasPermission,
  requirePrincipal,
  tenantIdFor,
  type PrincipalEnv,
} from "../../lib/principal";
import { denyNonHseSession } from "../../middlewares/guard";

export const exportSpecialRoutes = new Hono<PrincipalEnv>();

// Boundary `any`: schema @beaconhs/db terikat drizzle 0.45.2, BE 0.45.4 —
// TANPA ubah dep/lockfile (sama seperti modul B2-3/B2-5).
const attachmentsTable: any = attachments;
const skillAssignmentsTable: any = trainingSkillAssignments;
const skillTypesTable: any = trainingSkillTypes;

/* ------------------------------- helpers ---------------------------------- */

function requirePermission(c: Context<PrincipalEnv>, permissions: readonly string[]): Response | null {
  const principal = c.get("principal");
  if (permissions.some((permission) => hasPermission(principal, permission))) return null;
  auditReject("export-special-permission", { status: 403 });
  return apiError(c, 403, "forbidden", "Tidak memiliki izin untuk ekspor ini.");
}

function jsonOk(c: Context<PrincipalEnv>, payload: Record<string, unknown>): Response {
  const principal = c.get("principal");
  apiHeaders(c, principal, { "Content-Type": "application/json" });
  return c.json(payload);
}

/** Idem dengan `parseDeckTarget` lama. */
function deckTarget(raw: string): "lesson" | "content_item" | null {
  return raw === "lesson" || raw === "content_item" ? raw : null;
}

/* -------------------------- POST: print handoff --------------------------- */

const printHandler = (key: string, permissions: readonly string[], downloadPath: (id: string) => string) =>
  async (c: Context<PrincipalEnv>): Promise<Response> => {
    try {
      const id = c.req.param("id") ?? "";
      if (!isUuid(id)) return apiError(c, 404, "not_found", "Record not found.");
      const denied = requirePermission(c, permissions);
      if (denied) return denied;
      const tenantId = await tenantIdFor(c.get("principal"));
      if (!tenantId) return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");
      const row = await fetchExportRecord(key, c.get("principal"), id, tenantId);
      if (!row) return apiError(c, 404, "not_found", "Record not found.");
      const parsed = await readBoundedBody(c);
      if (!parsed.ok) return apiError(c, parsed.status === 413 ? 413 : 400, "invalid_request", "Body tidak valid.");
      auditExport(`${key}-print`, { id, format: "pdf" });
      // Print langsung ke perangkat tidak tersedia di BE — hasilnya endpoint
      // unduh same-origin yang bisa dibuka/dicetak oleh pengguna (NOL secret).
      return jsonOk(c, { ok: true, provider: "download", download: downloadPath(id) });
    } catch (err) {
      auditReject(`export-print-${key}`, { reason: err instanceof Error ? err.name : "unknown" });
      return apiError(c, 500, "internal", "Gagal menyiapkan cetak.");
    }
  };

exportSpecialRoutes.post(
  "/people/:id/badge/print",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  printHandler("people", ["people.manage"], (id) => `/v1/people/${id}/badge/pdf`),
);
exportSpecialRoutes.post(
  "/training/records/:id/certificate/print",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  printHandler("training", ["training.read.all", "training.read.self"], (id) => `/v1/training/records/${id}/certificate`),
);
exportSpecialRoutes.post(
  "/training/skills/:id/certificate/print",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  printHandler("training-skill-assignments", ["training.read.all", "training.read.self"], (id) => `/v1/training/skills/${id}/certificate`),
);

/* -------------------------- POST: wallet cards ---------------------------- */

exportSpecialRoutes.post("/training/records/wallet-cards", denyNonHseSession, requirePrincipal, csrfGuard, async (c) => {
  try {
    const denied = requirePermission(c, ["training.read.all", "training.read.self"]);
    if (denied) return denied;
    const tenantId = await tenantIdFor(c.get("principal"));
    if (!tenantId) return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");

    const parsed = await readBoundedBody(c);
    if (!parsed.ok) return apiError(c, parsed.status === 413 ? 413 : 400, "invalid_request", "Body tidak valid.");
    const raw = parsed.body.recordIds;
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > 50) {
      return apiError(c, 400, "invalid_request", "The record selection is invalid.");
    }
    const ids = raw.filter((value): value is string => isUuid(value));
    if (ids.length !== raw.length) return apiError(c, 400, "invalid_request", "The record selection is invalid.");

    const rows = await Promise.all(
      ids.map((id) => fetchExportRecord("training", c.get("principal"), id, tenantId)),
    );
    const available = rows.filter(Boolean);
    if (available.length === 0) {
      return apiError(c, 409, "conflict", "None of the selected records has an available wallet card.");
    }
    const lines = available.flatMap((row, index) => [
      `Card ${index + 1}: ${String(row?.courseId ?? "")}`,
      `Person: ${String(row?.personId ?? "")}`,
      `Completed: ${String(row?.completedOn ?? "")}`,
      `Expires: ${String(row?.expiresOn ?? "")}`,
      "",
    ]);
    auditExport("training-wallet-cards", { format: "pdf", count: available.length });
    return pdfResponse(
      c,
      c.get("principal"),
      "Nathara HSE — Training wallet cards",
      lines,
      "training-wallet-cards.pdf",
      false,
      {
        "X-Rendered-Records": String(available.length),
        "X-Skipped-Records": String(ids.length - available.length),
      },
    );
  } catch (err) {
    auditReject("training-wallet-cards", { reason: err instanceof Error ? err.name : "unknown" });
    return apiError(c, 500, "internal", "Gagal membuat kartu sertifikasi.");
  }
});

/* ------------------------ POST: credential preview ------------------------ */

exportSpecialRoutes.post("/training/credential-designs/preview", denyNonHseSession, requirePrincipal, csrfGuard, async (c) => {
  try {
    const denied = requirePermission(c, ["training.manage", "training.course.manage"]);
    if (denied) return denied;
    const parsed = await readBoundedBody(c, 256 * 1024);
    if (!parsed.ok) return apiError(c, parsed.status === 413 ? 413 : 400, "invalid_request", "Design request tidak valid.");
    const keys = Object.keys(parsed.body);
    const output = parsed.body.output;
    if (keys.some((key) => key !== "output") || !output || typeof output !== "object" || Array.isArray(output)) {
      return apiError(c, 400, "invalid_request", "Invalid design request");
    }
    const design = output as Record<string, unknown>;
    const outputId = String(design.id ?? "design").replace(/[^\w.\-]+/g, "_").slice(0, 60);
    auditExport("credential-preview", { format: "pdf" });
    return pdfResponse(
      c,
      c.get("principal"),
      "Nathara HSE — Credential preview",
      [
        `Design: ${String(design.name ?? outputId)}`,
        "Sample recipient: Avery Chen",
        "Credential: Nathara HSE sample",
        "Verify: /verify/sample",
      ],
      `preview-${outputId}.pdf`,
      true,
    );
  } catch (err) {
    auditReject("credential-preview", { reason: err instanceof Error ? err.name : "unknown" });
    return apiError(c, 500, "internal", "Preview render failed");
  }
});

/* --------------------- GET: PPTX master via R2 ---------------------------- */

exportSpecialRoutes.get("/training/pptx/:target/:id/download", denyNonHseSession, requirePrincipal, async (c) => {
  if (isPrefetch(c)) return prefetchResponse();
  try {
    const target = deckTarget(c.req.param("target") ?? "");
    const id = c.req.param("id") ?? "";
    if (!target || !isUuid(id)) return apiError(c, 404, "not_found", "Not found");
    const denied = requirePermission(c, ["training.manage", "training.course.manage"]);
    if (denied) return denied;
    const tenantId = await tenantIdFor(c.get("principal"));
    if (!tenantId) return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");
    if (!r2Configured()) return apiError(c, 503, "unavailable", "Penyimpanan R2 belum dikonfigurasi.");

    const table: any = target === "lesson" ? trainingLessons : trainingContentItems;
    const [deck] = await (getDb() as any)
      .select({ sourceAttachmentId: table.sourceAttachmentId })
      .from(table)
      .where(and(eq(table.id, id), eq(table.tenantId, tenantId), isNull(table.deletedAt)))
      .limit(1);
    if (!deck?.sourceAttachmentId) return apiError(c, 404, "not_found", "Not found");

    const [att] = await (getDb() as any)
      .select({ key: attachmentsTable.r2Key, filename: attachmentsTable.filename, contentType: attachmentsTable.contentType })
      .from(attachmentsTable)
      .where(and(eq(attachmentsTable.id, deck.sourceAttachmentId), eq(attachmentsTable.tenantId, tenantId)))
      .limit(1);
    if (!att?.key) return apiError(c, 404, "not_found", "Not found");
    const object = await getR2Object(att.key);
    if (!object) return apiError(c, 502, "bad_gateway", "Objek R2 tidak tersedia.");

    auditExport(`pptx-${target}`, { id });
    const filename = String(att.filename ?? "slides.pptx").replace(/[^\w.\- ]+/g, "_") || "slides.pptx";
    return fileResponse(c, c.get("principal"), object.body, {
      contentType: String(att.contentType ?? object.contentType ?? "application/vnd.openxmlformats-officedocument.presentationml.presentation"),
      filename,
      extraHeaders: { "Referrer-Policy": "no-referrer" },
    });
  } catch (err) {
    auditReject("pptx-download", { reason: err instanceof Error ? err.name : "unknown" });
    return apiError(c, 500, "internal", "Gagal mengunduh master PPTX.");
  }
});

/* --------------------------- GET: skill view ------------------------------ */

exportSpecialRoutes.get("/training/skills/:id/view", denyNonHseSession, requirePrincipal, async (c) => {
  if (isPrefetch(c)) return prefetchResponse();
  try {
    const id = c.req.param("id") ?? "";
    if (!isUuid(id)) return apiError(c, 404, "not_found", "Skill not found.");
    const denied = requirePermission(c, ["training.read.all", "training.manage"]);
    if (denied) return denied;
    const tenantId = await tenantIdFor(c.get("principal"));
    if (!tenantId) return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");

    const [row] = await (getDb() as any)
      .select({ skillTypeId: skillAssignmentsTable.skillTypeId, evidenceAttachmentId: skillAssignmentsTable.evidenceAttachmentId })
      .from(skillAssignmentsTable)
      .where(and(eq(skillAssignmentsTable.id, id), eq(skillAssignmentsTable.tenantId, tenantId), isNull(skillAssignmentsTable.deletedAt)))
      .limit(1);
    if (!row) return apiError(c, 404, "not_found", "Skill not found.");

    let href = `/training/skills/${id}?tab=files`;
    if (row.skillTypeId) {
      const [type] = await (getDb() as any)
        .select({ viewSource: skillTypesTable.viewSource })
        .from(skillTypesTable)
        .where(and(eq(skillTypesTable.id, row.skillTypeId), eq(skillTypesTable.tenantId, tenantId)))
        .limit(1);
      if (type?.viewSource === "generated") href = `/training/skills/${id}/certificate`;
    }
    auditExport("training-skill-view", { id });
    return c.redirect(`${appBase()}${href}`, 302);
  } catch (err) {
    auditReject("training-skill-view", { reason: err instanceof Error ? err.name : "unknown" });
    return apiError(c, 500, "internal", "Gagal membuka skill.");
  }
});
