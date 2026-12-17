/**
 * SA-HSE-0033 P4 (D33-10) — SATU sumber logika band risiko HIRA.
 *
 * Keputusan PM: basis skor = POST (risiko setelah kontrol); band diambil dari
 * matriks risiko tenant (`tenants.riskMatrix`) dengan fallback threshold bila
 * matriks kosong; cakupan = HIRA AKTIF (definisi P3 `isHazidActive`, dipakai
 * lewat predikat SQL di route). Modul ini MURNI (tanpa DB/HTTP) supaya bisa
 * diuji U tanpa koneksi: pemetaan label matrix + agregasi hitungan per band.
 *
 * NOL PII: yang lewat di sini HANYA skor (L×S) dan jumlah baris.
 */
import type { RiskMatrixConfig } from "@beaconhs/db/schema";

export const RISK_BANDS = ["high", "medium", "low"] as const;
export type RiskBandKey = (typeof RISK_BANDS)[number];

/** Urutan tampilan mengikuti UI Indonesia: Tinggi → Sedang → Rendah. */
export const RISK_BAND_LABEL: Record<RiskBandKey, string> = {
  high: "Tinggi",
  medium: "Sedang",
  low: "Rendah",
};

/** Palet mengikuti `build5x5()` seed (AGPL header tetap di file asal). */
export const RISK_BAND_COLOR: Record<RiskBandKey, string> = {
  high: "#dc2626",
  medium: "#eab308",
  low: "#22c55e",
};

export type RiskBasis = "pre" | "post";
export type RiskBandSource = "matrix" | "threshold";

export type RiskScoreRow = { score: number | null; count: number };

export type RiskSummary = {
  basis: RiskBasis;
  activeOnly: boolean;
  total: number;
  rated: number;
  unrated: number;
  bands: Array<{ key: RiskBandKey; label: string; color: string; count: number }>;
  matrixConfigured: boolean;
  source: RiskBandSource;
};

/** Matriks terpakai hanya bila punya minimal satu sel. */
export function hasRiskMatrix(matrix: RiskMatrixConfig | null | undefined): boolean {
  return Boolean(matrix?.cells && Object.keys(matrix.cells).length > 0);
}

/** Skor = likelihood × severity (1..5), NULL bila salah satu belum diisi. */
export function riskScore(
  likelihood: number | null | undefined,
  severity: number | null | undefined,
): number | null {
  if (!Number.isInteger(likelihood) || !Number.isInteger(severity)) return null;
  const l = likelihood as number;
  const s = severity as number;
  if (l < 1 || l > 5 || s < 1 || s > 5) return null;
  return l * s;
}

/** Fallback D33-10: ≤4 Rendah, ≤12 Sedang, >12 Tinggi. */
export function fallbackRiskBand(score: number): RiskBandKey {
  if (score <= 4) return "low";
  if (score <= 12) return "medium";
  return "high";
}

const LABEL_BAND: Record<string, RiskBandKey> = {
  low: "low",
  rendah: "low",
  medium: "medium",
  sedang: "medium",
  menengah: "medium",
  high: "high",
  tinggi: "high",
  extreme: "high",
  ekstrem: "high",
};

function labelToBand(label: string): RiskBandKey | null {
  return LABEL_BAND[label.trim().toLowerCase()] ?? null;
}

function worstBand(bands: readonly RiskBandKey[]): RiskBandKey {
  if (bands.includes("high")) return "high";
  if (bands.includes("medium")) return "medium";
  return "low";
}

/**
 * Satu skor → satu band. Bila matriks tenant terisi, cari sel dengan `score`
 * yang sama lalu petakan labelnya (Low→Rendah, Medium→Sedang,
 * High/Extreme→Tinggi). Beberapa sel bisa berbagi skor → ambil band terberat
 * (deterministik). Label tak dikenalskips → fallback threshold.
 */
export function riskBandForScore(score: number, matrix?: RiskMatrixConfig | null): RiskBandKey {
  const value = Number(score);
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < 1 || value > 25) {
    return fallbackRiskBand(value);
  }
  if (hasRiskMatrix(matrix)) {
    const bands = Object.values(matrix!.cells)
      .filter((cell) => Number(cell?.score) === value)
      .map((cell) => labelToBand(String(cell?.label ?? "")))
      .filter((band): band is RiskBandKey => band !== null);
    if (bands.length > 0) return worstBand(bands);
  }
  return fallbackRiskBand(value);
}

/** Agregasi MURNI: baris agregat SQL (score, count) → response kecil. */
export function buildRiskSummary(input: {
  basis: RiskBasis;
  activeOnly: boolean;
  rows: readonly RiskScoreRow[];
  matrix?: RiskMatrixConfig | null;
}): RiskSummary {
  const counts: Record<RiskBandKey, number> = { high: 0, medium: 0, low: 0 };
  let rated = 0;
  let unrated = 0;

  for (const row of input.rows) {
    const n = Math.max(0, Math.floor(Number(row?.count) || 0));
    if (n === 0) continue;
    const score = Number(row.score);
    if (!Number.isInteger(score) || score < 1 || score > 25) {
      unrated += n;
      continue;
    }
    counts[riskBandForScore(score, input.matrix)] += n;
    rated += n;
  }

  const matrixConfigured = hasRiskMatrix(input.matrix);
  return {
    basis: input.basis,
    activeOnly: input.activeOnly,
    total: rated + unrated,
    rated,
    unrated,
    bands: RISK_BANDS.map((key) => ({
      key,
      label: RISK_BAND_LABEL[key],
      color: RISK_BAND_COLOR[key],
      count: counts[key],
    })),
    matrixConfigured,
    source: matrixConfigured ? "matrix" : "threshold",
  };
}
