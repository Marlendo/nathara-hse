/**
 * SA-HSE-0034 Step 4 — unit murni aturan alur inspeksi (tanpa DB).
 * Jalankan: `bun test apps/be-hono/src/lib/inspection-workflow.test.ts`
 */
import { describe, expect, test } from "bun:test";
import { INSPECTION_STATUSES } from "../schemas/batch2";
import {
  INSPECTION_TRANSITIONS,
  allowedInspectionTransitions,
  checkInspectionClose,
  inspectionCreateIssues,
  inspectionReference,
  isInspectionStatus,
} from "./inspection-workflow";

const STATUSES = [...INSPECTION_STATUSES];
const ALLOWED = [
  ["draft", "in_progress"],
  ["in_progress", "submitted"],
  ["submitted", "closed"],
  ["closed", "in_progress"],
] as const;

describe("SA-0034 alur inspeksi — unit (U1–U13)", () => {
  test("U1: 4 edge resmi diizinkan", () => {
    for (const [from, to] of ALLOWED) {
      expect(allowedInspectionTransitions(from).includes(to)).toBe(true);
    }
    // D2 TIDAK: submitted -> in_progress
    expect(allowedInspectionTransitions("submitted").includes("in_progress")).toBe(false);
  });

  test("U2: 4 pasangan from === to tidak pernah ada di allowed", () => {
    for (const status of STATUSES) {
      expect(allowedInspectionTransitions(status).includes(status)).toBe(false);
    }
  });

  test("U3: 8 pasangan ilegal → false (16 − 4 − 4)", () => {
    let illegal = 0;
    for (const from of STATUSES) {
      for (const to of STATUSES) {
        const isAllowed = ALLOWED.some(([a, b]) => a === from && b === to);
        if (isAllowed || from === to) continue;
        illegal += 1;
        expect(allowedInspectionTransitions(from).includes(to)).toBe(false);
      }
    }
    expect(illegal).toBe(8);
  });

  test("U4: status tak dikenal → allowed kosong", () => {
    expect(allowedInspectionTransitions("bogus")).toEqual([]);
    expect(allowedInspectionTransitions("")).toEqual([]);
  });

  test("U5: isInspectionStatus", () => {
    expect(isInspectionStatus("closed")).toBe(true);
    expect(isInspectionStatus("foo")).toBe(false);
  });

  test("U6: total edge tepat 4", () => {
    expect(Object.values(INSPECTION_TRANSITIONS).reduce((n, list) => n + list.length, 0)).toBe(4);
  });

  test("U7: reference INS-<tahun>-<8hex>", () => {
    expect(inspectionReference(new Date("2026-03-01"), "abcdef12-3456")).toBe("INS-2026-ABCDEF12");
  });

  test("U8/U9: syarat close", () => {
    expect(checkInspectionClose({ locked: false })).toEqual({ ok: false, reason: "not_locked" });
    expect(checkInspectionClose({ locked: true })).toEqual({ ok: true });
  });

  test("U10: create tanpa typeId/occurredAt", () => {
    expect(inspectionCreateIssues({})).toEqual(["typeId", "occurredAt"]);
  });

  test("U11: create status bukan draft", () => {
    expect(inspectionCreateIssues({ typeId: "11111111-1111-4111-8111-111111111111", occurredAt: "2026-01-01", status: "closed" })).toEqual(["status"]);
  });

  test("U12: create field server-managed", () => {
    expect(inspectionCreateIssues({ typeId: "11111111-1111-4111-8111-111111111111", occurredAt: "2026-01-01", closedAt: "2026-01-02" })).toEqual(["closedAt"]);
  });

  test("U13: create valid", () => {
    expect(inspectionCreateIssues({ typeId: "11111111-1111-4111-8111-111111111111", occurredAt: "2026-01-01" })).toEqual([]);
  });
});
