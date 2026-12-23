/**
 * SA-HSE-0033 P8 (E4) — editor matriks risiko 5×5 per tenant.
 *
 * Rute /hazard-assessments/risk-matrix mengganti stub ModulePage. Satu grid
 * keparahan (severity, kolom) × kemungkinan (likelihood, baris); tiap sel
 * menampilkan skor (s+1)*(l+1) dan band yang bisa disiklus
 * Rendah → Sedang → Tinggi → Rendah. Semua data lewat same-origin
 * `/v1/hazid-libraries/risk-matrix`; KEPUTUSAN otorisasi 100% di BE.
 *
 * Band disimpan sebagai label Indonesia yang dikenal `riskBandForScore` P4
 * (`Rendah|Sedang|Tinggi`). Label seed lama (Low/Medium/High/Extreme)
 * dinormalisasi saat baca supaya siklus & deteksi perubahan deterministik;
 * sumbu tenant dipertahankan apa adanya. NOL dependency baru, NOL next/*,
 * NOL secret di bundle.
 */
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { apiFetch } from "../lib/api";
import { HseSubNavTabs as SubNav } from "./hse-module-tabs";
import {
  actionLabel, Notice, PageHeader, ToastCard, type HseToastItem } from "./ui/shared";

type Band = "low" | "medium" | "high";
type Cell = { score: number; label: string; color: string };
type Matrix = {
  axes: { severity: { values: string[] }; likelihood: { values: string[] } };
  cells: Record<string, Cell>;
};
type Props = {
  title: string;
  description: string;
  back: string;
  nav: { label: string; href: string }[];
};

const BANDS: readonly Band[] = ["low", "medium", "high"];
const BAND_LABEL: Record<Band, string> = { low: "Rendah", medium: "Sedang", high: "Tinggi" };
const BAND_COLOR: Record<Band, string> = { low: "#22c55e", medium: "#eab308", high: "#dc2626" };
const LABEL_TO_BAND: Record<string, Band> = {
  rendah: "low",
  low: "low",
  sedang: "medium",
  medium: "medium",
  menengah: "medium",
  tinggi: "high",
  high: "high",
  extreme: "high",
  ekstrem: "high",
};
const DEFAULT_AXES: Matrix["axes"] = {
  severity: { values: ["Ringan", "Minor", "Moderat", "Mayor", "Katastropik"] },
  likelihood: { values: ["Jarang", "Kemungkinan kecil", "Mungkin", "Sering", "Hampir pasti"] },
};
/** Label sumbu seed ( Inggris ) ditampilkan dalam bahasa Indonesia; data asli tetap disimpan. */
const AXIS_ID: Record<string, string> = {
  trivial: "Sangat ringan",
  minor: "Minor",
  moderate: "Moderat",
  major: "Mayor",
  catastrophic: "Katastropik",
  rare: "Jarang",
  unlikely: "Kemungkinan kecil",
  possible: "Mungkin",
  likely: "Sering",
  "almost certain": "Hampir pasti",
};

const keyOf = (s: number, l: number) => `${s}:${l}`;

function axisText(value: string): string {
  return AXIS_ID[value.trim().toLowerCase()] ?? value;
}

function bandOf(label: string): Band {
  return LABEL_TO_BAND[label.trim().toLowerCase()] ?? "low";
}

function bandForScore(score: number): Band {
  if (score <= 4) return "low";
  if (score <= 12) return "medium";
  return "high";
}

function freshAxes(axes: Matrix["axes"] | undefined): Matrix["axes"] {
  const severity = axes?.severity?.values;
  const likelihood = axes?.likelihood?.values;
  return {
    severity: {
      values:
        Array.isArray(severity) && severity.length === 5
          ? severity.map((value) => String(value))
          : [...DEFAULT_AXES.severity.values],
    },
    likelihood: {
      values:
        Array.isArray(likelihood) && likelihood.length === 5
          ? likelihood.map((value) => String(value))
          : [...DEFAULT_AXES.likelihood.values],
    },
  };
}

/** 25 sel lengkap + label/warna kanonik (dari data tenant atau default threshold). */
function normalize(source: Matrix | null | undefined): Matrix {
  const axes = freshAxes(source?.axes);
  const cells: Record<string, Cell> = {};
  for (let s = 0; s < 5; s += 1) {
    for (let l = 0; l < 5; l += 1) {
      const score = (s + 1) * (l + 1);
      const existing = source?.cells?.[keyOf(s, l)];
      const band = existing ? bandOf(String(existing.label ?? "")) : bandForScore(score);
      cells[keyOf(s, l)] = {
        score,
        label: BAND_LABEL[band],
        color: BAND_COLOR[band],
      };
    }
  }
  return { axes, cells };
}

function errorMessage(data: unknown, fallback: string): string {
  const error = (data as { error?: { message?: unknown } } | null)?.error;
  return typeof error?.message === "string" && error.message.trim()
    ? error.message
    : fallback;
}

