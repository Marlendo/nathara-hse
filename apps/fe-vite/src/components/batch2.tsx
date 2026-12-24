/**
 * B2-1 — halaman dashboard/search/my (SA-HSE-0012 §6). UI/UX mengikuti
 * source Next lama: label, struktur, dan class name dipertahankan; hanya
 * pengambilan data yang berubah dari RSC → fetch same-origin `/v1/*`.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { fetchGeneralMe } from "../lib/auth";
import { useIsAdmin } from "../lib/use-is-admin";
import {
  fetchRiskSummary,
  generalSearch,
  globalSearch,
  listEntity,
  listMineEntity,
  type RiskSummary,
  type SearchGroup,
  type SearchResponse,
} from "../lib/data";
// SA-HSE-0033 P4 — komponen shared CSS-only, NOL dependency chart.
import { RiskBars, actionLabel, moduleLabel, navLabel, statusLabelId, termLabel } from "./ui/shared";

const EMPTY = "—";

/* --------------------------------- shared -------------------------------- */
function greetingFor(name: string): string {
  const hour = Number(new Intl.DateTimeFormat("id-ID", { hour: "2-digit", hour12: false }).format(new Date()));
  const h = hour === 24 ? 0 : hour;
  const stem = h < 11 ? "Selamat pagi" : h < 15 ? "Selamat siang" : h < 18 ? "Selamat sore" : "Selamat malam";
  const base = name.includes(",") ? (name.split(",")[1] ?? "") : name;
  const first = base.trim().split(/\s+/)[0] || "";
  return first ? `${stem}, ${first}` : stem;
}

/** Nama dari G1 (berlaku untuk admin DAN non-admin). */
function useName(): string {
  const [name, setName] = useState("");
  useEffect(() => {
    let active = true;
    void fetchGeneralMe().then(({ me }) => {
      if (active && me) setName(me.user.name);
    });
    return () => {
      active = false;
    };
  }, []);
  return name;
}

/* `useIsAdmin` (kosmetik) ada di `lib/use-is-admin.ts` — dipakai bareng
 * DashboardPage/SearchPage dan nav shell. Guard SEJATI tetap BE. */

/** Satu sumber fetch jumlah entitas — perilaku data TIDAK berubah. */
function useEntityTotal(entity: string, mine: boolean): number | null {
  const [total, setTotal] = useState<number | null>(null);
  useEffect(() => {
    let active = true;
    const load = mine ? listMineEntity : listEntity;
    void load(entity, { limit: 1 }).then(({ data }) => {
      if (active) setTotal(data?.total ?? null);
    });
    return () => {
      active = false;
    };
  }, [entity, mine]);
  return total;
}

/**
 * SA-HSE-0033 P4 — state satu per-seksi (loading/empty/error). Fetch HANYA
 * untuk admin/HSE; non-admin tidak memanggil endpoint A1 sama sekali.
 */
function useRiskSummary(enabled: boolean) {
  const [nonce, setNonce] = useState(0);
  const [data, setData] = useState<RiskSummary | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setLoading(true);
    setFailed(false);
    void fetchRiskSummary().then((res) => {
      if (!active) return;
      setLoading(false);
      setFailed(!res.ok || !res.data);
      setData(res.data);
    });
    return () => {
      active = false;
    };
  }, [enabled, nonce]);
  return { data, loading, failed, reload: () => setNonce((n) => n + 1) };
}

function CountCard({
  title,
  entity,
  href,
  mine = false,
}: {
  title: string;
  entity: string;
  href: string;
  mine?: boolean;
}) {
  const total = useEntityTotal(entity, mine);
  return (
    <Link to={href as never} className="card widget-card relative overflow-hidden">
      <div className="text-sm font-medium text-slate-500 dark:text-slate-400">{title}</div>
      <div className="mt-2 text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
        {total === null ? EMPTY : total}
      </div>
      <div className="muted">Lihat detail →</div>
    </Link>
  );
}

/* Ikon presentasional: glif Unicode, NOL font/image pihak ketiga, NOL inline style. */
const WIDGET_ICON: Record<string, string> = {
  TRIR: "◎",
  DART: "◈",
  "Kepatuhan pelatihan": "◆",
  "Kepatuhan dokumen": "▤",
  "Insiden terbuka": "⚠",
  [moduleLabel("capa")]: "✔",
  "Register peralatan": "⚙",
  [`${moduleLabel("incidents")} saya`]: "⚠",
  [`${moduleLabel("capa")} saya`]: "✔",
  [`${moduleLabel("hira")} saya`]: "◈",
  [`${moduleLabel("inspections")} saya`]: "▣",
  [`${moduleLabel("training")} saya`]: "◆",
  [`${moduleLabel("documents")} saya`]: "▤",
  /* Aksi cepat admin — glif presentasional yang sama, NOL aset pihak ketiga. */
  [actionLabel("reportIncident")]: "⚠",
  [`${actionLabel("create")} ${moduleLabel("capa")}`]: "✔",
  "Jadwalkan inspeksi": "▣",
};
function iconFor(title: string): string {
  return WIDGET_ICON[title] ?? "●";
}

