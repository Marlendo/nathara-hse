/**
 * Nathara HSE — komponen halaman Batch 1 (SA-HSE-0011).
 * Copy UI/UX SSO dipertahankan verbatim dari app Next lama; NOL input
 * kredensial, NOL jalur login lokal. Batch port berikutnya menambahkan
 * modul bisnis di bawah `appLayout` (tanpa mengubah kontrak ini).
 */
import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Link, Outlet, useLocation } from "@tanstack/react-router";
import { fetchGeneralMe } from "../lib/auth";
import { useIsAdmin } from "../lib/use-is-admin";
import { runCallback } from "../lib/sso/callback";
import { activeSubNavHref } from "./hse-module-tabs";
import { PageHeader, navLabel } from "./ui/shared";

const ACCESS_DENIED = "Akun Anda tidak memiliki akses HSE — hubungi admin.";
const SSO_UNAVAILABLE =
  "Layanan SSO Nathara sedang tidak tersedia. Silakan coba lagi nanti.";
const RATE_LIMITED =
  "Terlalu banyak permintaan, tunggu ±60 detik lalu 1x initiate baru. Jangan refresh/klik berulang.";

/**
 * Copy error /login — verbatim dari kontrak lama untuk `sso-failed`/
 * `?sso=unavailable`; code BARU dari redirect browser compat BE (underscore)
 * memakai copy yang sama sehingga tidak ada alert/JSON mentah.
 */
const LOGIN_ERROR_COPY: Record<string, string> = {
  sso_state: "Sesi masuk sudah dipakai atau berakhir. Silakan masuk kembali.",
  invalid_body: "Tautan masuk tidak lengkap. Silakan mulai masuk kembali.",
  sso_failed: SSO_UNAVAILABLE,
  "sso-failed": SSO_UNAVAILABLE,
  forbidden: ACCESS_DENIED,
};

/**
 * SA-HSE-0019 §3 — identitas pembaca untuk pill header + kartu `/account`.
 * Satu `general-me` (G1, berlaku admin + non-admin) di-fetch sekali per mount
 * `AppShell`, lalu dibagikan via context ke `Outlet` (R7 HelpDesk: NOL fetch
 * kedua di `/account`). Status admin murni KOSMETIK dari `useIsAdmin` (fetch
 * `/me` 200 vs 403) — guard sejati tetap 100% BE Hono.
 */
export type HseViewer = { name: string; email: string; isAdmin: boolean | null };
export const HseViewerContext = createContext<HseViewer>({
  name: "",
  email: "",
  isAdmin: null,
});
export function useHseViewerContext(): HseViewer {
  return useContext(HseViewerContext);
}

function useHseViewer(): HseViewer {
  const isAdmin = useIsAdmin();
  const [viewer, setViewer] = useState<{ name: string; email: string }>({
    name: "",
    email: "",
  });
  useEffect(() => {
    let alive = true;
    void fetchGeneralMe().then((result) => {
      if (!alive || result.status !== 200 || !result.me) return;
      const user = result.me.user;
      setViewer({
        name: user?.name || user?.email || "",
        email: user?.email ?? "",
      });
    });
    return () => {
      alive = false;
    };
  }, []);
  return { ...viewer, isAdmin };
}

/** Port 1:1 `shortName`/`initials` SSOT HelpDesk PortalShell.tsx:53-66. */
export function shortName(name: string, email: string): string {
  const value = name.trim() || email.trim();
  if (!value) return "Pengguna";
  const first = value.split(/\s+/)[0] ?? value;
  return first.length > 20 ? `${first.slice(0, 19)}\u2026` : first;
}

export function initials(name: string, email: string): string {
  const value = name.trim() || email.trim();
  const parts = value.split(/\s+/).filter(Boolean);
  const a = parts[0]?.[0] ?? value[0] ?? "?";
  const b = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return (a + b).toUpperCase();
}

function Brand() {
  return <span className="brand">Nathara HSE</span>;
}

