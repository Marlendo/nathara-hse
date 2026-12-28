import { describe, expect, test } from "bun:test";
import {
  AUDIT_ACTION_LABEL_ID as FE_AUDIT_ACTION_LABEL_ID,
  AUDIT_ENTITY_LABEL_ID as FE_AUDIT_ENTITY_LABEL_ID,
  actionLabel,
  auditActionLabel as feAuditActionLabel,
  auditEntityLabel as feAuditEntityLabel,
  capaSeverityLabelId,
  capaSourceLabelId,
  fieldLabelId,
  hiraStateLabel,
  labelOf,
  moduleLabel,
  navLabel,
  statusLabelId,
  termLabel,
} from "../../../fe-vite/src/components/ui/labels";
import {
  AUDIT_ACTION_LABEL_ID,
  AUDIT_ENTITY_LABEL_ID,
  auditActionLabel as beAuditActionLabel,
  auditEntityLabel as beAuditEntityLabel,
} from "./audit-labels";

describe("SA-HSE-0035 U — kamus label UI tunggal", () => {
  test("U1 modul & nav CAPA", () => {
    expect(moduleLabel("capa")).toBe("CAPA");
    expect(navLabel("capa")).toBe("CAPA");
  });

  test("U2 istilah berkunci camelCase", () => {
    expect(termLabel("createdAt")).toBe("Dibuat");
    expect(termLabel("occurredAt")).toBe("Waktu kejadian");
    expect(termLabel("reportedBy")).toBe("Dilaporkan oleh");
    expect(termLabel("crewRoster")).toBe("Tanda tangan regu");
    expect(termLabel("assessmentType")).toBe("Jenis penilaian");
    expect(termLabel("incidentType")).toBe("Jenis insiden");
    expect(termLabel("inspectionType")).toBe("Jenis inspeksi");
  });

  test("U3 aksi berkunci camelCase", () => {
    expect(actionLabel("startWork")).toBe("Mulai kerjakan");
    expect(actionLabel("sendVerification")).toBe("Kirim verifikasi");
    expect(actionLabel("verifyAndClose")).toBe("Verifikasi & tutup");
    expect(actionLabel("returnForFix")).toBe("Kembalikan");
    expect(actionLabel("viewDetail")).toBe("Lihat detail");
    expect(actionLabel("reportIncident")).toBe("Lapor insiden");
    expect(actionLabel("submitHira")).toBe("Ajukan penilaian HIRA");
    expect(actionLabel("saveChanges")).toBe("Simpan perubahan");
    expect(actionLabel("saveProgress")).toBe("Simpan progres");
  });

  test("U4 field label", () => {
    expect(fieldLabelId("createdAt")).toBe("Dibuat");
    expect(fieldLabelId("updatedAt")).toBe("Diperbarui");
    expect(fieldLabelId("ownerTenantUserId")).toBe("Penanggung jawab");
    expect(fieldLabelId("verifiedByTenantUserId")).toBe("Diperiksa oleh");
  });

  test("U5 severity CAPA", () => {
    expect(capaSeverityLabelId("low")).toBe("Rendah");
    expect(capaSeverityLabelId("medium")).toBe("Sedang");
    expect(capaSeverityLabelId("high")).toBe("Tinggi");
    expect(capaSeverityLabelId("critical")).toBe("Kritis");
    expect(capaSeverityLabelId("unknown_value")).toBe("unknown_value");
  });

  test("U6 source CAPA (jsha = JSA)", () => {
    expect(capaSourceLabelId("incident")).toBe("Insiden");
    expect(capaSourceLabelId("jsha")).toBe("JSA");
    expect(capaSourceLabelId("unknown_source")).toBe("unknown_source");
  });

  test("U7 kunci lowercase lama tetap", () => {
    expect(statusLabelId("in_progress")).toBe("Dikerjakan");
    expect(hiraStateLabel("pending")).toBe("Menunggu tinjauan");
    expect(termLabel("status")).toBe("Status");
    expect(labelOf("in_progress", "status")).toBe("Dikerjakan");
    expect(labelOf("capa", "module")).toBe("CAPA");
  });

  test("U8 fallback aman untuk input tak dikenal/kosong", () => {
    expect(moduleLabel("unknown_module")).toBe("unknown_module");
    expect(navLabel("unknown_nav")).toBe("unknown_nav");
    expect(actionLabel("")).toBe("");
    expect(termLabel(null)).toBe("");
    expect(fieldLabelId("unknown_field")).toBe("unknown_field");
    expect(statusLabelId(undefined)).toBe("");
    expect(hiraStateLabel("unknown_state")).toBe("unknown_state");
    expect(labelOf(undefined, "action")).toBe("");
  });

  test("U9 kamus audit BE = FE (entitas/aksi) & fallback tanpa kunci mentah", () => {
    expect(AUDIT_ENTITY_LABEL_ID).toEqual(FE_AUDIT_ENTITY_LABEL_ID);
    expect(AUDIT_ACTION_LABEL_ID).toEqual(FE_AUDIT_ACTION_LABEL_ID);
    for (const key of ["corrective_action", "hazid_assessment", "incident", "inspection_record", "tenant", "user"]) {
      expect(beAuditEntityLabel(key)).toBe(feAuditEntityLabel(key));
    }
    for (const key of ["status_change", "review", "create", "update", "delete", "sign", "lock", "unlock"]) {
      expect(beAuditActionLabel(key)).toBe(feAuditActionLabel(key));
    }
    expect(beAuditEntityLabel("206aa267-3f4b-4a1c-9d2e-7c1a9f0b1234")).toBe("Lainnya");
    expect(feAuditEntityLabel("206aa267-3f4b-4a1c-9d2e-7c1a9f0b1234")).toBe("Lainnya");
  });
});