type DashRole = "admin" | "mine";

/** Kartu metrik dashboard — murni kosmetik, fetch identik dengan CountCard. */
function DashCard({
  title,
  entity,
  href,
  role,
}: {
  title: string;
  entity: string;
  href: string;
  role: DashRole;
}) {
  const total = useEntityTotal(entity, role === "mine");
  return (
    <Link to={href as never} className="dash-card" data-role={role}>
      <div className="dash-card-top">
        <span className="dash-card-icon" aria-hidden="true">
          {iconFor(title)}
        </span>
        <span className="dash-card-tag">{role === "admin" ? "Admin" : "Saya"}</span>
      </div>
      <div className="dash-card-label">{title}</div>
      <div className="dash-card-value">{total === null ? EMPTY : total}</div>
      <span className="dash-card-link">Lihat detail →</span>
    </Link>
  );
}

/** Header sapaan + badge peran + aksi, ala HelpDesk (CSS statis, NOL inline style). */
function DashHeading({
  name,
  isAdmin,
  subtitle,
  children,
}: {
  name: string;
  isAdmin: boolean | null;
  subtitle: string;
  children?: ReactNode;
}) {
  const role: DashRole = isAdmin === true ? "admin" : "mine";
  return (
    <header className="dash-header">
      <div className="dash-heading">
        <p className="dash-eyebrow">Nathara HSE · Beranda</p>
        <h1 className="dash-title">
          {greetingFor(name)}
          <span className="dash-role-badge" data-role={role}>
            {role === "admin" ? "Admin" : "Saya"}
          </span>
        </h1>
        <p className="dash-subtitle">{subtitle}</p>
      </div>
      {children}
    </header>
  );
}

/* ------------------------------- dashboard -------------------------------- */
const WIDGETS = [
  { title: "TRIR", entity: "incidents", href: "/incidents" },
  { title: "DART", entity: "incidents", href: "/incidents" },
  { title: "Kepatuhan pelatihan", entity: "training", href: "/training" },
  { title: "Kepatuhan dokumen", entity: "documents", href: "/documents" },
  { title: "Insiden terbuka", entity: "incidents", href: "/incidents" },
  { title: moduleLabel("capa"), entity: "corrective-actions", href: "/corrective-actions" },
  { title: "Register peralatan", entity: "equipment", href: "/equipment" },
];

/** Non-admin: HANYA entitas yang punya kolom pemilik di BE (R2).
 *  SA-HSE-0021 — judul tetap (data milik-sendiri), `href` dihapus: widget
 *  ini TIDAK dirender sebagai link di `/dashboard/customize`. */
const MINE_WIDGETS = [
  { title: `${moduleLabel("incidents")} saya`, entity: "incidents" },
  { title: `${moduleLabel("capa")} saya`, entity: "corrective-actions" },
  { title: `${moduleLabel("hira")} saya`, entity: "hazard-assessments" },
  { title: `${moduleLabel("inspections")} saya`, entity: "inspections" },
  { title: `${moduleLabel("training")} saya`, entity: "training" },
  { title: `${moduleLabel("documents")} saya`, entity: "documents" },
  { title: `${moduleLabel("equipment")} saya`, entity: "equipment" },
] as const;

/* -------------------------------------------------------------------------- *
 * SA-HSE-0018 — rombak beranda mengikuti KONSEP HelpDesk (bukan salin 1:1).
 * Urutan section + pola kartu + hover + responsif 900/640 ditiru; token,
 * class, hex, dan copy HSE tetap. Guard/BE/router/skema TIDAK diubah.
 * NOL endpoint agregat baru — semua angka berasal dari `/v1/*` yang ada,
 * dikumpulkan SATU `Promise.all` per mount (`data mine vs global` tetap).
 * -------------------------------------------------------------------------- */

const ADMIN_ENTITIES = [
  "incidents",
  "training",
  "documents",
  "corrective-actions",
  "equipment",
  "hazard-assessments",
  "inspections",
] as const;
const MINE_ENTITIES = [
  "incidents",
  "corrective-actions",
  "hazard-assessments",
  "inspections",
  "training",
  "documents",
  "equipment",
] as const;

type DashRow = Record<string, unknown>;
type EntitySlice = { rows: DashRow[]; total: number; ok: boolean };
type DashData = {
  loading: boolean;
  error: boolean;
  reload: () => void;
  count: (entity: string) => number | null;
  rows: (entity: string) => DashRow[];
  failed: (entity: string) => boolean;
};

