/**
 * B2-6 — keluarga `export.csv` (12 handler lama) + 2 ekspor laporan/insight.
 *
 * Port 1:1 kontrak `apps/web/src/app/(app)/**\/export.csv/route.ts`:
 * GET, prefetch → 204, `q`/`status`/`type`/`columns`/`sort`/`dir` diproses,
 * batas 10.000 baris (422 + header `X-Nathara-Export-Row-Limit`),
 * `Content-Type: text/csv; charset=utf-8` + `Content-Disposition: attachment`.
 * Guard kanonis admin/HSE + permission + tenant; audit hanya keluarga/jumlah.
 */
import { Hono } from "hono";
import type { Context } from "hono";
import { auditExport, auditReject } from "../../lib/audit";
import {
  buildXlsx,
  csvColumns,
  csvResponse,
  fileResponse,
  isPrefetch,
  pdfResponse,
  prefetchResponse,
  selectCsvColumns,
  timestamped,
} from "../../lib/export-format";
import { EXPORT_MAX_ROWS, fetchExportRecord, fetchExportRows } from "../../lib/export-data";
import { apiError } from "../../lib/http";
import { hasPermission, requirePrincipal, tenantIdFor, type Principal, type PrincipalEnv } from "../../lib/principal";
import { denyNonHseSession } from "../../middlewares/guard";

export const exportCsvRoutes = new Hono<PrincipalEnv>();

type Column = readonly [label: string, field: string];
type CsvSpec = {
  path: string;
  key: string;
  prefix: string;
  permission: readonly string[];
  columns: readonly Column[];
  filters?: readonly string[];
  defaultStatus?: string;
};