/**
 * SA-HSE-0016 §5(a) / 0017 §5 — link umum untuk semua sesi G1; tab modul
 * HANYA saat `/v1/auth/me` 200 (kosmetik dari `useIsAdmin`).
 * Guard SEJATI 100% BE — menyembunyikan tab TIDAK membuka/menutup rute.
 *
 * SA-HSE-0022 — tab "Admin" DIHAPUS total: rute administrasi/platform stub
 * sudah tidak ada; 5 tab modul di bawah ini tetap menunjuk rute hidup.
 */
const COMMON_NAV = [
  { label: "Beranda", href: "/dashboard" },
  { label: "Notifikasi", href: "/notifications" },
] as const;

// SA-HSE-0036 Fase A (D36-1=A) — Inspeksi setelah HIRA, sebelum CAPA;
// href menunjuk list kanonis `/inspections/records` (link detil benar).
const MODULE_NAV = [
  { label: navLabel("incidents"), href: "/incidents" },
  { label: navLabel("hira"), href: "/hazard-assessments" },
  { label: navLabel("inspections"), href: "/inspections/records" },
  { label: navLabel("capa"), href: "/corrective-actions" },
  { label: navLabel("documents"), href: "/documents" },
  { label: navLabel("equipment"), href: "/equipment" },
] as const;

/**
 * Nav modul NON-ADMIN (G1): urutan sama seperti nav admin (Insiden, HIRA,
 * CAPA), tapi menunjuk rute ruang kerja milik-sendiri.
 * Label dari kamus tunggal `ui/labels.ts`; admin memakai `MODULE_NAV` utuh.
 */
const GENERAL_MODULE_NAV = [
  { label: navLabel("incidents"), href: "/workspace/insiden" },
  { label: navLabel("hira"), href: "/workspace/hira" },
  { label: navLabel("inspections"), href: "/workspace/inspeksi" },
  { label: navLabel("capa"), href: "/workspace/tindakan-korektif" },
  { label: navLabel("documents"), href: "/workspace/dokumen" },
  { label: navLabel("equipment"), href: "/workspace/peralatan" },
] as const;

/**
 * SA-HSE-0029 — navigasi admin Organisasi + Karyawan (akun SSO). Dirender
 * HANYA saat `isAdmin === true` (kosmetik dari `/v1/auth/me`); guard sejati
 * tetap BE A1 + layout `appLayout` (FE bukan guard).
 */
const ADMIN_NAV = [
  { label: "Organisasi", href: "/admin/organization" },
  { label: "Karyawan", href: "/admin/employees" },
  // SA-HSE-0033 P9 — kosmetik; izin sejati `admin.audit.read` ada di BE.
  { label: "Audit log", href: "/admin/audit" },
] as const;

/**
 * Pola tab HelpDesk non-admin (`deskActiveTab`): SATU penentu tab aktif —
 * paling banyak satu `aria-current="page"`. Memakai `activeSubNavHref`
 * (exact menang, lalu awalan terpanjang `/…/`) supaya state aktif nav atas
 * diuji oleh fixture yang sama dengan sub-nav modul. Murni kosmetik; guard
 * tetap 100% BE.
 */
function activeNavHref(pathname: string, hrefs: readonly string[]): string | null {
  return activeSubNavHref(pathname, hrefs.map((href) => ({ label: "", href })));
}

function AppNav({ isAdmin }: { isAdmin: boolean | null }) {
  const pathname = useLocation({ select: (l) => l.pathname });
  // SA-HSE-0021 — tab "My workspace" DIHAPUS untuk semua peran (bukan
  // disembunyikan): rute /my* sudah tidak ada; filter 0011 tidak relevan.
  const navItems = isAdmin === true
    ? [...COMMON_NAV, ...MODULE_NAV, ...ADMIN_NAV]
    : [...COMMON_NAV, ...GENERAL_MODULE_NAV];
  const activeHref = activeNavHref(
    pathname,
    navItems.map((item) => item.href),
  );
  const renderTab = (item: { label: string; href: string }) => (
    <Link
      key={item.href}
      to={item.href as never}
      activeOptions={{ exact: true }}
      className="app-nav-link"
      aria-current={activeHref === item.href ? "page" : undefined}
    >
      {item.label}
    </Link>
  );
  return (
    <nav className="app-nav" aria-label="Navigasi utama">
      {COMMON_NAV.map(renderTab)}
      {isAdmin === true
        ? MODULE_NAV.map(renderTab)
        : GENERAL_MODULE_NAV.map(renderTab)}
      {isAdmin === true ? ADMIN_NAV.map(renderTab) : null}
    </nav>
  );
}

