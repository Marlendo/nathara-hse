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
  generalSearch,
  globalSearch,
  listEntity,
  listMineEntity,
  type SearchGroup,
  type SearchResponse,
} from "../lib/data";

const EMPTY = "—";

/* --------------------------------- shared -------------------------------- */
function greetingFor(name: string): string {
  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "2-digit", hour12: false }).format(new Date()));
  const h = hour === 24 ? 0 : hour;
  const stem = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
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
  "Training compliance": "◆",
  "Document compliance": "▤",
  "Open incidents": "⚠",
  "Corrective actions": "✔",
  "Equipment register": "⚙",
  People: "◉",
  "Insiden saya": "⚠",
  "Tindakan korektif saya": "✔",
  "Hazard saya": "◈",
  "Inspeksi saya": "▣",
  "Pelatihan saya": "◆",
  "Dokumen saya": "▤",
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
        <p className="dash-eyebrow">Nathara HSE · Dashboard</p>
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
  { title: "Training compliance", entity: "training", href: "/training" },
  { title: "Document compliance", entity: "documents", href: "/documents" },
  { title: "Open incidents", entity: "incidents", href: "/incidents" },
  { title: "Corrective actions", entity: "corrective-actions", href: "/corrective-actions" },
  { title: "Equipment register", entity: "equipment", href: "/equipment" },
  { title: "People", entity: "people", href: "/people" },
];

/** Non-admin: HANYA entitas yang punya kolom pemilik di BE (R2). */
const MINE_WIDGETS = [
  { title: "Insiden saya", entity: "incidents", href: "/my/incidents" },
  { title: "Tindakan korektif saya", entity: "corrective-actions", href: "/my/tasks" },
  { title: "Hazard saya", entity: "hazard-assessments", href: "/my/hazard-assessments" },
  { title: "Inspeksi saya", entity: "inspections", href: "/my/inspections" },
  { title: "Pelatihan saya", entity: "training", href: "/my/training" },
  { title: "Dokumen saya", entity: "documents", href: "/my" },
] as const;

