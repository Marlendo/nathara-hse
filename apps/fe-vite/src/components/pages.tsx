/**
 * Nathara HSE — komponen halaman Batch 1 (SA-HSE-0011).
 * Copy UI/UX SSO dipertahankan verbatim dari app Next lama; NOL input
 * kredensial, NOL jalur login lokal. Batch port berikutnya menambahkan
 * modul bisnis di bawah `appLayout` (tanpa mengubah kontrak ini).
 */
import { useEffect, useRef } from "react";
import { Outlet } from "@tanstack/react-router";
import { fetchMe } from "../lib/auth";
import { runCallback } from "../lib/sso/callback";

const ACCESS_DENIED = "Akun Anda tidak memiliki akses HSE — hubungi admin.";
const SSO_UNAVAILABLE =
  "Nathara SSO is temporarily unavailable. Please try again later.";
const RATE_LIMITED =
  "Terlalu banyak permintaan, tunggu ±60 detik lalu 1x initiate baru. Jangan refresh/klik berulang.";

function Brand() {
  return (
    <div className="app-header">
      <span className="brand">Nathara HSE</span>
    </div>
  );
}

export function AppShell() {
  return (
    <div className="app-shell">
      <Brand />
      <main className="app-main">
        <Outlet />
      </main>
    </div>
  );
}

export function PageStub({ title, section }: { title: string; section?: string }) {
  return (
    <section className="card">
      <h1>{title}</h1>
      <p className="muted">{section ?? "Nathara HSE"}</p>
    </section>
  );
}

/** `/` — cermin guard lama: sesi → /dashboard, tanpa sesi → /login. */
export function LandingRedirect() {
  useEffect(() => {
    let active = true;
    void fetchMe().then(({ status }) => {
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

/** `/login` — SATU tombol SSO (href initiate BE; PKCE tetap server-side). */
export function LoginPage() {
  const params = new URLSearchParams(window.location.search);
  const error = params.get("error");
  const sso = params.get("sso");
  const next = params.get("next");
  const initiate = `/v1/auth/sso/login${next ? `?next=${encodeURIComponent(next)}` : ""}`;
  return (
    <div className="page">
      <div className="card">
        <h1>Sign in to Nathara HSE</h1>
        <p>Use your Nathara work account (SSO) to continue.</p>
        {error === "sso-failed" && <p role="alert">{SSO_UNAVAILABLE}</p>}
        {sso === "rate-limited" && <p role="alert">{RATE_LIMITED}</p>}
        <a className="btn" href={initiate}>
          Sign in with Nathara SSO
        </a>
      </div>
    </div>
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
  return (
    <div className="page">
      <div className="card">
        <h1>No access</h1>
        <p>{ACCESS_DENIED}</p>
        <a className="btn" href="/login">
          Back to sign in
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
      <div className="card">
        <h1>Maintenance</h1>
        <p>Layanan SSO sedang tidak tersedia. Silakan coba lagi nanti.</p>
        <a className="btn" href="/login">
          Back to sign in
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
