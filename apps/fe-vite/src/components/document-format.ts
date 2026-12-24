/**
 * SA-HSE-0036 C (D36-7=A) — formatter bersama untuk detail Dokumen admin &
 * workspace (DISPLAY ONLY). Kunci lookup/query/body tetap nilai asli.
 * `sourceAttachmentId` disembunyikan dari grid detail (UUID teknis tidak
 * berguna bagi manusia; master/unduhan tetap lewat tombol unduhan admin).
 */
import { formatIncidentDate, tenantUserLabel } from "./incident-form";
import { statusLabelId } from "./ui/labels";

type Row = Record<string, unknown>;

/** "Nama — email" / "Belum ditugaskan" / "Tidak tercatat". */
export function documentOwnerLabel(row: Row): string {
  return tenantUserLabel(
    row,
    "ownerTenantUserId",
    "ownerName",
    "ownerEmail",
    "Belum ditugaskan",
  );
}

/** Satu formatter untuk `DetailField` Dokumen di admin maupun workspace. */
export function formatDocumentValue(field: string, value: unknown, row: Row): unknown {
  const empty = value === null || value === undefined || value === "";
  switch (field) {
    case "status":
      return empty ? "—" : statusLabelId(value);
    case "ownerTenantUserId":
      return documentOwnerLabel(row);
    case "nextReviewOn":
    case "headerIssuedOn":
    case "headerRevisedOn":
      return formatIncidentDate(value);
    // ID teknis tidak ditampilkan sebagai nilai utama (D36-7=A).
    case "typeId":
    case "categoryId":
    case "sourceAttachmentId":
      return "—";
    default:
      return value;
  }
}