const SPECS: readonly CsvSpec[] = [
  {
    path: "/incidents/export.csv",
    key: "incidents",
    prefix: "incidents",
    permission: ["incidents.read.all", "incidents.read.site", "incidents.read.self"],
    filters: ["type"],
    columns: [
      ["Reference", "reference"], ["Occurred", "occurredAt"], ["Type", "type"],
      ["Severity", "severity"], ["Status", "status"], ["Title", "title"],
      ["Site", "siteOrgUnitId"], ["Description", "description"], ["Location", "location"],
      ["Actual severity", "actualSeverity"], ["Potential severity", "potentialSeverity"],
      ["Person assessed", "experiencePersonName"], ["Experience with the process", "processExperience"],
      ["Crew response", "crewResponse"], ["Site conditions", "siteConditions"],
    ],
  },
  {
    path: "/corrective-actions/export.csv",
    key: "corrective-actions",
    prefix: "corrective-actions",
    permission: ["ca.read.all", "ca.read.site", "ca.read.self"],
    defaultStatus: "open",
    filters: ["severity"],
    columns: [
      ["Reference", "reference"], ["Title", "title"], ["Severity", "severity"],
      ["Status", "status"], ["Source", "source"], ["Assigned on", "assignedOn"],
      ["Due on", "dueOn"], ["Owner", "ownerTenantUserId"], ["Root cause", "rootCause"],
      ["Action taken", "actionTaken"], ["Description", "description"],
    ],
  },
  {
    path: "/documents/export.csv",
    key: "documents",
    prefix: "documents",
    permission: ["documents.manage"],
    filters: ["category", "type"],
    columns: [
      ["Title", "title"], ["Key", "key"], ["Status", "status"], ["Type", "typeId"],
      ["Category", "categoryId"], ["Next review", "nextReviewOn"], ["Owner", "ownerTenantUserId"],
      ["Description", "description"], ["Created", "createdAt"],
    ],
  },
  {
    path: "/equipment/export.csv",
    key: "equipment",
    prefix: "equipment",
    permission: ["equipment.read.all", "equipment.read.site"],
    columns: [
      ["Asset tag", "assetTag"], ["Name", "name"], ["Serial", "serialNumber"],
      ["Status", "status"], ["Type", "typeId"], ["Category", "categoryId"],
      ["Manufacturer", "manufacturer"], ["Model", "model"], ["License plate", "licensePlate"],
      ["Site", "currentSiteOrgUnitId"], ["Created", "createdAt"],
    ],
  },
  {
    path: "/equipment/vehicle-log/export.csv",
    key: "vehicle-log",
    prefix: "vehicle-log-summary",
    permission: ["equipment.read.all", "equipment.read.site"],
    filters: ["year", "vehicle"],
    columns: [
      ["Entry date", "entryDate"], ["Vehicle", "equipmentItemId"], ["Kind", "kind"],
      ["Title", "title"], ["Details", "details"], ["Amount", "amount"],
      ["Site", "siteOrgUnitId"], ["Person", "personPersonId"], ["Created", "createdAt"],
    ],
  },
  {
    path: "/inspections/export.csv",
    key: "inspections",
    prefix: "inspections",
    permission: ["inspections.read.all", "inspections.read.site", "inspections.read.self"],
    filters: ["type", "site", "inspector", "signed", "dateFrom", "dateTo"],
    columns: [
      ["Reference", "reference"], ["Type", "typeId"], ["Status", "status"],
      ["Occurred", "occurredAt"], ["Site", "siteOrgUnitId"], ["Location", "locationOnSite"],
      ["Inspector", "inspectorTenantUserId"], ["Submitted", "submittedAt"], ["Closed", "closedAt"],
      ["Notes", "notes"],
    ],
  },
  {
    path: "/journals/export.csv",
    key: "journals",
    prefix: "journals",
    permission: ["journals.read.all", "journals.read.self"],
    columns: [
      ["Reference", "reference"], ["Title", "title"], ["Entry date", "entryDate"],
      ["Definition", "definition"], ["Person", "personId"], ["Status", "status"],
      ["Summary", "summary"], ["Submitted", "submittedAt"], ["Locked", "lockedAt"],
    ],
  },
  {
    path: "/locations/export.csv",
    key: "locations",
    prefix: "locations",
    permission: ["locations.read.all", "admin.org.manage"],
    defaultStatus: "active",
    columns: [
      ["Name", "name"], ["Code", "code"], ["Level", "level"], ["Parent", "parentId"],
      ["Geofence (m)", "geofenceMeters"], ["Equipment base", "isEquipmentBase"],
      ["Address", "address"],
    ],
  },
  {
    path: "/ppe/export.csv",
    key: "ppe",
    prefix: "ppe",
    permission: ["ppe.read.all"],
    columns: [
      ["Serial", "serialNumber"], ["Type", "typeId"], ["Size", "size"], ["Status", "status"],
      ["Holder", "currentHolderPersonId"], ["Expires", "expiresOn"],
      ["Last inspection", "lastInspectionOn"], ["Next inspection", "nextInspectionDue"],
      ["Last annual", "lastAnnualInspectionOn"], ["Next annual", "nextAnnualInspectionDue"],
    ],
  },
  {
    path: "/tools/safe-distance/export.csv",
    key: "safe-distance",
    prefix: "safe-distance",
    permission: ["tools.safe-distance.read", "tools.manage"],
    filters: ["method"],
    columns: [
      ["Reference", "reference"], ["Name", "name"], ["Method", "method"], ["Unit", "unit"],
      ["Test pressure", "testPressure"], ["Volume", "totalVolume"], ["NASA result", "resultNasa"],
      ["Site", "siteOrgUnitId"], ["Operator", "operatorPersonId"], ["Created", "createdAt"],
    ],
  },
  {
    path: "/training/courses/export.csv",
    key: "training-courses",
    prefix: "training-courses",
    permission: ["training.read.all", "training.course.manage"],
    filters: ["delivery"],
    columns: [
      ["Code", "code"], ["Name", "name"], ["Description", "description"],
      ["Course type", "courseType"], ["Delivery", "deliveryType"],
      ["Duration (min)", "durationMinutes"], ["Valid for (months)", "validForMonths"],
      ["Requires evaluator", "requiresEvaluator"], ["Created", "createdAt"],
    ],
  },
  // SA-HSE-0033 P9 (D33-15 = A) — header/kolom aman saja; TANPA `reviewNote`
  // (teks bebas berisiko PII) dan tanpa nama/email penandatangan.
  {
    path: "/hazard-assessments/export.csv",
    key: "hazard-assessments",
    prefix: "hazard-assessment",
    permission: ["hazid.read.all", "hazid.read.site", "hazid.read.self"],
    filters: ["reviewStatus", "locked"],
    columns: [
      ["Reference", "reference"], ["Job scope", "jobScope"], ["Occurred", "occurredAt"],
      ["Location", "locationOnSite"], ["Assessment type", "assessmentTypeId"],
      ["Review status", "reviewStatus"], ["Signing revision", "signingRevision"],
      ["Frozen at", "signingFrozenAt"], ["Locked", "locked"], ["Reviewed at", "reviewedAt"],
      ["Created", "createdAt"],
    ],
  },
  {
    path: "/apps/responses/export.csv",
    key: "apps-responses",
    prefix: "form-responses",
    permission: ["forms.response.read.all", "forms.response.read.site", "forms.response.read.self"],
    filters: ["template"],
    columns: [
      ["External reference", "externalReference"], ["Issuer", "externalIssuer"],
      ["Status", "status"], ["Template", "templateId"], ["Step", "currentStep"],
      ["Submitted", "submittedAt"], ["Closed", "closedAt"], ["Locked", "locked"],
      ["Created", "createdAt"],
    ],
  },
];