/**
 * SA-HSE-0019 §3.1 — pill profil native `<details>` (NOL JS toggle, NOL dep).
 * Email read-only + Akun + Bantuan + Keluar; badge admin·HSE KOSMETIK dari
 * `useIsAdmin` (BUKAN guard). Satu komponen dipakai `appLayout` + `generalLayout`
 * → admin dan non-admin otomatis mendapat header identitas yang sama.
 */
function HseUserMenu({ viewer }: { viewer: HseViewer }) {
  return (
    <div className="hse-menu-wrap">
      <details className="hse-menu">
        <summary className="hse-menu-summary">
          <span className="hse-user-name">
            {shortName(viewer.name, viewer.email)}
          </span>
          <span className="hse-avatar">{initials(viewer.name, viewer.email)}</span>
        </summary>
        <div className="hse-menu-card">
          {viewer.email ? <p className="hse-menu-email">{viewer.email}</p> : null}
          {viewer.isAdmin === true ? (
            <p className="hse-menu-badge">admin · HSE</p>
          ) : null}
          <a className="hse-menu-item" href="/account">Akun</a>
          <a className="hse-menu-item" href="/help">Bantuan</a>
          <a className="hse-menu-item" href="/v1/auth/logout">Keluar</a>
        </div>
      </details>
    </div>
  );
}

export function AppShell() {
  const viewer = useHseViewer();
  return (
    <HseViewerContext.Provider value={viewer}>
      <div className="app-shell">
        <header className="app-header">
          <Brand />
          <AppNav isAdmin={viewer.isAdmin} />
          <HseUserMenu viewer={viewer} />
        </header>
        <main className="app-main">
          <Outlet />
        </main>
      </div>
    </HseViewerContext.Provider>
  );
}

export function PageStub({ title, section }: { title: string; section?: string }) {
  return (
    <section className="card">
      <PageHeader title={title} description={section ?? "Nathara HSE"} />
    </section>
  );
}

/** `/` — cermin guard lama: sesi → /dashboard, tanpa sesi → /login. */
export function LandingRedirect() {
  useEffect(() => {
    let active = true;
    void fetchGeneralMe().then(({ status }) => {
      if (active) window.location.assign(status === 200 ? "/dashboard" : "/login");
    });
    return () => {
      active = false;
    };
  }, []);
  return (
    <div className="page">
      <div className="card">
        <h1>Nathara HSE</h1>
        <p className="muted">Membuka aplikasi…</p>
      </div>
    </div>
  );
}

/**
 * Visual /login mengikuti SSOT HelpDesk (apps/web-vite LoginPage): kolom
 * 400 px terpusat di atas gradient, identitas workspace di atas kartu
 * radius-16, banner error merah muda, tombol SSO, hint, footer "Powered by".
 * Seluruh gaya di styles.css (NOL inline style, CSP script-src tetap self).
 * Alur auth TIDAK berubah: ?error / ?sso / ?next dibaca seperti sebelumnya,
 * tombol tetap ke /v1/auth/sso/login (PKCE server-side di BE).
 */
function HseMark() {
  return (
    <svg className="hse-login-mark" viewBox="0 0 64 64" aria-label="Nathara HSE" role="img">
      <g
        fill="none"
        stroke="#1B2B4A"
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M32 7L52 14.5V31C52 44.5 43.5 54 32 57.5C20.5 54 12 44.5 12 31V14.5Z" />
      </g>
      <g
        fill="none"
        stroke="#F5A623"
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M23 31.5L29.5 38L42 24.5" />
      </g>
    </svg>
  );
}

