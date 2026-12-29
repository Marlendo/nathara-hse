/**
 * Resolver nama + label peran untuk kolom Karyawan (admin).
 * Jalankan: `bun test apps/fe-vite/src/components/employee-display.test.ts`
 */
import { describe, expect, test } from "bun:test";
import { resolveEmployeeName, UNKNOWN_EMPLOYEE_NAME } from "./employee-display";
import { employeeRoleLabel, labelOf } from "./ui/labels";

describe("Karyawan — resolver nama bersih", () => {
  test("nama asli dipertahankan tanpa sufiks username", () => {
    expect(resolveEmployeeName("Budi Santoso", "budi.santoso@nathara.ac.id")).toBe("Budi Santoso");
    expect(resolveEmployeeName("Budi Santoso (budis)", "budis@nathara.ac.id")).toBe("Budi Santoso");
    expect(resolveEmployeeName("Siti (Safety)", "siti@nathara.ac.id")).toBe("Siti (Safety)");
  });

  test("nama generik ditolak → lokal-part email apa adanya", () => {
    expect(
      resolveEmployeeName("Pengguna Nathara HSE (priyaardhana)", "priyaardhana@gmail.com"),
    ).toBe("priyaardhana");
    expect(
      resolveEmployeeName("Pengguna Nathara HSE (ardhana332)", "ardhana332@gmail.com"),
    ).toBe("ardhana332");
    expect(resolveEmployeeName("Pengguna Nathara HSE", "ardhana332@gmail.com")).toBe("ardhana332");
  });

  test("nama kosong → lokal-part email", () => {
    expect(resolveEmployeeName("", "priyaardhana@gmail.com")).toBe("priyaardhana");
    expect(resolveEmployeeName(null, "ardhana332@gmail.com")).toBe("ardhana332");
  });

  test("displayName bermakna dipakai bila nama utama generik", () => {
    expect(
      resolveEmployeeName("Pengguna Nathara HSE (priyaardhana)", "priyaardhana@gmail.com", "Priya Ardhana"),
    ).toBe("Priya Ardhana");
  });

  test("nama dan lokal-part kosong → Tidak diketahui", () => {
    expect(resolveEmployeeName("", "")).toBe(UNKNOWN_EMPLOYEE_NAME);
    expect(resolveEmployeeName("Pengguna Nathara HSE (x)", "  ")).toBe(UNKNOWN_EMPLOYEE_NAME);
    expect(resolveEmployeeName(null, "@nathara.ac.id")).toBe(UNKNOWN_EMPLOYEE_NAME);
  });
});

describe("Karyawan — label peran", () => {
  test("tenant admin → Admin/Administrator; member → Anggota", () => {
    expect(employeeRoleLabel("admin")).toBe("Admin");
    expect(employeeRoleLabel("tenant_admin")).toBe("Administrator");
    expect(employeeRoleLabel("member")).toBe("Anggota");
    expect(employeeRoleLabel("worker")).toBe("Pekerja");
    expect(labelOf("admin", "employeeRole")).toBe("Admin");
  });

  test("kosong → Anggota; tak dikenal/opak → humanisasi aman (tanpa UUID/enum mentah)", () => {
    expect(employeeRoleLabel(null)).toBe("Anggota");
    expect(employeeRoleLabel("")).toBe("Anggota");
    expect(employeeRoleLabel(undefined)).toBe("Anggota");
    const uuid = "550e8400-e29b-41d4-a716-446655440000";
    expect(employeeRoleLabel(uuid)).toBe("Anggota");
    expect(employeeRoleLabel(uuid)).not.toContain(uuid);
    expect(employeeRoleLabel("safety_officer_2")).toBe("Safety Officer 2");
    expect(employeeRoleLabel("opaque-token-123")).not.toContain("opaque-token-123");
  });
});
