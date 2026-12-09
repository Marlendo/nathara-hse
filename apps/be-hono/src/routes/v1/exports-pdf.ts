/**
 * B2-6 — keluarga `pdf` (23 handler lama) + PDF label B2-3 + badge B2-4 +
 * QR/sertifikat (SA-HSE-0012 §6). Kontrak lama `pdfBufferResponse`:
 * `Content-Type: application/pdf`, `Content-Disposition: inline; filename=…`,
 * `Content-Length`, `Cache-Control: no-store`; prefetch → 204; uuid invalid
 * → 404; tenant/record tak terlihat → 404; tanpa izin → 403; tanpa sesi → 401.
 *
 * PDF dibuat di BE oleh serializer PDF minimal (NOL dep baru, NOL logika PDF
 * di bundle FE). Audit hanya keluarga + id yang tervalidasi — TANPA filename,
 * token, secret, atau isi dokumen.
 */
import { Hono } from "hono";
import type { Context, Next } from "hono";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { equipmentItems } from "@beaconhs/db/schema";
import { auditExport, auditReject } from "../../lib/audit";
import { appBase } from "../../lib/config";
import {
  fetchExportRecord,
  fetchRawExportFields,
  pdfLines,
} from "../../lib/export-data";
import {
  isPrefetch,
  isUuid,
  labelImageResponse,
  pdfResponse,
  prefetchResponse,
} from "../../lib/export-format";
import { getDb } from "../../lib/db";
import { apiError } from "../../lib/http";
import { hasPermission, requirePrincipal, tenantIdFor, type PrincipalEnv } from "../../lib/principal";
import { denyNonHseSession } from "../../middlewares/guard";
import { parseBulkQrRequest } from "./equipment-labels";

export const exportPdfRoutes = new Hono<PrincipalEnv>();

// Boundary `any`: schema @beaconhs/db terikat drizzle 0.45.2, BE 0.45.4
// (sama seperti modul B2-3/B2-5) — TANPA ubah dep/lockfile.
const equipmentTable: any = equipmentItems;

type PdfSpec = {
  path: string;
  key: string;
  permission: readonly string[];
  title: string;
  fields: readonly string[];
  prefix: string;
  param?: string;
  secondParam?: string;
  inline?: boolean;
};