/** SATU kumpulan fetch per mount — turunan ringkasan/KPI/list/grid dari sini. */
function useDashData(entities: readonly string[], mine: boolean): DashData {
  const [slices, setSlices] = useState<Record<string, EntitySlice>>({});
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const load = mine ? listMineEntity : listEntity;
    void Promise.all(
      entities.map(async (entity) => {
        try {
          const res = await load<DashRow>(entity, { limit: 200 });
          return [
            entity,
            { rows: res.data?.data ?? [], total: res.data?.total ?? 0, ok: res.ok },
          ] as const;
        } catch {
          return [entity, { rows: [] as DashRow[], total: 0, ok: false }] as const;
        }
      }),
    ).then((pairs) => {
      if (!active) return;
      const next: Record<string, EntitySlice> = {};
      for (const [entity, slice] of pairs) next[entity] = slice;
      setSlices(next);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [entities, mine, nonce]);

  return {
    loading,
    error: entities.some((entity) => slices[entity]?.ok === false),
    reload: () => setNonce((n) => n + 1),
    count: (entity) => {
      const slice = slices[entity];
      return slice && slice.ok ? slice.total : null;
    },
    rows: (entity) => slices[entity]?.rows ?? [],
    failed: (entity) => slices[entity]?.ok === false,
  };
}

/* ---------------------------- turunan data (murni) ------------------------ */
function txt(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

const OPEN_SET = new Set([
  "open",
  "in_progress",
  "in-progress",
  "pending",
  "pending_verification",
  "new",
  "baru",
  "diproses",
]);
const DONE_SET = new Set(["closed", "resolved", "done", "selesai", "completed", "cancelled"]);
const TONE_OF: Record<string, string> = {
  open: "open",
  in_progress: "wait",
  "in-progress": "wait",
  pending: "wait",
  pending_verification: "wait",
  new: "new",
  baru: "new",
  closed: "closed",
  resolved: "ok",
  done: "ok",
  selesai: "ok",
  completed: "ok",
  cancelled: "hold",
};
function statusKey(row: DashRow): string {
  return txt(row.status ?? row.state).toLowerCase().replace(/\s+/g, "_");
}
function statusTone(row: DashRow): string {
  return TONE_OF[statusKey(row)] ?? "new";
}
/** Satu kosakata status dengan admin + workspace (kamus tunggal `ui/labels`). */
function statusLabel(row: DashRow): string {
  return statusLabelId(row.status ?? row.state);
}
function isOpen(row: DashRow): boolean {
  return OPEN_SET.has(statusKey(row));
}
function isDone(row: DashRow): boolean {
  return DONE_SET.has(statusKey(row));
}
function countWhere(rows: DashRow[], pred: (row: DashRow) => boolean): number {
  return rows.reduce((n, row) => (pred(row) ? n + 1 : n), 0);
}
function countDue(rows: DashRow[], field: string, days: number): number {
  const horizon = Date.now() + days * 86_400_000;
  return rows.reduce((n, row) => {
    const t = Date.parse(txt(row[field]));
    return Number.isFinite(t) && t <= horizon ? n + 1 : n;
  }, 0);
}
/** SA-HSE-0036 B1 (D36-5=A) — Inspeksi aktif = draft | in_progress (tanpa kolom baru). */
export function countInspectionActive(rows: DashRow[]): number {
  return countWhere(rows, (row) => {
    const status = txt(row.status).toLowerCase();
    return status === "draft" || status === "in_progress";
  });
}
/** SA-HSE-0035 P2c — CAPA terlambat = `dueOn` sebelum hari ini + status terbuka. */
function countCapaOverdue(rows: DashRow[]): number {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  return rows.reduce((n, row) => {
    const status = txt(row.status).toLowerCase();
    if (status !== "open" && status !== "in_progress" && status !== "pending_verification") return n;
    const raw = txt(row.dueOn);
    if (!raw) return n;
    const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00` : raw);
    return Number.isFinite(t) && t < startOfToday.getTime() ? n + 1 : n;
  }, 0);
}
/** SA-HSE-0036 C — dokumen perlu tinjau ≤30 hari (termasuk lampau), bukan archived. */
export function countDocumentReviewDue(rows: DashRow[]): number {
  const horizon = Date.now() + 30 * 86_400_000;
  return rows.reduce((n, row) => {
    if (txt(row.status).toLowerCase() === "archived") return n;
    const raw = txt(row.nextReviewOn);
    if (!raw) return n;
    const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T00:00:00` : raw);
    return Number.isFinite(t) && t <= horizon ? n + 1 : n;
  }, 0);
}
function timestampOf(row: DashRow): number {
  const raw = txt(row.createdAt) || txt(row.updatedAt) || txt(row.date) || txt(row.created_at);
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : 0;
}
function relativeId(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "baru saja";
  const minutes = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (minutes < 1) return "baru saja";
  if (minutes < 60) return `${minutes} menit lalu`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} jam lalu`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} hari lalu`;
  return `${Math.floor(days / 30)} bulan lalu`;
}
function refOf(row: DashRow): string {
  return txt(row.reference ?? row.id ?? "").slice(0, 12) || "—";
}
function subjectOf(row: DashRow): string {
  return (
    txt(row.title ?? row.jobScope ?? row.details ?? row.name ?? row.description).slice(0, 90) ||
    "Tanpa judul"
  );
}

