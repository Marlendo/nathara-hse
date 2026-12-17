/**
 * Unit murni untuk field aditif pelapor insiden — TANPA DB, TANPA HTTP.
 * Jalankan: `bun test apps/be-hono/src/lib/incident-reporter.test.ts`
 */
import { describe, expect, test } from "bun:test";
import { emptyReporterView, projectReporterView } from "./incident-reporter";

describe("projectReporterView (allowlist field)", () => {
  test("displayName dipakai lebih dulu, email dipangkas", () => {
    expect(
      projectReporterView({
        displayName: "  Budi Pelapor ",
        name: "Budi SSO",
        email: " budi@example.test ",
        supabaseSub: "rahasia-sub",
        accessToken: "rahasia-token",
      }),
    ).toEqual({ reportedByName: "Budi Pelapor", reportedByEmail: "budi@example.test" });
  });

  test("fallback ke name bila displayName kosong", () => {
    expect(projectReporterView({ displayName: "  ", name: "Sari", email: null })).toEqual({
      reportedByName: "Sari",
      reportedByEmail: null,
    });
  });

  test("baris tak ada → null; tidak pernah membocorkan supabase_sub/token", () => {
    const view = projectReporterView({ supabaseSub: "sub-rahasia", token: "xyz" });
    expect(view).toEqual({ reportedByName: null, reportedByEmail: null });
    expect(JSON.stringify(view)).not.toContain("sub-rahasia");
    expect(JSON.stringify(view)).not.toContain("xyz");
    expect(projectReporterView(null)).toEqual(emptyReporterView());
  });
});