const SPECS: readonly PdfSpec[] = [
  { path: "/apps/responses/:id/pdf", key: "apps-responses", permission: ["forms.response.read.all", "forms.response.read.site", "forms.response.read.self"], title: "Nathara HSE — Form response", fields: ["externalReference", "status", "templateId", "submittedAt", "closedAt", "currentStep"], prefix: "form-response" },
  { path: "/corrective-actions/:id/pdf", key: "corrective-actions", permission: ["ca.read.all", "ca.read.site", "ca.read.self"], title: "Nathara HSE — Corrective action", fields: ["reference", "title", "severity", "status", "source", "assignedOn", "dueOn", "rootCause", "actionTaken"], prefix: "corrective-action" },
  { path: "/documents/books/:id/pdf", key: "document-books", permission: ["documents.read"], title: "Nathara HSE — Document book", fields: ["title", "key", "status", "description", "nextReviewOn"], prefix: "document-book" },
  { path: "/documents/:id/pdf", key: "documents", permission: ["documents.manage"], title: "Nathara HSE — Document", fields: ["title", "key", "status", "typeId", "categoryId", "nextReviewOn", "headerVersionLabel", "description"], prefix: "document" },
  { path: "/documents/management-reviews/:id/pdf", key: "management-reviews", permission: ["documents.manage"], title: "Nathara HSE — Management review", fields: ["title", "reference", "status", "reviewedAt", "notes"], prefix: "management-review" },
  { path: "/documents/sign-off-sessions/:sessionId/pdf", key: "sign-off-sessions", permission: ["documents.read", "documents.manage"], title: "Nathara HSE — Sign-off session", fields: ["documentId", "status", "createdAt", "completedAt"], prefix: "sign-off-session", param: "sessionId" },
  { path: "/equipment/:id/pdf", key: "equipment", permission: ["equipment.read.all", "equipment.read.site"], title: "Nathara HSE — Equipment", fields: ["assetTag", "name", "serialNumber", "status", "manufacturer", "model", "licensePlate", "currentSiteOrgUnitId"], prefix: "equipment" },
  { path: "/equipment/inspections/:id/pdf", key: "equipment-inspections", permission: ["equipment.read.all", "equipment.read.site"], title: "Nathara HSE — Equipment inspection", fields: ["reference", "equipmentItemId", "status", "occurredAt", "result", "notes"], prefix: "equipment-inspection" },
  { path: "/equipment/work-orders/:id/pdf", key: "equipment-work-orders", permission: ["equipment.read.all"], title: "Nathara HSE — Work order", fields: ["reference", "title", "status", "equipmentItemId", "dueOn", "description"], prefix: "work-order" },
  { path: "/hazard-assessments/:id/pdf", key: "hazard-assessments", permission: ["hazid.read.all", "hazid.read.site", "hazid.read.self"], title: "Nathara HSE — Hazard assessment", fields: ["reference", "jobScope", "locationOnSite", "assessmentTypeId", "reviewStatus", "signingRevision", "occurredAt"], prefix: "hazard-assessment" },
  { path: "/incidents/:id/pdf", key: "incidents", permission: ["incidents.read.all", "incidents.read.site", "incidents.read.self"], title: "Nathara HSE — Incident", fields: ["reference", "occurredAt", "type", "severity", "status", "title", "location", "siteOrgUnitId", "description", "rootCause"], prefix: "incident" },
  { path: "/inspections/records/:id/pdf", key: "inspections", permission: ["inspections.read.all", "inspections.read.site", "inspections.read.self"], title: "Nathara HSE — Inspection record", fields: ["reference", "typeId", "status", "occurredAt", "siteOrgUnitId", "locationOnSite", "submittedAt", "notes"], prefix: "inspection" },
  { path: "/journals/:id/pdf", key: "journals", permission: ["journals.read.all", "journals.read.self"], title: "Nathara HSE — Journal entry", fields: ["reference", "title", "entryDate", "definition", "summary", "status", "bodyText"], prefix: "journal" },
  { path: "/ppe/:id/issues/:issueId/pdf", key: "ppe-issues", permission: ["ppe.read.all", "ppe.manage"], title: "Nathara HSE — APD issue", fields: ["ppeItemId", "personId", "issuedOn", "returnedOn", "status", "notes"], prefix: "ppe-issue", param: "issueId" },
  { path: "/ppe/inspections/:inspectionId/pdf", key: "ppe-inspections", permission: ["ppe.read.all", "ppe.manage"], title: "Nathara HSE — APD inspection", fields: ["ppeItemId", "inspectedOn", "result", "inspectorPersonId", "notes"], prefix: "ppe-inspection", param: "inspectionId" },
  { path: "/reports/briefs/:id/runs/:runId/pdf", key: "brief-runs", permission: ["reports.read", "briefs.read"], title: "Nathara HSE — AI brief run", fields: ["briefId", "status", "createdAt", "completedAt", "name"], prefix: "brief-run", param: "runId", secondParam: "id", inline: false },
  { path: "/reports/schedules/:id/runs/:runId/pdf", key: "report-runs", permission: ["reports.read"], title: "Nathara HSE — Report run", fields: ["scheduleId", "definitionId", "status", "startedAt", "finishedAt"], prefix: "report-run", param: "runId", secondParam: "id", inline: false },
  { path: "/training/assessments/:id/pdf", key: "training-assessments", permission: ["training.read.all", "training.record.create"], title: "Nathara HSE — Assessment", fields: ["title", "courseId", "status", "passingScore", "questions"], prefix: "assessment" },
  { path: "/training/assessments/types/:id/pdf", key: "training-assessment-types", permission: ["training.manage"], title: "Nathara HSE — Assessment type", fields: ["name", "description", "passingScore", "questions"], prefix: "assessment-blank" },
  { path: "/training/classes/:id/pdf", key: "training-classes", permission: ["training.class.manage"], title: "Nathara HSE — Training class", fields: ["title", "courseId", "startsOn", "endsOn", "location", "status"], prefix: "training-class" },
  { path: "/training/records/:id/certificate", key: "training", permission: ["training.read.all", "training.read.self"], title: "Nathara HSE — Training certificate", fields: ["personId", "courseId", "completedOn", "expiresOn", "instructor", "grade", "details"], prefix: "training-certificate", inline: false },
  { path: "/training/skills/:id/certificate", key: "training-skill-assignments", permission: ["training.read.all", "training.read.self"], title: "Nathara HSE — Skill certificate", fields: ["skillTypeId", "personId", "completedOn", "expiresOn", "status"], prefix: "skill-certificate", inline: false },
];

