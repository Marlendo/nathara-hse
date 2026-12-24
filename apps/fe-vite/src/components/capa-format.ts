/**
 * SA-HSE-0035 P2b — formatter bersama untuk detail CAPA admin & workspace
 * (DISPLAY ONLY). Kunci lookup/query/body tetap nilai asli; hanya render yang
 * disatukan supaya enum/tanggal/uuid tidak bocor dan kedua dashboard identik.
 */
import {
  formatIncidentDate,
  formatIncidentDateTime,
  tenantUserLabel,
} from "./incident-form";
import { capaSeverityLabelId, capaSourceLabelId, statusLabelId } from "./ui/labels";

type Row = Record<string, unknown>;

/** "Nama — email" / "Belum ditugaskan" / "Tidak tercatat". */
export function capaOwnerLabel(row: Row): string {
  return tenantUserLabel(
    row,
    "ownerTenantUserId",
    "ownerName",
    "ownerEmail",
    "Belum ditugaskan",
  );
}

/** "Nama — email" / "Belum diverifikasi" / "Tidak tercatat". */
export function capaVerifierLabel(row: Row): string {
  return tenantUserLabel(
    row,
    "verifiedByTenantUserId",
    "verifiedByName",
    "verifiedByEmail",
    "Belum diverifikasi",
  );
}

/** Satu formatter untuk `DetailField` CAPA di admin maupun workspace. */
export function formatCapaValue(field: string, value: unknown, row: Row): unknown {
  const empty = value === null || value === undefined || value === "";
  switch (field) {
    case "status":
      return empty ? "—" : statusLabelId(value);
    case "severity":
      return empty ? "—" : capaSeverityLabelId(value);
    case "source":
      return empty ? "—" : capaSourceLabelId(value);
    case "ownerTenantUserId":
      return capaOwnerLabel(row);
    case "verifiedByTenantUserId":
      return capaVerifierLabel(row);
    case "assignedOn":
    case "dueOn":
      return formatIncidentDate(value);
    case "verifiedAt":
    case "closedAt":
      return formatIncidentDateTime(value);
    default:
      return value;
  }
}