type Activity = {
  ref: string;
  subject: string;
  when: string;
  tone: string;
  badge: string;
  href: string;
};
const ADMIN_HREF: Record<string, string> = {
  incidents: "/incidents",
  "corrective-actions": "/corrective-actions",
  "hazard-assessments": "/hazard-assessments",
  inspections: "/inspections/records",
  training: "/training",
  documents: "/documents",
};
function buildActivities(
  entities: readonly string[],
  rowsOf: (entity: string) => DashRow[],
  hrefOf: Record<string, string>,
  limit: number,
): Activity[] {
  const all: Array<Activity & { ts: number }> = [];
  for (const entity of entities) {
    for (const row of rowsOf(entity)) {
      const tone = statusTone(row);
      all.push({
        ref: refOf(row),
        subject: subjectOf(row),
        when: relativeId(timestampOf(row)),
        tone,
        badge: statusLabel(row),
        href: hrefOf[entity] ?? "/dashboard",
        ts: timestampOf(row),
      });
    }
  }
  all.sort((a, b) => b.ts - a.ts);
  return all.slice(0, limit).map(({ ts: _ts, ...activity }) => activity);
}

/* ------------------------------ komponen UI ------------------------------- */
function firstName(name: string): string {
  const base = name.includes(",") ? (name.split(",")[1] ?? "") : name;
  const first = base.trim().split(/\s+/)[0] || "Pengguna";
  return first.length > 20 ? `${first.slice(0, 20)}…` : first;
}

/** Hero terpusat (konsep `pt-hero`), judul HSE sans + Bahasa Indonesia. */
function HseHero({
  name,
  isAdmin,
  subtitle,
  children,
}: {
  name: string;
  isAdmin: boolean | null;
  subtitle: string;
  children?: ReactNode;
}) {
  const role: DashRole = isAdmin === true ? "admin" : "mine";
  return (
    <header className="hse-hero" data-role={role}>
      <div className="hse-hero-inner">
        <p className="hse-hero-eyebrow">Nathara HSE</p>
        <div className="hse-hero-copy">
          <h1 className="hse-hero-title">Halo, {firstName(name)}</h1>
          <p className="hse-hero-subtitle">{subtitle}</p>
        </div>
        <div className="hse-hero-actions">
          {isAdmin === true ? (
            <span className="dash-role-badge" data-role="admin">
              Admin
            </span>
          ) : null}
          {children}
        </div>
      </div>
    </header>
  );
}

function HseSection({
  id,
  eyebrow,
  title,
  children,
}: {
  id: string;
  eyebrow: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="hse-section" aria-labelledby={id}>
      <header className="hse-section-head">
        <p className="hse-eyebrow">{eyebrow}</p>
        <h2 className="hse-section-title" id={id}>
          {title}
        </h2>
      </header>
      {children}
    </section>
  );
}

const RINGKASAN_ERROR = "Ringkasan tidak tersedia. Coba muat ulang.";

/** State per-section: loading / error + Muat ulang / konten (NOL error global). */
function HseNotice({
  loading,
  failed,
  errorText,
  reload,
  children,
}: {
  loading: boolean;
  failed: boolean;
  errorText: string;
  reload: () => void;
  children: ReactNode;
}) {
  if (loading) return <p className="hse-muted">Memuat…</p>;
  if (failed) {
    return (
      <div className="hse-notice" role="alert">
        <p className="hse-muted">{errorText}</p>
        <button type="button" className="hse-reload" onClick={reload}>
          Muat ulang
        </button>
      </div>
    );
  }
  return <>{children}</>;
}

function HseStatCard({
  value,
  label,
  href,
  role,
}: {
  value: number | null;
  label: string;
  href: string;
  role: DashRole;
}) {
  return (
    <Link to={href as never} className="hse-stat-card" data-role={role}>
      <span className="hse-stat-value">{value === null ? EMPTY : value}</span>
      <span className="hse-card-name">{label}</span>
      <span className="hse-link">Lihat →</span>
    </Link>
  );
}

type SvcTile = { title: string; entity: string; href: string; desc: string };

/** Kartu layanan: ikon + nama + deskripsi (pola `.pt-card-cat`, gaya HSE). */
function HseSvcCard({
  tile,
  role,
  count,
}: {
  tile: SvcTile;
  role: DashRole;
  count?: number | null;
}) {
  return (
    <Link to={tile.href as never} className="hse-svc-card" data-role={role}>
      <span className="hse-svc-icon" aria-hidden="true">
        {iconFor(tile.title)}
      </span>
      <span className="hse-svc-name">{tile.title}</span>
      <span className="hse-svc-desc">{tile.desc}</span>
      {count !== undefined ? (
        <span className="hse-svc-count">
          {count === null ? EMPTY : count} entitas
        </span>
      ) : null}
      <span className="hse-link">Buka →</span>
    </Link>
  );
}

