/**
 * SA-HSE-0036 B1 (U) — formatter bersama Inspeksi + KPI "Inspeksi aktif".
 * Jalankan: `bun test apps/fe-vite/src/components/inspection-format.test.ts`
 */
import { describe, expect, test } from "bun:test";
import { formatInspectionValue, inspectorLabel, supervisorLabel } from "./inspection-format";
import { countInspectionActive } from "./batch2";

describe("SA-HSE-0036 B1 — U formatter Inspeksi & KPI aktif", () => {
  test("status → label Indonesia; typeId → typeName; tanggal → format Indonesia", () => {
    const row = {
      status: "in_progress",
      typeId: "88888888-8888-4888-8888-888888888888",
      typeName: "Inspeksi Lapangan",
      occurredAt: "2026-03-01T01:59:00.000Z",
    };
    expect(formatInspectionValue("status", row.status, row)).toBe("Dikerjakan");
    expect(formatInspectionValue("typeId", row.typeId, row)).toBe("Inspeksi Lapangan");
    expect(formatInspectionValue("occurredAt", row.occurredAt, row)).toBe("1 Mar 2026, 08.59");
    expect(formatInspectionValue("notes", "Catatan uji", row)).toBe("Catatan uji");
  });

  test("pemeriksa/supervisor opsional → 'Belum ditugaskan' / 'Belum ditentukan'", () => {
    const empty = { inspectorTenantUserId: null, supervisorTenantUserId: null };
    expect(inspectorLabel(empty)).toBe("Belum ditugaskan");
    expect(supervisorLabel(empty)).toBe("Belum ditentukan");
    const withName = {
      inspectorTenantUserId: "33333333-3333-4333-8333-333333333333",
      inspectorName: "Budi Santoso",
      inspectorEmail: "budi@example.test",
    };
    expect(inspectorLabel(withName)).toBe("Budi Santoso — budi@example.test");
    expect(formatInspectionValue("submittedByTenantUserId", null, {})).toBe("—");
  });

  test("countInspectionActive menghitung draft + in_progress saja", () => {
    expect(countInspectionActive([
      { status: "draft" },
      { status: "in_progress" },
      { status: "submitted" },
      { status: "closed" },
      { status: "other" },
    ])).toBe(2);
    expect(countInspectionActive([])).toBe(0);
  });
});
