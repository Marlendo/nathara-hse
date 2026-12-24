/**
 * SA-HSE-0036 B1 — formatter bersama untuk detail Inspeksi admin & workspace
 * (DISPLAY ONLY). Kunci lookup/query/body tetap nilai asli; hanya render yang
 * disatukan supaya enum/tanggal/uuid tidak bocor dan kedua dashboard identik.
 */
import {
  formatIncidentDateTime,
  tenantUserLabel,
} from "./incident-form";
import { statusLabelId } from "./ui/labels";

type Row = Record<string, unknown>;

/** "Nama — email" / "Belum ditugaskan" / "Tidak tercatat". */
export function inspectorLabel(row: Row): string {
  return tenantUserLabel(
    row,
    "inspectorTenantUserId",
    "inspectorName",
    "inspectorEmail",
    "Belum ditugaskan",
  );
}

/** "Nama — email" / "Belum ditentukan" / "Tidak tercatat". */
export function supervisorLabel(row: Row): string {
  return tenantUserLabel(
    row,
    "supervisorTenantUserId",
    "supervisorName",
    "supervisorEmail",
    "Belum ditentukan",
  );
}

/** Satu formatter untuk `DetailField` Inspeksi di admin maupun workspace. */
export function formatInspectionValue(field: string, value: unknown, row: Row): unknown {
  const empty = value === null || value === undefined || value === "";
  switch (field) {
    case "status":
      return empty ? "—" : statusLabelId(value);
    case "typeId":
      return typeof row.typeName === "string" && row.typeName.trim()
        ? row.typeName
        : "—";
    case "inspectorTenantUserId":
      return inspectorLabel(row);
    case "supervisorTenantUserId":
      return supervisorLabel(row);
    case "submittedByTenantUserId":
      return tenantUserLabel(row, field, "submittedByName", "submittedByEmail", "—");
    case "closedByTenantUserId":
      return tenantUserLabel(row, field, "closedByName", "closedByEmail", "—");
    case "occurredAt":
    case "submittedAt":
    case "closedAt":
    case "customerSignedAt":
      return formatIncidentDateTime(value);
    default:
      return value;
  }
}