function HseKpiCard({
  label,
  value,
  foot,
  href,
  tone,
}: {
  label: string;
  value: number | null;
  foot: string;
  href: string;
  tone: string;
}) {
  return (
    <Link to={href as never} className="hse-kpi-card">
      <span className="hse-kpi-label">{label}</span>
      <span className="hse-kpi-value">{value === null ? EMPTY : value}</span>
      <span className="hse-kpi-foot">
        <span className="hse-delta" data-tone={tone}>
          {foot}
        </span>
      </span>
    </Link>
  );
}

function HseRow({ activity }: { activity: Activity }) {
  return (
    <Link to={activity.href as never} className="hse-row">
      <span className="hse-row-ref">#{activity.ref}</span>
      <span className="hse-row-main">
        <span className="hse-row-subject">{activity.subject}</span>
        <span className="hse-row-activity">{activity.when}</span>
      </span>
      <span className="hse-badge" data-tone={activity.tone}>
        {activity.badge}
      </span>
    </Link>
  );
}

function HseQueueRow({ row, href }: { row: DashRow; href: string }) {
  const subject = subjectOf(row);
  const who = txt(row.reportedByName ?? row.reportedBy ?? row.assigneeName ?? row.ownerName);
  const where = txt(row.location ?? row.site ?? row.locationName);
  const priority = txt(row.priority ?? row.severity);
  const initial = (who || subject).trim().charAt(0).toUpperCase() || "H";
  const tone = statusTone(row);
  return (
    <Link to={href as never} className="hse-queue-card">
      <span className="hse-avatar" aria-hidden="true">
        {initial}
      </span>
      <span className="hse-queue-main">
        <span className="hse-queue-subject">
          <span className="hse-row-ref">#{refOf(row)}</span> {subject}
        </span>
        <span className="hse-queue-meta">
          {[who, where].filter(Boolean).join(" · ") || "Nathara HSE"}
        </span>
      </span>
      <span className="hse-queue-side">
        {priority ? (
          <span className="hse-pill" data-tone="warn">
            {priority}
          </span>
        ) : null}
        <span className="hse-pill" data-tone={tone}>
          {statusLabel(row)}
        </span>
        <span className="hse-row-activity">{relativeId(timestampOf(row))}</span>
      </span>
    </Link>
  );
}

function HseEmpty({
  title,
  body,
  cta,
  href,
}: {
  title: string;
  body: string;
  cta: string;
  href: string;
}) {
  return (
    <div className="hse-empty">
      <span className="hse-empty-icon" aria-hidden="true">
        ⬟
      </span>
      <p className="hse-empty-title">{title}</p>
      <p className="hse-empty-body">{body}</p>
      <Link to={href as never} className="hse-solid-btn">
        {cta}
      </Link>
    </div>
  );
}

/* ------------------------- konten per peran (copy ID) ---------------------- */
const ADMIN_TILES: SvcTile[] = [
  { title: "TRIR", entity: "incidents", href: "/incidents", desc: "Tingkat insiden tercatat per jam kerja." },
  { title: "DART", entity: "incidents", href: "/incidents", desc: "Tingkat insiden dengan hari kerja hilang." },
  {
    title: "Kepatuhan pelatihan",
    entity: "training",
    href: "/training",
    desc: "Kepatuhan pelatihan dan sertifikasi personel.",
  },
  {
    title: "Kepatuhan dokumen",
    entity: "documents",
    href: "/documents",
    desc: "Kepatuhan dokumen dan tanda tangan terkait.",
  },
  {
    title: "Insiden terbuka",
    entity: "incidents",
    href: "/incidents",
    desc: "Insiden yang masih perlu ditindaklanjuti.",
  },
  // SA-HSE-0036 Fase A — Inspeksi dapat ditemukan dari beranda admin juga.
  {
    title: moduleLabel("inspections"),
    entity: "inspections",
    href: "/inspections/records",
    desc: "Jadwal dan hasil pemeriksaan lapangan.",
  },
  {
    title: moduleLabel("capa"),
    entity: "corrective-actions",
    href: "/corrective-actions",
    desc: `${moduleLabel("capa")} dan status penyelesaiannya.`,
  },
  {
    title: "Register peralatan",
    entity: "equipment",
    href: "/equipment",
    desc: "Daftar peralatan dan status operasionalnya.",
  },
];

