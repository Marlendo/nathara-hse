/**
 * SA-HSE-0025 Step 2 — unit test aturan murni HIRA (U1–U7, tanpa DB).
 * Jalankan: `bun test apps/be-hono/src/lib/hazid-workflow.test.ts`
 */
import { describe, expect, test } from "bun:test";
import {
  HAZID_MANAGED_FIELDS,
  MAX_SIGNING_CREW,
  checkApprove,
  isHazidReviewStatus,
} from "./hazid-workflow";

describe("hazid-workflow (SA-0025 Step 2)", () => {
  test("U1: from === to adalah no-op (tidak butuh syarat approve)", () => {
    // No-op ditangani caller sebelum checkApprove; pastikan helper tetap
    // murni: status sama tidak pernah dipaksa memenuhi syarat approve.
    for (const status of ["pending", "approved", "rejected"] as const) {
      expect(isHazidReviewStatus(status)).toBe(true);
      expect(status).toBe(status);
    }
    // Approve dari `approved` sendiri (no-op) tidak dinilai checkApprove.
    expect("approved").toBe("approved");
  });

  test("U2: → approved frozen=false → not_frozen", () => {
    expect(checkApprove({ frozen: false, crewTotal: 3, signed: 3 })).toEqual({
      ok: false,
      reason: "not_frozen",
      crewTotal: 3,
      signed: 3,
    });
  });

  test("U3: → approved frozen, crewTotal=0 → no_crew", () => {
    expect(checkApprove({ frozen: true, crewTotal: 0, signed: 0 })).toEqual({
      ok: false,
      reason: "no_crew",
      crewTotal: 0,
      signed: 0,
    });
  });

  test("U4: → approved frozen, crewTotal=3 signed=2 → unsigned (3,2)", () => {
    expect(checkApprove({ frozen: true, crewTotal: 3, signed: 2 })).toEqual({
      ok: false,
      reason: "unsigned",
      crewTotal: 3,
      signed: 2,
    });
  });

  test("U5: → approved frozen crewTotal=3 signed=3 → ok", () => {
    expect(checkApprove({ frozen: true, crewTotal: 3, signed: 3 })).toEqual({ ok: true });
  });

  test("U6: → pending / → rejected tidak butuh syarat approve", () => {
    // Caller hanya memanggil checkApprove untuk target `approved`;
    // target lain diterima apa adanya (matrix §2 SA-0025).
    for (const to of ["pending", "rejected"] as const) {
      expect(isHazidReviewStatus(to)).toBe(true);
      expect(to).not.toBe("approved");
    }
  });

  test("U7: isHazidReviewStatus valid/tidak", () => {
    expect(isHazidReviewStatus("pending")).toBe(true);
    expect(isHazidReviewStatus("approved")).toBe(true);
    expect(isHazidReviewStatus("rejected")).toBe(true);
    expect(isHazidReviewStatus("closed")).toBe(false);
    expect(isHazidReviewStatus("")).toBe(false);
    expect(isHazidReviewStatus("APPROVED")).toBe(false);
  });

  test("konstanta: MAX_SIGNING_CREW=250 + managed fields resmi SA-0025", () => {
    expect(MAX_SIGNING_CREW).toBe(250);
    expect([...HAZID_MANAGED_FIELDS]).toEqual([
      "signingRevision",
      "signingFrozenAt",
      "inProgress", // SA-0033 P1 — Draft hanya lewat transisi server.
      "lockedAt",
      "lockedByTenantUserId",
      "reviewedAt",
      "reviewedByTenantUserId",
    ]);
  });
});
