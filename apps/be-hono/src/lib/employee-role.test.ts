/**
 * Prioritas sumber peran proyeksi `/v1/admin/employees` (display-only).
 * Jalankan: `bun test apps/be-hono/src/lib/employee-role.test.ts`
 */
import { describe, expect, test } from "bun:test";
import {
  employeeDisplayRoleFromClaims,
  indexRoleAssignments,
  resolveEmployeeRole,
} from "./employee-role";

describe("BE — prioritas sumber peran karyawan", () => {
  test("penugasan peran tenant → kunci peran (admin menang bila multi-role)", () => {
    const index = indexRoleAssignments([
      { tenantUserId: "tu-1", roleKey: "worker" },
      { tenantUserId: "tu-1", roleKey: "admin" },
      { tenantUserId: "tu-2", roleKey: "member" },
    ]);
    expect(index.get("tu-1")).toBe("admin");
    expect(index.get("tu-2")).toBe("member");
    expect(resolveEmployeeRole({ assignedRole: index.get("tu-1") })).toBe("admin");
    expect(resolveEmployeeRole({ assignedRole: index.get("tu-2") })).toBe("member");
  });

  test("tanpa penugasan → isSuperAdmin admin, selain itu null (FE: Anggota)", () => {
    expect(resolveEmployeeRole({ assignedRole: null, isSuperAdmin: true })).toBe("admin");
    expect(resolveEmployeeRole({ assignedRole: null, isSuperAdmin: false })).toBeNull();
    expect(resolveEmployeeRole({})).toBeNull();
  });

  test("baris rusak diabaikan; nilai opak diteruskan untuk dihumanisasi FE", () => {
    const index = indexRoleAssignments([
      { tenantUserId: "", roleKey: "admin" },
      { tenantUserId: "tu-3", roleKey: "" },
      { tenantUserId: "tu-4", roleKey: "550e8400-e29b-41d4-a716-446655440000" },
    ]);
    expect(index.size).toBe(1);
    expect(resolveEmployeeRole({ assignedRole: index.get("tu-4") })).toBe(
      "550e8400-e29b-41d4-a716-446655440000",
    );
  });

  test("U-39-1: employeeDisplayRoleFromClaims — hanya exact admin+HSE → admin", () => {
    expect(employeeDisplayRoleFromClaims({ role: "admin", scope: "HSE" })).toBe("admin");
    for (const input of [
      { role: "admin", scope: "UMUM" },
      { role: "user", scope: "HSE" },
      { role: "", scope: "HSE" },
      { role: "ADMIN", scope: "HSE" },
      { role: "admin", scope: "hse" },
      { role: "admin", scope: "HSEX" },
      { role: "superuser", scope: "HSE" },
    ]) {
      expect(employeeDisplayRoleFromClaims(input)).toBe("member");
    }
  });

  test("U-39-2: display_role menang atas semua sumber lama; NULL → rantai lama utuh", () => {
    expect(
      resolveEmployeeRole({
        displayRole: "member",
        assignedRole: "admin",
        isSuperAdmin: true,
      }),
    ).toBe("member");
    expect(
      resolveEmployeeRole({
        displayRole: "admin",
        assignedRole: "member",
        isSuperAdmin: false,
      }),
    ).toBe("admin");
    expect(
      resolveEmployeeRole({ displayRole: null, assignedRole: "admin", isSuperAdmin: false }),
    ).toBe("admin");
    expect(
      resolveEmployeeRole({ displayRole: null, assignedRole: null, isSuperAdmin: true }),
    ).toBe("admin");
    expect(
      resolveEmployeeRole({ displayRole: null, assignedRole: null, isSuperAdmin: false }),
    ).toBeNull();
  });
});