const QUICK_TILES: SvcTile[] = [
  {
    title: actionLabel("reportIncident"),
    entity: "incidents",
    href: "/incidents",
    desc: "Catat kejadian dan inisiasi tindak lanjut di modul insiden.",
  },
  {
    title: `${actionLabel("create")} ${moduleLabel("capa")}`,
    entity: "corrective-actions",
    href: "/corrective-actions/new",
    desc: `Tetapkan perbaikan, ${termLabel("owner").toLowerCase()}, dan batas waktunya.`,
  },
  {
    title: "Jadwalkan inspeksi",
    entity: "inspections",
    href: "/inspections/records/new",
    desc: "Susun rekaman inspeksi dan jadwal pemeriksaan.",
  },
];

const CUSTOMIZE_LINK = (
  <Link to="/dashboard/customize" className="dash-customize-btn">
    <span className="dash-customize-icon" aria-hidden="true">
      ⚙
    </span>
    Sesuaikan
  </Link>
);

export function DashboardPage() {
  const name = useName();
  const isAdmin = useIsAdmin();
  const admin = isAdmin === true;
  // SA-HSE-0033 P4 — hook dipanggil tanpa syarat; fetch hanya saat admin.
  const risk = useRiskSummary(admin);
  const role: DashRole = admin ? "admin" : "mine";
  const data = useDashData(admin ? ADMIN_ENTITIES : MINE_ENTITIES, !admin);
  const reload = data.reload;
  const subtitle = admin
    ? "Kelola keselamatan organisasi — antrean, kepatuhan, dan tindak lanjut."
    : "Pantau tugas keselamatan Anda dan pilih layanan di bawah ini.";

  if (admin) {
    const incidents = data.rows("incidents");
    const corrective = data.rows("corrective-actions");
    const inspections = data.rows("inspections");
    const documents = data.rows("documents");
    const kpis = [
      {
        label: "Insiden terbuka",
        value: countWhere(incidents, isOpen),
        foot: "Lihat insiden →",
        href: "/incidents",
        tone: "brand",
      },
      {
        label: `${moduleLabel("capa")} terlambat`,
        value: countCapaOverdue(corrective),
        foot: `Lihat ${moduleLabel("capa")} →`,
        href: "/corrective-actions",
        tone: "warn",
      },
      {
        label: "Inspeksi aktif",
        value: countInspectionActive(inspections),
        foot: "Lihat inspeksi →",
        href: "/inspections/records",
        tone: "brand",
      },
      {
        label: "Dokumen perlu tinjau ≤30 hari",
        value: countDocumentReviewDue(documents),
        foot: "Lihat dokumen →",
        href: "/documents",
        tone: "warn",
      },
    ];
    return (
      <div className="dash-page">
        <HseHero name={name} isAdmin={isAdmin} subtitle={subtitle}>
          {CUSTOMIZE_LINK}
        </HseHero>
        <div className="hse-content">
          <HseSection id="hse-kpi" eyebrow="Ringkasan" title="Ringkasan organisasi">
            <HseNotice
              loading={data.loading}
              failed={data.failed("incidents") || data.failed("corrective-actions")}
              errorText={RINGKASAN_ERROR}
              reload={reload}
            >
              <div className="hse-kpi-grid">
                {kpis.map((kpi) => (
                  <HseKpiCard key={kpi.label} {...kpi} />
                ))}
              </div>
            </HseNotice>
          </HseSection>

          {/* SA-HSE-0033 P4 — sebaran skor risiko HIRA aktif (post-control). */}
          <HseSection id="hse-risiko" eyebrow={navLabel("hira")} title={`Sebaran risiko ${moduleLabel("hira")}`}>
            <HseNotice
              loading={risk.loading}
              failed={risk.failed}
              errorText="Sebaran risiko tidak tersedia. Coba muat ulang."
              reload={risk.reload}
            >
              {!risk.data || risk.data.rated === 0 ? (
                <HseEmpty
                  title="Belum ada penilaian risiko."
                  body={`Skor risiko dari ${moduleLabel("hira").toLowerCase()} aktif akan tampil di sini setelah penilaian diisi.`}
                  cta={`${actionLabel("open")} ${moduleLabel("hira").toLowerCase()}`}
                  href="/hazard-assessments"
                />
              ) : (
                <div className="hse-risk-card">
                  <p className="hse-muted">
                    Risiko setelah kontrol · {risk.data.activeOnly ? `${moduleLabel("hira")} aktif` : `Semua ${moduleLabel("hira")}`} ·
                    Band: {risk.data.source === "matrix" ? "matriks tenant" : "ambang baku"}
                  </p>
                  <RiskBars bands={risk.data.bands} total={risk.data.rated} />
                  <p className="hse-muted">
                    {risk.data.rated} bahaya dinilai · {risk.data.unrated} belum dinilai · {risk.data.total} total.
                  </p>
                </div>
              )}
            </HseNotice>
          </HseSection>

          <HseSection id="hse-modul" eyebrow="Ruang kerja" title="Modul">
            <div className="hse-svc-grid">
              {ADMIN_TILES.map((tile) => (
                <HseSvcCard key={tile.title} tile={tile} role={role} count={data.count(tile.entity)} />
              ))}
            </div>
          </HseSection>

          <HseSection id="hse-antrean" eyebrow="Perlu perhatian" title="Antrean prioritas">
            <HseNotice
              loading={data.loading}
              failed={data.failed("incidents")}
              errorText="Antrean tidak tersedia. Coba muat ulang."
              reload={reload}
            >
              {incidents.length === 0 ? (
                <HseEmpty
                  title="Tidak ada antrean prioritas."
                  body="Insiden yang memerlukan perhatian akan tampil di sini."
                  cta="Buka insiden"
                  href="/incidents"
                />
              ) : (
                <div className="hse-list-card hse-queue-list">
                  {incidents.slice(0, 8).map((row, i) => (
                    <HseQueueRow key={`${refOf(row)}-${i}`} row={row} href={ADMIN_HREF.incidents ?? "/incidents"} />
                  ))}
                </div>
              )}
            </HseNotice>
          </HseSection>

          <HseSection id="hse-aksi" eyebrow="Aksi" title="Aksi cepat">
            <div className="hse-svc-grid">
              {QUICK_TILES.map((tile) => (
                <HseSvcCard key={tile.title} tile={tile} role={role} />
              ))}
            </div>
          </HseSection>
        </div>
      </div>
    );
  }

  const attention = countWhere(MINE_ENTITIES.flatMap((entity) => data.rows(entity)), isOpen);
  const done = countWhere(MINE_ENTITIES.flatMap((entity) => data.rows(entity)), isDone);
  // SA-HSE-0035 P2c — aktivitas CAPA menuju workspace (bukan fallback /dashboard).
  const activities = buildActivities(
    MINE_ENTITIES,
    data.rows,
    {
      "corrective-actions": "/workspace/tindakan-korektif",
      inspections: "/workspace/inspeksi",
      documents: "/workspace/dokumen",
      equipment: "/workspace/peralatan",
    },
    7,
  );
  return (
    <div className="dash-page">
      <HseHero name={name} isAdmin={isAdmin} subtitle={subtitle}>
        {CUSTOMIZE_LINK}
      </HseHero>
      <div className="hse-content">
        {/* SA-HSE-0027 P1-NA — tautan seksi Insiden `/workspace/insiden` khusus non-admin. */}
        <HseSection id="hse-workspace" eyebrow="Ruang kerja" title="Ruang kerja saya">
          <div className="hse-svc-grid">
            <Link to="/workspace/insiden" className="hse-svc-card" data-role={role}>
              <span className="hse-svc-icon" aria-hidden="true">
                ⚠
              </span>
              <span className="hse-svc-name">Ruang kerja saya</span>
              <span className="hse-svc-desc">
                {`${actionLabel("reportIncident")}, ${termLabel("signature")} ${moduleLabel("hira")}, dan kerjakan ${moduleLabel("capa")} yang ditugaskan kepada Anda.`}
              </span>
              <span className="hse-link">Buka →</span>
            </Link>
          </div>
        </HseSection>

        <HseSection id="hse-ringkasan" eyebrow="Ringkasan" title="Ringkasan saya">
          <HseNotice
            loading={data.loading}
            failed={MINE_ENTITIES.some((entity) => data.failed(entity))}
            errorText={RINGKASAN_ERROR}
            reload={reload}
          >
            <div className="hse-stat-grid">
              <HseStatCard value={attention} label="Perlu perhatian" href="/search" role={role} />
              <HseStatCard value={done} label="Selesai" href="/search" role={role} />
            </div>
          </HseNotice>
        </HseSection>

        <HseSection id="hse-aktivitas" eyebrow="Aktivitas" title="Aktivitas terbaru">
          <HseNotice
            loading={data.loading}
            failed={MINE_ENTITIES.some((entity) => data.failed(entity))}
            errorText="Aktivitas tidak tersedia. Coba muat ulang."
            reload={reload}
          >
            {activities.length === 0 ? (
              <HseEmpty
                title="Belum ada aktivitas"
                body="Laporan dan inspeksi Anda akan tampil di sini."
                cta="Cari data saya"
                href="/search"
              />
            ) : (
              <div className="hse-list-card">
                {activities.map((activity, i) => (
                  <HseRow key={`${activity.ref}-${i}`} activity={activity} />
                ))}
              </div>
            )}
          </HseNotice>
        </HseSection>
      </div>
    </div>
  );
}

