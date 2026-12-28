/**
 * SA-HSE-0037 (U-EQ37-1) — formatter bersama Peralatan.
 * Jalankan: `bun test apps/fe-vite/src/components/equipment-format.test.ts`
 */
import { describe, expect, test } from "bun:test";
import { formatEquipmentValue } from "./equipment-format";

describe("SA-HSE-0037 — U-EQ37-1 formatter Peralatan", () => {
  test("status, pemegang (field baru + alias lama), ownership, tanggal, isMissing", () => {
    const row = {
      status: "in_repair",
      currentHolderTenantUserId: "99999999-9999-4999-8999-999999999999",
      currentHolderName: "Budi Pegang",
      ownership: "leased",
      purchaseDate: "2026-05-10",
      lastPreUseInspectionAt: "2026-03-01T01:59:00.000Z",
      isMissing: false,
      notes: "Catatan uji",
    };
    expect(formatEquipmentValue("status", row.status, row)).toBe("Dalam perbaikan");
    expect(formatEquipmentValue("currentHolderTenantUserId", row.currentHolderTenantUserId, row)).toBe("Budi Pegang");
    expect(formatEquipmentValue("currentHolderPersonId", row.currentHolderTenantUserId, row)).toBe("Budi Pegang");
    expect(formatEquipmentValue("currentHolderTenantUserId", null, {})).toBe("Belum dipegang");
    expect(formatEquipmentValue("currentHolderPersonId", null, {})).toBe("Belum dipegang");
    expect(formatEquipmentValue("ownership", row.ownership, row)).toBe("Sewa-beli");
    expect(formatEquipmentValue("purchaseDate", row.purchaseDate, row)).toBe("10 Mei 2026");
    expect(formatEquipmentValue("lastPreUseInspectionAt", row.lastPreUseInspectionAt, row)).toBe("1 Mar 2026, 08.59");
    expect(formatEquipmentValue("isMissing", row.isMissing, row)).toBe("Tidak");
    expect(formatEquipmentValue("isMissing", true, row)).toBe("Ya");
    expect(formatEquipmentValue("notes", row.notes, row)).toBe("Catatan uji");
  });
});