export function DashboardPage() {
  const name = useName();
  const isAdmin = useIsAdmin();
  const widgets = isAdmin === true ? WIDGETS : MINE_WIDGETS;
  const role: DashRole = isAdmin === true ? "admin" : "mine";
  return (
    <div className="dash-page">
      <DashHeading name={name} isAdmin={isAdmin} subtitle="Ringkasan keselamatan dan kesehatan kerja Anda.">
        <Link to="/dashboard/customize" className="dash-customize-btn">
          <span className="dash-customize-icon" aria-hidden="true">
            ⚙
          </span>
          Customize
        </Link>
      </DashHeading>
      <div className="dash-grid">
        {widgets.map((widget) => (
          <DashCard
            key={widget.title}
            title={widget.title}
            entity={widget.entity}
            href={widget.href}
            role={role}
          />
        ))}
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
          <span aria-hidden="true">← </span>Back to dashboard
        </Link>
      </DashHeading>
      <section className="dash-customize-card">
        <h2 className="dash-section-title">Customize dashboard</h2>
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
const ENTITY_META: Record<
  SearchGroup["type"],
  { label: string; viewAllHref: (q: string) => string }
> = {
  incidents: { label: "Incidents", viewAllHref: (q) => `/incidents?q=${encodeURIComponent(q)}` },
  corrective_actions: {
    label: "Corrective Actions",
    viewAllHref: (q) => `/corrective-actions?q=${encodeURIComponent(q)}&status=all`,
  },
  people: { label: "People", viewAllHref: (q) => `/people?q=${encodeURIComponent(q)}&status=active` },
  equipment: {
    label: "Equipment",
    viewAllHref: (q) => `/equipment?q=${encodeURIComponent(q)}&status=in_service`,
  },
  documents: {
    label: "Documents",
    viewAllHref: (q) => `/documents?q=${encodeURIComponent(q)}&status=active`,
  },
  hazid_assessments: {
    label: "Hazard Assessments",
    viewAllHref: (q) => `/hazard-assessments?q=${encodeURIComponent(q)}`,
  },
};

/** Non-admin tidak boleh menuju detail/daftar global (A1) dari hasil search. */
const MINE_VIEW_ALL: Record<SearchGroup["type"], string> = {
  incidents: "/my/incidents",
  corrective_actions: "/my/tasks",
  people: "/my",
  equipment: "/my",
  documents: "/my",
  hazid_assessments: "/my/hazard-assessments",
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
      if (!ctrl.signal.aborted) setGroups(body.groups ?? []);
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
      <div className="card">
        <h1 className="text-2xl font-semibold tracking-tight">Search</h1>
        <input
          type="search"
          value={value}
          placeholder="Search incidents, people, equipment…"
          aria-label="Search"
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
              <button
                type="button"
                className="btn"
                onClick={() =>
                  navigate({
                    to: (isAdmin === true
                      ? (ENTITY_META[group.type]?.viewAllHref(value) ?? "/")
                      : (MINE_VIEW_ALL[group.type] ?? "/my")) as never,
                  })
                }
              >
                View all ({group.total})
              </button>
            </div>
            <ul className="divide-y">
              {group.items.map((item) => (
                <li key={item.id} className="py-2">
                  <Link
                    to={(isAdmin === true ? item.href : (MINE_VIEW_ALL[group.type] ?? "/my")) as never}
                    className="block hover:underline"
                  >
                    <span className="font-medium">{item.label}</span>
                    {item.sublabel && <span className="muted ml-2">{item.sublabel}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

/* ----------------------------------- my ----------------------------------- */
const MY_TILES = [
  { label: "In progress", href: "/my/in-progress", entity: "incidents" },
  { label: "History", href: "/my/history", entity: "incidents" },
  { label: "Compliance", href: "/my", entity: "compliance" },
  { label: "Corrective actions", href: "/my/tasks", entity: "corrective-actions" },
  { label: "Training", href: "/my/training", entity: "training" },
  { label: "Wallet", href: "/my/wallet", entity: "training" },
  { label: "Incidents", href: "/my/incidents", entity: "incidents" },
  { label: "Assessments", href: "/my/hazard-assessments", entity: "hazard-assessments" },
  { label: "Site Inspections", href: "/my/inspections", entity: "inspections" },
  { label: "Notifications", href: "/my/notifications", entity: "incidents" },
] as const;

export function MyPage() {
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">My workspace</h1>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
        {MY_TILES.map((tile) => (
          <CountCard key={tile.label} title={tile.label} entity={tile.entity} href={tile.href} mine />
        ))}
      </div>
    </div>
  );
}

const MY_LIST_TITLES: Record<string, { title: string; entity: string }> = {
  "/my/tasks": { title: "My tasks", entity: "corrective-actions" },
  "/my/in-progress": { title: "In progress", entity: "incidents" },
  "/my/history": { title: "History", entity: "incidents" },
  "/my/notifications": { title: "Notifications", entity: "incidents" },
  "/my/training": { title: "Training", entity: "training" },
  "/my/wallet": { title: "Wallet", entity: "training" },
  "/my/incidents": { title: "Incidents", entity: "incidents" },
  "/my/hazard-assessments": { title: "Assessments", entity: "hazard-assessments" },
  "/my/inspections": { title: "Site Inspections", entity: "inspections" },
};

export function MyListPage({ path }: { path: keyof typeof MY_LIST_TITLES }) {
  const spec = MY_LIST_TITLES[path] ?? { title: path, entity: "incidents" };
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true);
    void listMineEntity(spec.entity, { limit: 100 }).then(({ data }) => {
      if (active) {
        setRows(data?.data ?? []);
        setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, [spec.entity]);
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">{spec.title}</h1>
      <section className="card">
        {loading ? (
          <p className="muted">Memuat…</p>
        ) : rows.length === 0 ? (
          <p className="muted">Tidak ada data.</p>
        ) : (
          <ul className="divide-y">
            {rows.map((row, i) => (
              <li key={String(row.id ?? i)} className="py-2">
                <span className="font-medium">
                  {String(row.title ?? row.name ?? row.reference ?? row.id ?? EMPTY)}
                </span>
                {row.status ? <span className="muted ml-2">{String(row.status)}</span> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
