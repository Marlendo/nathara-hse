import { describe, expect, test } from "bun:test";
import {
  actionLabel,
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
});