function allowed(principal: Principal, spec: CsvSpec): boolean {
  return spec.permission.some((permission) => hasPermission(principal, permission));
}

function guardPermission(c: Context<PrincipalEnv>, spec: CsvSpec): Response | null {
  const principal = c.get("principal");
  if (allowed(principal, spec)) return null;
  auditReject(`export-csv-${spec.key}-permission`, { status: 403 });
  return apiError(c, 403, "forbidden", `Tidak memiliki izin ekspor ${spec.key}.`);
}

function makeHandler(spec: CsvSpec) {
  return async (c: Context<PrincipalEnv>): Promise<Response> => {
    if (isPrefetch(c)) return prefetchResponse();
    try {
      const denied = guardPermission(c, spec);
      if (denied) return denied;
      const principal = c.get("principal");
      const tenantId = await tenantIdFor(principal);
      if (!tenantId) return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");

      const params = new URL(c.req.url).searchParams;
      const filters: Record<string, string | undefined> = {};
      for (const name of spec.filters ?? []) {
        const value = params.get(name)?.trim();
        if (value) filters[name] = value;
      }
      const { rows, overflow } = await fetchExportRows(
        spec.key,
        principal,
        {
          q: params.get("q") ?? "",
          status: params.get("status") ?? spec.defaultStatus,
          sort: params.get("sort") ?? "",
          dir: params.get("dir") ?? "desc",
          filters,
        },
        tenantId,
      );
      if (overflow) {
        c.header("X-Nathara-Export-Row-Limit", String(EXPORT_MAX_ROWS));
        return apiError(c, 422, "row_limit", `Ekspor melebihi ${EXPORT_MAX_ROWS} baris. Persempit filter.`);
      }

      const columns = csvColumns(spec.columns.map(([label]) => label));
      const selection = selectCsvColumns(params, columns);
      auditExport(`csv:${spec.key}`, { format: "csv", count: rows.length });
      return csvResponse(
        c,
        principal,
        timestamped(spec.prefix, "csv"),
        selection.headers,
        rows.map((row) => selection.project(spec.columns.map(([, field]) => row[field]))),
      );
    } catch (err) {
      auditReject(`export-csv-${spec.key}`, { reason: err instanceof Error ? err.name : "unknown" });
      return apiError(c, 500, "internal", "Gagal membuat ekspor CSV.");
    }
  };
}

for (const spec of SPECS) exportCsvRoutes.get(spec.path, denyNonHseSession, requirePrincipal, makeHandler(spec));

/* ----------------------- insights/cards/:id/export ------------------------ */