export function DashboardCustomizePage() {
  const name = useName();
  const isAdmin = useIsAdmin();
  // SA-HSE-0017 §6.2: daftar widget mengikuti peran — admin = 8 global,
  // non-admin = 6 milik-sendiri. Halaman ini TIDAK menulis layout global/
  // tenant (0016 §5(a)-1): preferensi tetap milik-sendiri per akun.
  const widgets = isAdmin === true ? WIDGETS : MINE_WIDGETS;
  const role: DashRole = isAdmin === true ? "admin" : "mine";
  return (
    <div className="dash-page">
      <DashHeading name={name} isAdmin={isAdmin} subtitle="Atur widget yang tampil di beranda Anda.">
        <Link to="/dashboard" className="dash-back-btn">
          <span aria-hidden="true">← </span>Kembali ke beranda
        </Link>
      </DashHeading>
      <section className="dash-customize-card">
        <h2 className="dash-section-title">Sesuaikan beranda</h2>
        <p className="dash-section-sub">Susun widget yang tampil di beranda Anda. Preferensi bersifat pribadi per akun.</p>
        <div className="dash-chip-grid">
          {widgets.map((widget) => (
            <div key={widget.title} className="dash-chip" data-role={role}>
              <span className="dash-chip-icon" aria-hidden="true">
                {iconFor(widget.title)}
              </span>
              <span>{widget.title}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/* --------------------------------- search --------------------------------- */
// `people` masih mungkin datang dari BE search (kontrak BE tidak diubah),
// tetapi difilter di SearchPage dan sengaja tidak dipetakan ke halaman FE.
const ENTITY_META: Partial<
  Record<SearchGroup["type"], { label: string; viewAllHref: (q: string) => string }>
> = {
  incidents: { label: moduleLabel("incidents"), viewAllHref: (q) => `/incidents?q=${encodeURIComponent(q)}` },
  corrective_actions: {
    label: moduleLabel("capa"),
    viewAllHref: (q) => `/corrective-actions?q=${encodeURIComponent(q)}&status=all`,
  },
  equipment: {
    label: moduleLabel("equipment"),
    viewAllHref: (q) => `/equipment?q=${encodeURIComponent(q)}&status=in_service`,
  },
  documents: {
    label: moduleLabel("documents"),
    viewAllHref: (q) => `/documents?q=${encodeURIComponent(q)}`,
  },
  hazid_assessments: {
    label: moduleLabel("hira"),
    viewAllHref: (q) => `/hazard-assessments?q=${encodeURIComponent(q)}`,
  },
};

export function SearchPage() {
  const navigate = useNavigate();
  const isAdmin = useIsAdmin();
  const [value, setValue] = useState("");
  const [groups, setGroups] = useState<SearchGroup[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const abortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const runSearch = useCallback(async (q: string) => {
    setActiveIndex(0);
    if (q.trim().length < 2) {
      setGroups([]);
      setLoading(false);
      return;
    }
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setLoading(true);
    try {
      const path =
        isAdmin === true
          ? `/v1/search?q=${encodeURIComponent(q)}`
          : `/v1/general/search?q=${encodeURIComponent(q)}&scope=mine`;
      const res = await fetch(path, {
        signal: ctrl.signal,
        credentials: "same-origin",
        cache: "no-store",
      });
      if (ctrl.signal.aborted) return;
      if (!res.ok) {
        setGroups([]);
        return;
      }
      const body = (await res.json()) as SearchResponse;
      // Seksi Orang sudah dihapus dari FE — jangan render grup/tautannya.
      if (!ctrl.signal.aborted) {
        setGroups((body.groups ?? []).filter((group) => group.type !== "people"));
      }
    } catch {
      if (!ctrl.signal.aborted) setGroups([]);
    } finally {
      if (!ctrl.signal.aborted) setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => void runSearch(value), 200);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      abortRef.current?.abort();
    };
  }, [value, runSearch]);

  return (
    <div className="space-y-5">
      <div className="card space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">Cari</h1>
        <input
          type="search"
          value={value}
          placeholder="Cari insiden, peralatan, dokumen…"
          aria-label="Cari"
          className="w-full rounded-md border px-3 py-2"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") setActiveIndex((i) => i + 1);
            if (e.key === "ArrowUp") setActiveIndex((i) => Math.max(0, i - 1));
          }}
        />
        {loading && <p className="muted">Mencari…</p>}
      </div>
      <div className="space-y-4">
        {groups.map((group) => (
          <section key={group.type} className="card">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">{ENTITY_META[group.type]?.label ?? group.type}</h2>
              {isAdmin === true ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    navigate({
                      to: (ENTITY_META[group.type]?.viewAllHref(value) ?? "/") as never,
                    })
                  }
                >
                  Lihat semua ({group.total})
                </button>
              ) : null}
            </div>
            <ul className="divide-y">
              {group.items.map((item) => {
                const body = (
                  <>
                    <span className="font-medium">{item.label}</span>
                    {item.sublabel && <span className="muted ml-2">{item.sublabel}</span>}
                  </>
                );
                return (
                  <li key={item.id} className="py-2">
                    {isAdmin === true ? (
                      <Link to={item.href as never} className="block hover:underline">
                        {body}
                      </Link>
                    ) : (
                      <span className="block">{body}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

/* SA-HSE-0021 — seluruh permukaan workspace milik-sendiri dihapus total
 * bersama 11 rute lama di router (lihat SSOT). */
