/**
 * SA-HSE-0026 Step 3 — unit test aturan murni CAPA (U1–U17, tanpa DB).
 * D1 YA: 8 edge total (7 edge SA + pending_verification → in_progress);
 * 12 pasangan ilegal (25 − 5 no-op − 8 edge).
 * Jalankan: `bun test apps/be-hono/src/lib/capa-workflow.test.ts`
 */
import { describe, expect, test } from "bun:test";
import {
  CAPA_MANAGED_FIELDS,
  CAPA_TRANSITIONS,
  allowedCapaTransitions,
  capaCreateIssues,
  capaReference,
  checkCapaClose,
  isCapaStatus,
  type CapaStatus,
} from "./capa-workflow";
import { CA_STATUSES } from "../schemas/batch2";

const EDGES: ReadonlyArray<readonly [CapaStatus, CapaStatus]> = [
  ["open", "in_progress"],
  ["in_progress", "pending_verification"],
  ["pending_verification", "closed"],
  ["pending_verification", "in_progress"], // D1
  ["closed", "open"],
  ["open", "cancelled"],
  ["in_progress", "cancelled"],
  ["pending_verification", "cancelled"],
];

const BASE_CLOSE = {
  hasVerifyPermission: true,
  verificationRequired: false,
  actorIsSession: true,
  actorTenantUserId: "actor-1",
  ownerTenantUserId: "owner-1",
} as const;

describe("capa-workflow (SA-0026 Step 3)", () => {
  test("U1: 8 edge resmi (7 + D1) ada di allowed", () => {
    for (const [from, to] of EDGES) {
      expect(allowedCapaTransitions(from).includes(to)).toBe(true);
    }
  });

  test("U2: tidak ada status yang mengizinkan dirinya sendiri (no-op bukan edge)", () => {
    for (const from of CA_STATUSES) {
      expect(allowedCapaTransitions(from).includes(from)).toBe(false);
    }
  });

  test("U3: 12 pasangan ilegal tidak diizinkan (25 − 5 − 8)", () => {
    const legal = new Set(EDGES.map(([f, t]) => `${f}->${t}`));
    let illegal = 0;
    for (const from of CA_STATUSES) {
      for (const to of CA_STATUSES) {
        if (to === from || legal.has(`${from}->${to}`)) continue;
        illegal += 1;
        expect(allowedCapaTransitions(from).includes(to)).toBe(false);
      }
    }
    expect(illegal).toBe(25 - 5 - EDGES.length);
    expect(illegal).toBe(12);
  });

  test("U4: status tak dikenal → allowed []", () => {
    expect(allowedCapaTransitions("bogus")).toEqual([]);
    expect(allowedCapaTransitions("")).toEqual([]);
  });

  test("U5: isCapaStatus", () => {
    expect(isCapaStatus("closed")).toBe(true);
    expect(isCapaStatus("open")).toBe(true);
    expect(isCapaStatus("foo")).toBe(false);
    expect(isCapaStatus("")).toBe(false);
  });

  test("U6: tepat 8 edge total", () => {
    const total = Object.values(CAPA_TRANSITIONS).reduce((n, targets) => n + targets.length, 0);
    expect(total).toBe(8);
    expect(EDGES.length).toBe(8);
  });

  test("U7: capaReference", () => {
    expect(capaReference(new Date("2026-03-01"), "abcdef12-3456")).toBe("CA-2026-ABCDEF12");
  });

  test("U8: tanpa ca.verify → verify_forbidden", () => {
    expect(
      checkCapaClose({ ...BASE_CLOSE, hasVerifyPermission: false }),
    ).toEqual({ ok: false, reason: "verify_forbidden" });
  });

  test("U9: verificationRequired + bukan sesi → verifier_required", () => {
    expect(
      checkCapaClose({
        ...BASE_CLOSE,
        verificationRequired: true,
        actorIsSession: false,
        actorTenantUserId: null,
      }),
    ).toEqual({ ok: false, reason: "verifier_required" });
    expect(
      checkCapaClose({ ...BASE_CLOSE, verificationRequired: true, actorTenantUserId: null }),
    ).toEqual({ ok: false, reason: "verifier_required" });
  });

  test("U10: verificationRequired + actor = owner → verifier_is_owner", () => {
    expect(
      checkCapaClose({
        ...BASE_CLOSE,
        verificationRequired: true,
        actorTenantUserId: "owner-1",
        ownerTenantUserId: "owner-1",
      }),
    ).toEqual({ ok: false, reason: "verifier_is_owner" });
  });

  test("U11: verificationRequired + actor ≠ owner → ok", () => {
    expect(
      checkCapaClose({ ...BASE_CLOSE, verificationRequired: true }),
    ).toEqual({ ok: true });
  });

  test("U12: verificationRequired=false + actor = owner → ok (D2)", () => {
    expect(
      checkCapaClose({ ...BASE_CLOSE, actorTenantUserId: "owner-1", ownerTenantUserId: "owner-1" }),
    ).toEqual({ ok: true });
  });

  test("U13: verificationRequired + owner null → ok", () => {
    expect(
      checkCapaClose({ ...BASE_CLOSE, verificationRequired: true, ownerTenantUserId: null }),
    ).toEqual({ ok: true });
  });

  test("U14: capaCreateIssues status≠open → [status] (title ada)", () => {
    expect(capaCreateIssues({ title: "x", status: "closed" })).toEqual(["status"]);
  });

  test("U15: capaCreateIssues field managed → [field] (title ada)", () => {
    expect(capaCreateIssues({ title: "x", verifiedAt: "2026-01-01T00:00:00.000Z" })).toEqual([
      "verifiedAt",
    ]);
  });

  test("U16: capaCreateIssues title saja → []", () => {
    expect(capaCreateIssues({ title: "x" })).toEqual([]);
  });

  test("U17: capaCreateIssues kosong → [title]", () => {
    expect(capaCreateIssues({})).toEqual(["title"]);
  });

  test("konstanta: CAPA_MANAGED_FIELDS resmi SA-0026", () => {
    expect([...CAPA_MANAGED_FIELDS]).toEqual([
      "verifiedByTenantUserId",
      "verifiedAt",
      "closedAt",
    ]);
  });
});