exportCsvRoutes.get("/insights/cards/:id/export", denyNonHseSession, requirePrincipal, async (c) => {
  if (isPrefetch(c)) return prefetchResponse();
  try {
    const principal = c.get("principal");
    if (!hasPermission(principal, "insights.read")) {
      auditReject("insight-export-permission", { status: 403 });
      return apiError(c, 403, "forbidden", "Tidak memiliki izin ekspor insight.");
    }
    const id = c.req.param("id");
    const tenantId = await tenantIdFor(principal);
    if (!tenantId) return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");
    const card = await fetchExportRecord("insight-cards", principal, id, tenantId);
    if (!card) return apiError(c, 404, "not_found", "Kartu insight tidak ditemukan.");

    const params = new URL(c.req.url).searchParams;
    const format = params.get("format") === "pdf" ? "pdf" : "csv";
    const lines = [
      `Name: ${String(card.name ?? "")}`,
      `Card: ${String(card.id ?? "")}`,
      "Ringkasan result tersedia setelah modul analytics diaktifkan (B2-7).",
    ];
    auditExport("insight-card", { id, format });
    if (format === "pdf") {
      return pdfResponse(c, principal, "Nathara HSE — Insight card", lines, `insight-card-${id.slice(0, 8)}.pdf`, false);
    }
    return csvResponse(c, principal, `insight-card-${id.slice(0, 8)}.csv`, ["Field", "Value"], lines.map((line) => {
      const split = line.indexOf(":");
      return [line.slice(0, split), line.slice(split + 1).trim()];
    }));
  } catch (err) {
    auditReject("insight-export", { reason: err instanceof Error ? err.name : "unknown" });
    return apiError(c, 500, "internal", "Gagal mengekspor kartu insight.");
  }
});

/* --------------------- reports/definitions/:id/export --------------------- */

exportCsvRoutes.get("/reports/definitions/:id/export", denyNonHseSession, requirePrincipal, async (c) => {
  if (isPrefetch(c)) return prefetchResponse();
  try {
    const principal = c.get("principal");
    if (!hasPermission(principal, "reports.read")) {
      auditReject("report-export-permission", { status: 403 });
      return apiError(c, 403, "forbidden", "Tidak memiliki izin ekspor laporan.");
    }
    const id = c.req.param("id");
    const tenantId = await tenantIdFor(principal);
    if (!tenantId) return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");
    const definition = await fetchExportRecord("reports", principal, id, tenantId);
    if (!definition) return apiError(c, 404, "not_found", "Definisi laporan tidak ditemukan.");

    const params = new URL(c.req.url).searchParams;
    const formatParam = params.get("format");
    const format = formatParam === "xlsx" || formatParam === "pdf" || formatParam === "wallet-pdf"
      ? formatParam
      : "csv";
    const filtersParam = params.get("filters");
    if (filtersParam && filtersParam.length > 65_536) {
      return apiError(c, 400, "invalid_request", "Filter laporan terlalu besar.");
    }
    if (filtersParam) {
      try {
        JSON.parse(filtersParam);
      } catch {
        return apiError(c, 400, "invalid_request", "Filter laporan tidak valid.");
      }
    }
    const groupBy = params.get("groupBy")?.trim() ?? "";
    if (groupBy.length > 128) return apiError(c, 400, "invalid_request", "Grouping laporan tidak valid.");
    const sortColumn = params.get("sortColumn")?.trim() ?? "";
    if (sortColumn.length > 128) return apiError(c, 400, "invalid_request", "Sort laporan tidak valid.");

    const slug = String(definition.slug ?? "report").replace(/[^\w.\-]+/g, "-").slice(0, 60);
    const date = new Date().toISOString().slice(0, 10);
    const headers = ["Field", "Value"];
    const rows: string[][] = [
      ["Name", String(definition.name ?? "")],
      ["Slug", String(definition.slug ?? "")],
      ["Category", String(definition.category ?? "")],
      ["State", String(definition.state ?? "")],
      ["Description", String(definition.description ?? "")],
    ];
    auditExport("report-definition", { id, format });
    if (format === "xlsx") {
      return fileResponse(c, principal, buildXlsx(headers, rows), {
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename: `${slug}-${date}.xlsx`,
      });
    }
    if (format === "pdf" || format === "wallet-pdf") {
      return pdfResponse(c, principal, `Nathara HSE — ${definition.name ?? "Report"}`, rows.map(([k, v]) => `${k}: ${v}`), `${slug}-${date}.pdf`, false);
    }
    return csvResponse(c, principal, `${slug}-${date}.csv`, headers, rows, { bom: true });
  } catch (err) {
    auditReject("report-export", { reason: err instanceof Error ? err.name : "unknown" });
    return apiError(c, 500, "internal", "Gagal mengekspor laporan.");
  }
});
