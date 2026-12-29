/**
 * Resolver nama proyeksi BE + provisioning karyawan.
 * Jalankan: `bun test apps/be-hono/src/lib/employee-display.test.ts`
 */
import { describe, expect, test } from "bun:test";
import { isGenericEmployeeName, resolveEmployeeName, UNKNOWN_EMPLOYEE_NAME } from "./employee-display";

describe("BE — resolver nama karyawan", () => {
  test("nama asli dipertahankan, sufiks username dilepas", () => {
    expect(resolveEmployeeName("Budi Santoso", "budi@nathara.ac.id")).toBe("Budi Santoso");
    expect(resolveEmployeeName("Budi Santoso (budi)", "budi@nathara.ac.id")).toBe("Budi Santoso");
  });

  test("generik / kosong → lokal-part email", () => {
    expect(isGenericEmployeeName("Pengguna Nathara HSE (priyaardhana)")).toBe(true);
    expect(resolveEmployeeName("Pengguna Nathara HSE (priyaardhana)", "priyaardhana@gmail.com")).toBe("priyaardhana");
    expect(resolveEmployeeName("Pengguna Nathara HSE (ardhana332)", "ardhana332@gmail.com")).toBe("ardhana332");
    expect(resolveEmployeeName("", "ardhana332@gmail.com")).toBe("ardhana332");
  });

  test("displayName bermakna jadi cadangan; keduanya kosong → Tidak diketahui", () => {
    expect(resolveEmployeeName("Pengguna Nathara HSE (x)", "x@nathara.ac.id", "Ardhana")).toBe("Ardhana");
    expect(resolveEmployeeName(null, "@nathara.ac.id")).toBe(UNKNOWN_EMPLOYEE_NAME);
  });
});