export function RiskMatrixEditorPage({ title, description, back, nav }: Props) {
  const [draft, setDraft] = useState<Matrix>(() => normalize(null));
  const [baseline, setBaseline] = useState<string | null>(null);
  const [configured, setConfigured] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [toasts, setToasts] = useState<HseToastItem[]>([]);
  const toastId = useRef(0);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const dirty = baseline === null || JSON.stringify(draft) !== baseline;

  function pushToast(kind: HseToastItem["kind"], text: string) {
    toastId.current += 1;
    setToasts((current) => [...current.slice(-2), { id: `matrix-${toastId.current}`, kind, text }]);
  }

  function dismissToast(item: HseToastItem) {
    setToasts((current) =>
      current.filter((candidate) => (candidate.id ?? candidate.text) !== (item.id ?? item.text)),
    );
  }

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    void apiFetch<{
      data?: Matrix | null;
      configured?: boolean;
      error?: { code?: string; message?: string };
    }>("/hazid-libraries/risk-matrix").then((result) => {
      if (!active) return;
      if (!result.ok) {
        setError(errorMessage(result.data, "Gagal memuat matriks risiko."));
        setDraft(normalize(null));
        setBaseline(JSON.stringify(normalize(null)));
      } else {
        // `data.data` = matriks tenant (null bila tenant belum punya konfigurasi).
        const loaded = result.data?.data ?? null;
        const next = normalize(loaded);
        setDraft(next);
        setBaseline(loaded ? JSON.stringify(next) : null);
        setConfigured(Boolean(loaded));
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [reloadNonce]);

  useEffect(() => {
    if (!confirmOpen) return;
    confirmRef.current?.focus();
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setConfirmOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [confirmOpen]);

  const severity = draft.axes.severity.values;
  const likelihood = draft.axes.likelihood.values;

  const cycle = useCallback((s: number, l: number) => {
    setDraft((current) => {
      const key = keyOf(s, l);
      const previous = current.cells[key] ?? {
        score: (s + 1) * (l + 1),
        label: BAND_LABEL.low,
        color: BAND_COLOR.low,
      };
      const next = BANDS[(BANDS.indexOf(bandOf(previous.label)) + 1) % BANDS.length]!;
      return {
        ...current,
        cells: {
          ...current.cells,
          [key]: {
            score: (s + 1) * (l + 1),
            label: BAND_LABEL[next],
            color: BAND_COLOR[next],
          },
        },
      };
    });
  }, []);

  /** Panah berpindah fokus antar sel; Enter/Spasi = klik tombol (native). */
  function onGridKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const target = event.target as HTMLElement | null;
    const s = Number(target?.dataset.s);
    const l = Number(target?.dataset.l);
    if (!Number.isInteger(s) || !Number.isInteger(l)) return;
    const moves: Record<string, [number, number]> = {
      ArrowUp: [s, l - 1],
      ArrowDown: [s, l + 1],
      ArrowLeft: [s - 1, l],
      ArrowRight: [s + 1, l],
    };
    const next = moves[event.key];
    if (!next) return;
    event.preventDefault();
    const [ns, nl] = next;
    if (ns < 0 || ns > 4 || nl < 0 || nl > 4) return;
    gridRef.current
      ?.querySelector<HTMLButtonElement>(`button[data-s="${ns}"][data-l="${nl}"]`)
      ?.focus();
  }

  async function save() {
    setSaving(true);
    const result = await apiFetch<{
      data?: Matrix;
      updated?: boolean;
      error?: { code?: string; message?: string };
    }>("/hazid-libraries/risk-matrix", {
      method: "PATCH",
      body: JSON.stringify(draft),
    });
    if (!result.ok) {
      pushToast("error", errorMessage(result.data, "Gagal menyimpan matriks risiko."));
    } else {
      const saved = normalize(result.data?.data ?? draft);
      setDraft(saved);
      setBaseline(JSON.stringify(saved));
      setConfigured(true);
      setSavedAt(new Date().toLocaleString("id-ID"));
      setConfirmOpen(false);
      pushToast("success", "Matriks risiko tersimpan dan langsung dipakai sebaran risiko HIRA.");
    }
    setSaving(false);
  }

  const changedCells = useMemo(() => {
    if (!baseline) return 25;
    let count = 0;
    let previous: Matrix | null = null;
    try {
      previous = JSON.parse(baseline) as Matrix;
    } catch {
      previous = null;
    }
    for (let s = 0; s < 5; s += 1) {
      for (let l = 0; l < 5; l += 1) {
        const key = keyOf(s, l);
        if (bandOf(previous?.cells?.[key]?.label ?? "") !== bandOf(draft.cells[key]?.label ?? "")) {
          count += 1;
        }
      }
    }
    return count;
  }, [baseline, draft]);

  return (
    <div className="space-y-5">
      <PageHeader
        title={title}
        description={description}
        actions={
          <div className="hse-modal-actions">
            <button
              type="button"
              className="btn"
              disabled={loading || !dirty || saving}
              onClick={() => setConfirmOpen(true)}
            >
              {saving ? "Menyimpan…" : `${actionLabel("save")} matriks`}
            </button>
            <button
              type="button"
              className="btn"
              disabled={saving}
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              Muat ulang
            </button>
          </div>
        }
      />
      <SubNav items={nav} />

      <section className="card space-y-4">
        <h2 className="text-lg font-semibold">Matriks keparahan × kemungkinan</h2>
        <p id="risk-matrix-hint" className="muted">
          Kolom = keparahan, baris = kemungkinan. Pilih sel untuk mengubah band
          (Rendah → Sedang → Tinggi). Gunakan tombol panah untuk berpindah sel,
          Enter atau Spasi untuk mengubahnya.
        </p>

        <div className="hse-matrix-legend" aria-label="Legenda band risiko">
          {BANDS.map((band) => (
            <span className="hse-matrix-legend-item" key={band}>
              <span className="hse-matrix-dot" data-band={band} aria-hidden="true" />
              {BAND_LABEL[band]}
            </span>
          ))}
        </div>

        {error ? <Notice>{error}</Notice> : null}
        {loading ? <Notice>Memuat matriks risiko…</Notice> : null}

        <div
          className="hse-matrix-grid"
          role="group"
          aria-label="Editor matriks risiko 5 kali 5"
          aria-describedby="risk-matrix-hint"
          ref={gridRef}
          onKeyDown={onGridKeyDown}
        >
          <div className="hse-matrix-corner" aria-hidden="true">
            S↓ / L→
          </div>
          {severity.map((value, s) => (
            <div className="hse-matrix-head" key={`severity-${s}`} title={value}>
              S{s + 1} · {axisText(value)}
            </div>
          ))}
          {likelihood.map((value, l) => (
            <Fragment key={`likelihood-${l}`}>
              <div className="hse-matrix-rowhead" title={value}>
                L{l + 1} · {axisText(value)}
              </div>
              {severity.map((_severityValue, s) => {
                const key = keyOf(s, l);
                const cell = draft.cells[key] ?? {
                  score: (s + 1) * (l + 1),
                  label: BAND_LABEL.low,
                  color: BAND_COLOR.low,
                };
                const band = bandOf(cell.label);
                return (
                  <button
                    type="button"
                    className="hse-matrix-cell"
                    data-band={band}
                    data-s={s}
                    data-l={l}
                    key={key}
                    aria-label={`Keparahan ${axisText(severity[s] ?? "")}, kemungkinan ${axisText(value)}, skor ${cell.score}, band ${BAND_LABEL[band]}. Tekan untuk mengubah band.`}
                    disabled={loading || saving}
                    onClick={() => cycle(s, l)}
                  >
                    <span className="hse-matrix-score">{cell.score}</span>
                    <span className="hse-matrix-band">{BAND_LABEL[band]}</span>
                  </button>
                );
              })}
            </Fragment>
          ))}
        </div>

        <p role="status" className="muted">
          {configured
            ? `Tersimpan${savedAt ? ` · ${savedAt}` : ""}`
            : "Belum ada matriks tersimpan untuk tenant ini."}{" "}
          {dirty ? "Ada perubahan yang belum disimpan." : "Tidak ada perubahan."}
        </p>
        <p className="muted">
          Skor = (urutan keparahan + 1) × (urutan kemungkinan + 1). Beberapa sel
          dapat berbagi skor; sebaran risiko memakai band paling berat di antara
          sel dengan skor yang sama. Perubahan langsung dipakai grafik sebaran
          risiko HIRA tanpa cache.
        </p>
      </section>

      {confirmOpen ? (
        <div
          className="hse-modal-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget && !saving) setConfirmOpen(false);
          }}
        >
          <div
            className="hse-modal-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="risk-matrix-confirm-title"
            aria-describedby="risk-matrix-confirm-body"
          >
            <header className="hse-modal-header">
              <h2 className="hse-modal-title" id="risk-matrix-confirm-title">
                Konfirmasi simpan matriks
              </h2>
              <button
                type="button"
                className="hse-modal-close"
                aria-label="Tutup"
                disabled={saving}
                onClick={() => setConfirmOpen(false)}
              >
                ×
              </button>
            </header>
            <div className="hse-modal-body" id="risk-matrix-confirm-body">
              {baseline === null ? (
                <p>
                  Tenant ini belum memiliki matriks tersimpan. Simpan matriks
                  awal 5×5 sekarang? Matriks baru langsung dipakai sebaran risiko
                  HIRA.
                </p>
              ) : (
                <p>
                  Simpan {changedCells === 1 ? "1 sel yang berubah" : `${changedCells} sel yang berubah`}?
                  Matriks baru langsung dipakai sebaran risiko HIRA.
                </p>
              )}
            </div>
            <footer className="hse-modal-footer">
              <div className="hse-modal-actions">
                <button
                  type="button"
                  className="btn"
                  disabled={saving}
                  onClick={() => setConfirmOpen(false)}
                >
                  {actionLabel("close")}
                </button>
                <button
                  type="button"
                  className="btn"
                  ref={confirmRef}
                  disabled={saving}
                  onClick={() => void save()}
                >
                  {saving ? "Menyimpan…" : actionLabel("save")}
                </button>
              </div>
            </footer>
          </div>
        </div>
      ) : null}

      <ToastCard toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
