/**
 * SA-HSE-0033 P1 (D33-1=A, D33-2=A) — SATU helper state HIRA, dipakai orang
 * lain: filter list admin, list/detail G1, dan aksi review.
 *
 * Draft BUKAN nilai enum baru: `review_status` tetap pending|approved|rejected.
 * Draft = `pending && in_progress && !signing_frozen_at && !locked`
 * (kolom sudah ada; lihat `hazid-assessments.ts:93`). Baris frozen/terkunci
 * dengan `in_progress=true` tetap terbaca Pending (matrix B-U1 SA-0033).
 * `in_progress` dikecualikan dari perbandingan konten trigger tanda tangan
 * (`0084_hazard_signing_usability.sql`) → transisi state TIDAK pernah
 * menaikkan `signing_revision` / menginvalidasi tanda tangan.
 */
import { and, eq, isNotNull, isNull, or, type SQL } from "drizzle-orm";

export const HAZID_DISPLAY_STATES = ["draft", "pending", "approved", "rejected"] as const;
export type HazidDisplayState = (typeof HAZID_DISPLAY_STATES)[number];

/** `active` dipakai filter (spec C); bukan label tampilan. */
export const HAZID_STATE_FILTERS = [...HAZID_DISPLAY_STATES, "active"] as const;
export type HazidStateFilter = (typeof HAZID_STATE_FILTERS)[number];

export type HazidStateRow = {
  reviewStatus?: unknown;
  inProgress?: unknown;
  signingFrozenAt?: unknown;
  locked?: unknown;
  deletedAt?: unknown;
};

/** Satu-satunya penentu state tampilan HIRA (U = murni, tanpa DB). */
export function hazidDisplayState(row: HazidStateRow | null | undefined): HazidDisplayState {
  const review = String(row?.reviewStatus ?? "pending");
  if (review === "approved" || review === "rejected") return review;
  if (
    row?.inProgress === true &&
    row.signingFrozenAt == null &&
    row.locked !== true
  ) {
    return "draft";
  }
  return "pending";
}

export function isHazidDraft(row: HazidStateRow | null | undefined): boolean {
  return hazidDisplayState(row) === "draft";
}

/**
 * SA-0033 P3 (D33-8=A, keputusan PM): SATU-SATUNYA definisi "HIRA aktif" =
 * `review_status='pending'` DAN tidak locked DAN tidak frozen (`signing_frozen_at`
 * NULL) DAN tidak dihapus (`deleted_at` NULL). Draft ikut; Approved/Rejected/
 * Locked/Frozen/soft-deleted = tidak aktif.
 *
 * Catatan: `deleted_at` sudah difilter di query G1/admin, tetapi tetap masuk
 * predikat agar helper murni dan predikat SQL identik (satu sumber kebenaran).
 */
export function isHazidActive(row: HazidStateRow | null | undefined): boolean {
  return (
    String(row?.reviewStatus ?? "pending") === "pending" &&
    row?.locked !== true &&
    row?.signingFrozenAt == null &&
    row?.deletedAt == null
  );
}

/** Draft boleh diubah isi / disubmit; state lain tidak (P2 memakai ini). */
export function canEditHazidDraft(row: HazidStateRow | null | undefined): boolean {
  return isHazidDraft(row);
}

export function canSubmitHazidDraft(row: HazidStateRow | null | undefined): boolean {
  return isHazidDraft(row);
}

/**
 * Proyeksi aman: state turunan DAN penanda `active` ditambahkan, field asli
 * tidak diubah. Dipakai list & detail G1/admin (SA-0033 P3).
 */
export function withHazidState<T extends HazidStateRow>(
  row: T,
): T & { state: HazidDisplayState; active: boolean } {
  return { ...row, state: hazidDisplayState(row), active: isHazidActive(row) };
}

export function isHazidStateFilter(value: string): value is HazidStateFilter {
  return (HAZID_STATE_FILTERS as readonly string[]).includes(value);
}

/** Predikat murni pendamping `hazidStatusFilter` (dipakai test U). */
export function hazidMatchesState(
  row: HazidStateRow | null | undefined,
  status: HazidStateFilter,
): boolean {
  if (status === "active") return isHazidActive(row);
  return hazidDisplayState(row) === status;
}

/** Kolom tabel yang dipakai predikat SQL (dari `entity.table` / `assessmentTable`). */
export type HazidStateColumns = {
  reviewStatus: any;
  inProgress: any;
  signingFrozenAt: any;
  locked: any;
  deletedAt: any;
};

/**
 * Predikat SQL untuk filter `status=` admin/G1. `pending` = pending non-draft
 * (frozen/terkunci TETAP pending); `active` = pending + unlocked + unfrozen +
 * non-deleted (sama persis dengan `isHazidActive`). Status tak dikenal →
 * undefined (caller menolak 400 / mengabaikan backward compat).
 */
export function hazidStatusFilter(status: string, cols: HazidStateColumns): SQL | undefined {
  if (!isHazidStateFilter(status)) return undefined;
  const draft = and(
    eq(cols.reviewStatus, "pending"),
    eq(cols.inProgress, true),
    isNull(cols.signingFrozenAt),
    eq(cols.locked, false),
  );
  switch (status) {
    case "draft":
      return draft;
    case "pending":
      return and(
        eq(cols.reviewStatus, "pending"),
        or(eq(cols.inProgress, false), isNotNull(cols.signingFrozenAt), eq(cols.locked, true)),
      );
    case "approved":
      return eq(cols.reviewStatus, "approved");
    case "rejected":
      return eq(cols.reviewStatus, "rejected");
    // Sama persis dengan `isHazidActive` (D33-8=A + frozen/deleted).
    case "active":
      return and(
        eq(cols.reviewStatus, "pending"),
        eq(cols.locked, false),
        isNull(cols.signingFrozenAt),
        isNull(cols.deletedAt),
      );
  }
}
