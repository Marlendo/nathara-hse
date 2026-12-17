/**
 * SA-HSE-0033 P1 — U/P/N untuk state Draft (D33-1=A, D33-2=A).
 * Jalankan: `bun test apps/be-hono/src/lib/hazid-state.test.ts`
 * Catatan: murni/tanpa DB. Backfill & trigger dibuktikan secara statis dari
 * file migrasi (test hanya membaca, TIDAK menjalankan migrasi).
 */
import { readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import {
  HAZID_DISPLAY_STATES,
  HAZID_STATE_FILTERS,
  canEditHazidDraft,
  canSubmitHazidDraft,
  hazidDisplayState,
  hazidMatchesState,
  hazidStatusFilter,
  isHazidActive,
  isHazidDraft,
  isHazidStateFilter,
  withHazidState,
} from "./hazid-state";
import { HAZID_MANAGED_FIELDS } from "./hazid-workflow";

const COLS: Record<string, any> = {
  reviewStatus: { name: "review_status" },
  inProgress: { name: "in_progress" },
  signingFrozenAt: { name: "signing_frozen_at" },
  locked: { name: "locked" },
  deletedAt: { name: "deleted_at" },
};

function parts(status: string) {
  const cond = hazidStatusFilter(status, COLS as any);
  if (!cond) return null;
  const out = cond.toQuery({
    escapeName: (n: any) => (typeof n === "string" ? n : String(n?.name ?? n)),
    escapeParam: (_p: unknown, i: number) => `$${i}`,
    escapeString: (s: string) => `'${s}'`,
    casing: "snakeCase",
  } as any);
  return {
    sql: out.sql,
    params: out.params.map((p: any) =>
      p && typeof p === "object" && "name" in p ? (p as any).name : p,
    ),
  };
}

const MIGRATIONS = new URL("../../../../packages/db/drizzle/", import.meta.url);

describe("SA-0033 P1 — state HIRA (unit)", () => {
  test("B-U1: matrix state (pending,true,null)=draft; frozen/terkunci & final = pending/approved/rejected", () => {
    expect(hazidDisplayState({ reviewStatus: "pending", inProgress: true, signingFrozenAt: null, locked: false })).toBe("draft");
    expect(hazidDisplayState({ reviewStatus: "pending", inProgress: false, signingFrozenAt: null, locked: false })).toBe("pending");
    expect(hazidDisplayState({ reviewStatus: "pending", inProgress: true, signingFrozenAt: new Date(), locked: false })).toBe("pending");
    expect(hazidDisplayState({ reviewStatus: "pending", inProgress: true, signingFrozenAt: null, locked: true })).toBe("pending");
    expect(hazidDisplayState({ reviewStatus: "approved", inProgress: true, signingFrozenAt: null, locked: false })).toBe("approved");
    expect(hazidDisplayState({ reviewStatus: "rejected", inProgress: true, signingFrozenAt: null, locked: false })).toBe("rejected");
    expect([...HAZID_DISPLAY_STATES]).toEqual(["draft", "pending", "approved", "rejected"]);
  });

  test("B-U2: inProgress server-managed (PATCH klien ditolak sebelum state apa pun)", () => {
    expect(HAZID_MANAGED_FIELDS).toContain("inProgress");
  });

  test("B-U3: filter state SQL — draft/pending/active tepat, status asing → undefined", () => {
    expect([...HAZID_STATE_FILTERS]).toEqual(["draft", "pending", "approved", "rejected", "active"]);
    const draft = parts("draft")!;
    expect(draft.params).toEqual([
      "review_status", "pending",
      "in_progress", true,
      "signing_frozen_at",
      "locked", false,
    ]);
    expect(draft.sql).toContain("is null");
    expect(draft.sql).not.toContain("is not null");

    const pending = parts("pending")!;
    expect(pending.sql).toContain("is not null");
    expect(pending.params).toContain("pending");
    expect(pending.params).toContain(false);
    expect(pending.params).toContain(true);

    expect(parts("approved")!.params).toEqual(["review_status", "approved"]);
    expect(parts("rejected")!.params).toEqual(["review_status", "rejected"]);
    // SA-0033 P3: active = pending + locked=false + frozen IS NULL +
    // deleted IS NULL. `parts()` memetakan objek kolom isNull ke namanya,
    // sehingga dua nama kolom tambahan ikut di params.
    const active = parts("active")!;
    expect(active.params).toEqual([
      "review_status", "pending", "locked", false,
      "signing_frozen_at", "deleted_at",
    ]);
    // Nama kolom terbawa di `params` (bukan di SQL) karena COLS adalah objek
    // palsu; dua `is null` (frozen + deleted) tetap terbukti dari SQL.
    expect((active.sql.match(/is null/g) ?? []).length).toBe(2);
    expect(isHazidStateFilter("draft")).toBe(true);
    expect(isHazidStateFilter("foo")).toBe(false);
    expect(parts("foo")).toBeNull();
  });

  test("P1/N: predikat murni = predikat SQL (draft tidak active-ganda, pending tidak memuat draft)", () => {
    const draft = { reviewStatus: "pending", inProgress: true, signingFrozenAt: null, locked: false };
    const pending = { reviewStatus: "pending", inProgress: false, signingFrozenAt: null, locked: false };
    expect(isHazidDraft(draft)).toBe(true);
    expect(canEditHazidDraft(draft)).toBe(true);
    expect(canSubmitHazidDraft(draft)).toBe(true);
    expect(hazidMatchesState(draft, "draft")).toBe(true);
    expect(hazidMatchesState(draft, "pending")).toBe(false);
    expect(isHazidActive(draft)).toBe(true);
    expect(isHazidDraft(pending)).toBe(false);
    expect(hazidMatchesState(pending, "pending")).toBe(true);
    expect(hazidMatchesState({ reviewStatus: "approved" }, "approved")).toBe(true);
    expect(hazidMatchesState({ reviewStatus: "rejected" }, "rejected")).toBe(true);
    expect(withHazidState(draft).state).toBe("draft");
    expect(Object.keys(draft)).not.toContain("state"); // tidak mutate input
  });

  test("SA-0033 P3/C-U1: active HANYA pending + unlocked + unfrozen + non-deleted", () => {
    const base = {
      reviewStatus: "pending", inProgress: true, signingFrozenAt: null,
      locked: false, deletedAt: null,
    };
    expect(isHazidActive(base)).toBe(true); // draft ikut (D33-8=A)
    expect(isHazidActive({ ...base, inProgress: false })).toBe(true); // pending non-draft
    expect(isHazidActive({ ...base, reviewStatus: "approved" })).toBe(false);
    expect(isHazidActive({ ...base, reviewStatus: "rejected" })).toBe(false);
    expect(isHazidActive({ ...base, locked: true })).toBe(false);
    expect(isHazidActive({ ...base, signingFrozenAt: new Date() })).toBe(false);
    expect(isHazidActive({ ...base, deletedAt: new Date() })).toBe(false);

    // Predikat murni dipakai filter `active` → konsisten dengan SQL.
    expect(hazidMatchesState(base, "active")).toBe(true);
    expect(hazidMatchesState({ ...base, locked: true }, "active")).toBe(false);
    expect(hazidMatchesState({ ...base, signingFrozenAt: new Date() }, "active")).toBe(false);
    expect(hazidMatchesState({ ...base, deletedAt: new Date() }, "active")).toBe(false);
    expect(hazidMatchesState({ ...base, reviewStatus: "approved" }, "active")).toBe(false);

    // Proyeksi list G1/admin menyertakan `active`, tanpa mutasi input.
    const projected = withHazidState(base);
    expect(projected.active).toBe(true);
    expect(projected.state).toBe("draft");
    expect(Object.keys(base)).not.toContain("active");
    expect(withHazidState({ ...base, locked: true }).active).toBe(false);
  });

  test("B-N3: toggle in_progress tidak menyentuh signing_revision (bukti SQL migrasi)", () => {
    const trigger = readFileSync(new URL("0084_hazard_signing_usability.sql", MIGRATIONS), "utf8");
    // Trigger membandingkan konten dengan mengecualikan in_progress pada
    // hazid_assessments (array kedua; array pertama form_responses).
    const exclusionBlocks = trigger.match(
      /to_jsonb\(OLD\) - ARRAY\[([^\]]*)\]/g,
    ) ?? [];
    expect(exclusionBlocks.length > 2).toBe(true);
    expect(exclusionBlocks[1]!).toContain("'in_progress'");

    const migration = readFileSync(new URL("0108_hazid_draft_state.sql", MIGRATIONS), "utf8");
    expect(migration).toContain("in_progress = true");
    expect(migration).toContain("CREATE OR REPLACE FUNCTION advance_hazid_signing_revision");
    expect(migration).not.toContain("signing_revision = current_revision + 1, in_progress");
    // Backfill hanya baris final/frozen; idempoten dan targeted.
    expect(migration).toContain("in_progress = true\n  AND (signing_frozen_at IS NOT NULL OR review_status <> 'pending')");
  });
});