function SsoMark() {
  return (
    <svg
      className="hse-login-sso-mark"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3v9l6 3" />
    </svg>
  );
}

/** `/login` — SATU tombol SSO (href initiate BE; PKCE tetap server-side). */
export function LoginPage() {
  const params = new URLSearchParams(window.location.search);
  const error = params.get("error");
  const sso = params.get("sso");
  const next = params.get("next");
  const initiate = `/v1/auth/sso/login${next ? `?next=${encodeURIComponent(next)}` : ""}`;
  const errorCopy = error ? LOGIN_ERROR_COPY[error] : undefined;
  const ssoCopy =
    sso === "unavailable" ? SSO_UNAVAILABLE : sso === "rate-limited" ? RATE_LIMITED : undefined;
  const host = window.location.host;
  return (
    <main className="hse-login-page">
      <div className="hse-login-column">
        <div className="hse-login-identity">
          <HseMark />
          <h1 className="hse-login-title">Nathara HSE</h1>
          <p className="hse-login-host">{host}</p>
        </div>
        <div className="hse-login-card">
          {errorCopy && (
            <p className="hse-login-error" role="alert">
              {errorCopy}
            </p>
          )}
          {ssoCopy && (
            <p className="hse-login-error" role="alert">
              {ssoCopy}
            </p>
          )}
          <a className="hse-login-sso" href={initiate}>
            <SsoMark />
            Masuk dengan Nathara SSO
          </a>
          <p className="hse-login-hint">Gunakan akun kerja Nathara Anda (SSO) — tanpa kata sandi.</p>
        </div>
        <p className="hse-login-powered">Didukung oleh Nathara HSE</p>
      </div>
    </main>
  );
}

/** `/auth/callback` — client tipis; exchange same-origin di BE. */
export function CallbackPage() {
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return; // StrictMode DEV double-invoke: jalan SELALU 1x.
    started.current = true;
    const params = new URLSearchParams(window.location.search);
    void runCallback({
      code: params.get("code") ?? undefined,
      state: params.get("state") ?? undefined,
      error: params.get("error") ?? undefined,
      next: params.get("next") ?? undefined,
    });
  }, []);
  return (
    <div className="page">
      <div className="card">
        <h1>Nathara HSE</h1>
        <p className="muted">Memproses masuk SSO…</p>
      </div>
    </div>
  );
}

export function ForbiddenPage() {
  const reason = new URLSearchParams(window.location.search).get("reason");
  const identityCopy =
    reason === "email-missing"
      ? "Lengkapi email SSO Anda untuk melanjutkan."
      : reason === "sub-missing"
        ? "Identitas SSO tidak lengkap. Masuk kembali dengan Nathara SSO."
        : null;
  return (
    <div className="page">
      <div className="card space-y-3">
        <h1>Tidak ada akses</h1>
        <p>{identityCopy ?? ACCESS_DENIED}</p>
        <a className="btn" href="/login">
          Kembali ke masuk
        </a>
      </div>
    </div>
  );
}

export function NoAccessPage() {
  return <ForbiddenPage />;
}

export function MaintenancePage() {
  return (
    <div className="page">
      <div className="card space-y-3">
        <h1>Pemeliharaan</h1>
        <p>Layanan SSO sedang tidak tersedia. Silakan coba lagi nanti.</p>
        <a className="btn" href="/login">
          Kembali ke masuk
        </a>
      </div>
    </div>
  );
}

/** Stub fail-closed untuk modul non-SSO warisan (invite/verify/kiosk/WOPI/link). */
export function DeadUiPage() {
  useEffect(() => {
    window.location.replace("/login?error=sso-disabled");
  }, []);
  return (
    <div className="page">
      <div className="card">
        <h1>Nathara HSE</h1>
        <p className="muted">Halaman ini tidak aktif. Mengalihkan ke masuk SSO…</p>
      </div>
    </div>
  );
}
