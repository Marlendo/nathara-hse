/**
 * SA-HSE-0037 — formatter bersama untuk detail Peralatan admin & workspace
 * (DISPLAY ONLY). Kunci lookup/query/body tetap nilai asli.
 */
import { formatIncidentDate, formatIncidentDateTime } from "./incident-form";
import { statusLabelId } from "./ui/labels";

type Row = Record<string, unknown>;

const OWNERSHIP_LABEL: Record<string, string> = {
  owned: "Milik sendiri",
  rented: "Disewa",
  leased: "Sewa-beli",
};

/** Satu formatter untuk `DetailField` Peralatan di admin maupun workspace. */
export function formatEquipmentValue(field: string, value: unknown, row: Row): unknown {
  const empty = value === null || value === undefined || value === "";
  switch (field) {
    case "status":
      return empty ? "—" : statusLabelId(value);
    case "currentHolderTenantUserId":
    case "currentHolderPersonId": { // alias transisional SA-HSE-0037 (baris grid lama); hapus pada cleanup dormant
      const name = typeof row.currentHolderName === "string" ? row.currentHolderName.trim() : "";
      return name || "Belum dipegang";
    }
    case "ownership":
      return empty ? "—" : (OWNERSHIP_LABEL[String(value)] ?? String(value));
    case "isMissing":
      return empty ? "Tidak" : value ? "Ya" : "Tidak";
    case "purchaseDate":
    case "rentalEndsOn":
    case "warrantyExpiresOn":
    case "registrationExpiresOn":
    case "insuranceExpiresOn":
      return formatIncidentDate(value);
    case "lastPreUseInspectionAt":
      return formatIncidentDateTime(value);
    default:
      return value;
  }
}