function permitted(c: Context<PrincipalEnv>, spec: PdfSpec): boolean {
  const principal = c.get("principal");
  return spec.permission.some((permission) => hasPermission(principal, permission));
}

function makeHandler(spec: PdfSpec) {
  return async (c: Context<PrincipalEnv>, next: Next): Promise<Response | void> => {
    if (isPrefetch(c)) return prefetchResponse();
    try {
      const id = c.req.param(spec.param ?? "id");
      // `vehicle-log`/`blank` adalah path STATIS yang sengaja didaftarkan
      // setelah loop — jika `:id` bukan uuid, teruskan ke handler statis.
      if (!isUuid(id)) return next();
      if (spec.secondParam) {
        const second = c.req.param(spec.secondParam);
        if (!isUuid(second)) return next();
      }
      const principal = c.get("principal");
      if (!permitted(c, spec)) {
        auditReject(`export-pdf-${spec.key}-permission`, { status: 403 });
        return apiError(c, 403, "forbidden", `Tidak memiliki izin mencetak ${spec.key}.`);
      }
      const tenantId = await tenantIdFor(principal);
      if (!tenantId) return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");
      const row = await fetchExportRecord(spec.key, principal, id, tenantId);
      if (!row) return apiError(c, 404, "not_found", "Not found");

      auditExport(`pdf:${spec.key}`, { id, format: "pdf" });
      return pdfResponse(
        c,
        principal,
        spec.title,
        [`Record: ${id}`, ...pdfLines(row, spec.fields), "Diterbitkan oleh Nathara HSE."],
        `${spec.prefix}-${id.slice(0, 8)}.pdf`,
        spec.inline !== false,
      );
    } catch (err) {
      auditReject(`export-pdf-${spec.key}`, { reason: err instanceof Error ? err.name : "unknown" });
      return apiError(c, 500, "internal", "Gagal membuat PDF.");
    }
  };
}

for (const spec of SPECS) {
  exportPdfRoutes.get(spec.path, denyNonHseSession, requirePrincipal, makeHandler(spec));
}

/* ------------- QR ekspor per-item (filename kontrak lama) ----------------- */

exportPdfRoutes.get("/equipment/:id/qr/pdf", denyNonHseSession, requirePrincipal, async (c) => {
  if (isPrefetch(c)) return prefetchResponse();
  try {
    const id = c.req.param("id");
    if (!isUuid(id)) return apiError(c, 404, "not_found", "Not found");
    const principal = c.get("principal");
    if (!hasPermission(principal, "equipment.read.all") && !hasPermission(principal, "equipment.read.site")) {
      auditReject("equipment-qr-pdf-permission", { status: 403 });
      return apiError(c, 403, "forbidden", "Tidak memiliki izin mencetak QR peralatan.");
    }
    const tenantId = await tenantIdFor(principal);
    if (!tenantId) return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");
    const row = await fetchRawExportFields("equipment", id, ["assetTag", "name", "qrToken"], tenantId);
    if (!row) return apiError(c, 404, "not_found", "Not found");
    const base = appBase().replace(/\/$/, "");
    const token = String(row.qrToken ?? "");
    const lines = [
      `Asset tag: ${String(row.assetTag ?? "")}`,
      `Equipment: ${String(row.name ?? "")}`,
      `Verify: ${token ? `${base}/equipment/scan/${token}` : `${base}/equipment/${id}`}`,
    ];
    auditExport("equipment-qr-pdf", { id, format: "pdf" });
    return pdfResponse(c, principal, "Nathara HSE — Equipment QR label", lines, `equipment-label-${String(row.assetTag ?? id)}.pdf`);
  } catch (err) {
    auditReject("equipment-qr-pdf", { reason: err instanceof Error ? err.name : "unknown" });
    return apiError(c, 500, "internal", "Gagal membuat label QR.");
  }
});

