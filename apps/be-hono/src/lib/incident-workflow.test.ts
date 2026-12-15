/**
 * SA-HSE-0024 Step 1 — unit test matrix transisi insiden (U1–U6, tanpa DB).
 * Jalankan: `bun test apps/be-hono/src/lib/incident-workflow.test.ts`
 */
import { describe, expect, test } from "bun:test";
import {
  INCIDENT_TRANSITIONS,
  allowedIncidentTransitions,
  isIncidentStatus,
  type IncidentStatus,
} from "./incident-workflow";
import { INCIDENT_STATUSES } from "../schemas/batch2";

const EDGES: ReadonlyArray<readonly [IncidentStatus, IncidentStatus]> = [
  ["reported", "under_investigation"],
  ["under_investigation", "pending_review"],
  ["pending_review", "closed"],
  ["closed", "reopened"],
  ["reopened", "under_investigation"],
];

describe("incident-workflow (SA-0024 Step 1)", () => {
  test("U1: 5 edge sah ada di allowed", () => {
    for (const [from, to] of EDGES) {
      expect(allowedIncidentTransitions(from).includes(to)).toBe(true);
    }
  });

  test("U2: tidak ada status yang mengizinkan dirinya sendiri (no-op bukan edge)", () => {
    for (const from of INCIDENT_STATUSES) {
      expect(allowedIncidentTransitions(from).includes(from)).toBe(false);
    }
  });

  test("U3: 15 pasangan ilegal tidak diizinkan", () => {
    const legal = new Set(EDGES.map(([f, t]) => `${f}->${t}`));
    let illegal = 0;
    for (const from of INCIDENT_STATUSES) {
      for (const to of INCIDENT_STATUSES) {
        if (to === from || legal.has(`${from}->${to}`)) continue;
        illegal += 1;
        expect(allowedIncidentTransitions(from).includes(to)).toBe(false);
      }
    }
    expect(illegal).toBe(20 - EDGES.length);
  });

  test("U4: status tak dikenal → allowed []", () => {
    expect(allowedIncidentTransitions("bogus")).toEqual([]);
    expect(allowedIncidentTransitions("")).toEqual([]);
  });

  test("U5: isIncidentStatus", () => {
    expect(isIncidentStatus("closed")).toBe(true);
    expect(isIncidentStatus("reported")).toBe(true);
    expect(isIncidentStatus("foo")).toBe(false);
    expect(isIncidentStatus("")).toBe(false);
  });

  test("U6: tepat 5 edge total", () => {
    const total = Object.values(INCIDENT_TRANSITIONS).reduce((n, targets) => n + targets.length, 0);
    expect(total).toBe(5);
    expect(EDGES.length).toBe(5);
  });
});