/* ------------ Label massal B2-3: PDF + image (token/ids sama) ------------- */

type LabelBundle = { ids: string[]; token: string };

async function labelBundle(c: Context<PrincipalEnv>): Promise<
  | { ok: true; bundle: LabelBundle; rows: Record<string, unknown>[] }
  | { ok: false; response: Response }
> {
  const principal = c.get("principal");
  if (!hasPermission(principal, "equipment.read.site") && !hasPermission(principal, "equipment.read.all")) {
    auditReject("equipment-labels-pdf-permission", { status: 403 });
    return { ok: false, response: apiError(c, 403, "forbidden", "Tidak memiliki izin mencetak label peralatan.") };
  }
  const request = parseBulkQrRequest(c.req.url);
  if (!request) return { ok: false, response: apiError(c, 400, "invalid_request", "Invalid or expired QR sheet request") };
  const tenantId = await tenantIdFor(principal);
  if (!tenantId) return { ok: false, response: apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.") };

  const db: any = getDb();
  const rows = await db
    .select({ id: equipmentTable.id, name: equipmentTable.name, assetTag: equipmentTable.assetTag, qrToken: equipmentTable.qrToken })
    .from(equipmentTable)
    .where(
      and(
        inArray(equipmentTable.id, request.ids),
        eq(equipmentTable.tenantId, tenantId),
        isNull(equipmentTable.deletedAt),
        eq(equipmentTable.bulkQrToken, request.token),
      ),
    );
  if (rows.length !== request.ids.length) {
    return { ok: false, response: apiError(c, 409, "conflict", "QR sheet request has expired") };
  }
  return { ok: true, bundle: request, rows };
}

const bulkLabelHandler = (format: "pdf" | "image") =>
  async (c: Context<PrincipalEnv>): Promise<Response> => {
    if (isPrefetch(c)) return prefetchResponse();
    try {
      const result = await labelBundle(c);
      if (!result.ok) return result.response;
      const principal = c.get("principal");
      const base = appBase().replace(/\/$/, "");
      const lines = result.rows.flatMap((row: any) => [
        `Asset tag: ${String(row.assetTag ?? "")}`,
        `Equipment: ${String(row.name ?? "")}`,
        `Verify: ${base}/equipment/scan/${String(row.qrToken ?? "")}`,
        "",
      ]);
      auditExport(`equipment-labels-${format}`, { format, count: result.rows.length });
      return format === "pdf"
        ? pdfResponse(c, principal, "Equipment QR labels", lines, `equipment-labels-${result.rows.length}.pdf`)
        : labelImageResponse(c, principal, lines, `equipment-labels-${result.rows.length}.svg`);
    } catch (err) {
      auditReject("equipment-labels-render", { reason: err instanceof Error ? err.name : "unknown" });
      return apiError(c, 500, "internal", "Gagal membuat label peralatan.");
    }
  };

exportPdfRoutes.get("/equipment/qr/labels/pdf", denyNonHseSession, requirePrincipal, bulkLabelHandler("pdf"));
exportPdfRoutes.get("/equipment/qr/labels/image", denyNonHseSession, requirePrincipal, bulkLabelHandler("image"));

/* ---------------------- badge PDF B2-4 (tanpa token) ---------------------- */

exportPdfRoutes.get("/people/:id/badge/pdf", denyNonHseSession, requirePrincipal, async (c) => {
  if (isPrefetch(c)) return prefetchResponse();
  try {
    const id = c.req.param("id");
    if (!isUuid(id)) {
      auditReject("people-badge-pdf-param", { status: 404 });
      return apiError(c, 404, "not_found", "Person not found.");
    }
    const principal = c.get("principal");
    if (!hasPermission(principal, "people.manage")) {
      auditReject("people-badge-pdf-permission", { status: 403 });
      return apiError(c, 403, "forbidden", "Tidak memiliki izin mencetak badge people.");
    }
    const tenantId = await tenantIdFor(principal);
    if (!tenantId) return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");
    const row = await fetchExportRecord("people", principal, id, tenantId);
    if (!row) return apiError(c, 404, "not_found", "Person not found.");
    const display = String(row.formalName ?? [row.firstName, row.lastName].filter(Boolean).join(" ").trim());
    auditExport("people-badge-pdf", { id, format: "pdf" });
    return pdfResponse(
      c,
      principal,
      "Nathara HSE — ID badge",
      [
        `Name: ${display}`,
        `Employee no: ${String(row.employeeNo ?? "")}`,
        `Status: ${String(row.status ?? "")}`,
        `Verify: ${appBase()}/verify/person/{badgeToken}`,
      ],
      `badge-${id.slice(0, 8)}.pdf`,
    );
  } catch (err) {
    auditReject("people-badge-pdf", { reason: err instanceof Error ? err.name : "unknown" });
    return apiError(c, 500, "internal", "Gagal membuat badge PDF.");
  }
});

/* -------------------------- blank / vehicle-log --------------------------- */

exportPdfRoutes.get("/hazard-assessments/blank/pdf", denyNonHseSession, requirePrincipal, async (c) => {
  if (isPrefetch(c)) return prefetchResponse();
  try {
    const principal = c.get("principal");
    if (!hasPermission(principal, "hazid.create") && !hasPermission(principal, "hazid.manage")) {
      auditReject("hazid-blank-permission", { status: 403 });
      return apiError(c, 403, "forbidden", "Tidak memiliki izin membuat formulir HIRARC.");
    }
    const typeId = new URL(c.req.url).searchParams.get("typeId");
    if (typeId && !isUuid(typeId)) return apiError(c, 404, "not_found", "Assessment type not found");
    auditExport("hazard-assessment-blank", { format: "pdf", id: typeId ?? undefined });
    return pdfResponse(
      c,
      principal,
      "Nathara HSE — Hazard assessment (blank)",
      ["Job scope: ", "Location: ", "Hazard: ", "Risk rating: ", "Control measure: ", "Sign-off: "],
      "hazard-assessment-blank.pdf",
    );
  } catch (err) {
    auditReject("hazid-blank", { reason: err instanceof Error ? err.name : "unknown" });
    return apiError(c, 500, "internal", "Gagal membuat formulir HIRARC.");
  }
});

/** STATIS SEBELUM `/equipment/:id/pdf` — tidak ada param id di path ini. */
exportPdfRoutes.get("/equipment/vehicle-log/pdf", denyNonHseSession, requirePrincipal, async (c) => {
  if (isPrefetch(c)) return prefetchResponse();
  try {
    const principal = c.get("principal");
    if (!hasPermission(principal, "equipment.read.all") && !hasPermission(principal, "equipment.read.site")) {
      auditReject("vehicle-log-pdf-permission", { status: 403 });
      return apiError(c, 403, "forbidden", "Tidak memiliki izin mencetak log kendaraan.");
    }
    const params = new URL(c.req.url).searchParams;
    const driver = params.get("driver");
    const vehicle = params.get("vehicle");
    if (!driver || !vehicle) {
      return apiError(c, 400, "invalid_request", "Choose a driver and vehicle first.");
    }
    auditExport("vehicle-log-pdf", { format: "pdf" });
    return pdfResponse(
      c,
      principal,
      "Nathara HSE — Vehicle log",
      [
        `Month: ${params.get("month") ?? ""}`,
        `Driver: ${driver}`,
        `Vehicle: ${vehicle}`,
        `Mode: ${params.get("mode") ?? ""}`,
        "Ringkasan log kendaraan dicetak dari data tenant aktif.",
      ],
      "vehicle-log.pdf",
    );
  } catch (err) {
    auditReject("vehicle-log-pdf", { reason: err instanceof Error ? err.name : "unknown" });
    return apiError(c, 500, "internal", "Gagal membuat ringkasan log kendaraan.");
  }
});
