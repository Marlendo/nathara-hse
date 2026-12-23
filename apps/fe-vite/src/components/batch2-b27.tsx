/**
 * B2-7 — halaman sisa (apps 12, assistant 2, insights 5, notifications 2,
 * feed 1, tools 4, help 2, account 1, kiosk-history 1). URL code-based IDENTIK
 * dengan page Next lama (`[x]` → `$x`, group `(app)` → pathless layout + <Outlet/>).
 *
 * SA-HSE-0022 — stub administrasi/platform DIHAPUS total (tidak dipakai).
 *
 * Sama seperti B2-2..B2-5: NOL next/*, NOL "use client", NOL secret di bundle,
 * NOL dep baru. Guard SEJATI tetap di BE Hono (`admin` + `HSE`); FE redirect
 * tipis (401/403/503). Modul konfigurasi/admin memakai halaman informasi —
 * SA-0012 §7 hanya mengizinkan 5 handler baru di batch ini, TANPA menambah
 * entitas `/v1/:entity` atau kontrak baru. Unduhan CSV/PDF memakai anchor
 * same-origin ke handler B2-6. AI/chat/turn/fill sengaja tampil DISABLED
 * (AI-gate OFF, TANPA provider asing).
 */
import { useParams } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { DetailExport, ListExport } from "./batch2-b26";
import { ModulePage } from "./batch2-b25";
import { initials, useHseViewerContext } from "./pages";
import { Notice, PageHeader } from "./ui/shared";

type Nav = { label: string; href: string };
type Page = () => ReactNode;

const APPS_NAV: Nav[] = [
  { label: "Aplikasi", href: "/apps" },
  { label: "Tanggapan", href: "/apps/responses" },
  { label: "Sesi", href: "/apps/sessions" },
  { label: "Transkrip", href: "/apps/transcripts" },
];
const INSIGHT_NAV: Nav[] = [
  { label: "Wawasan", href: "/insights" },
  { label: "Pustaka", href: "/insights/library" },
];
const NOTIFICATION_NAV: Nav[] = [
  { label: "Notifikasi", href: "/notifications" },
  { label: "Preferensi", href: "/notifications/preferences" },
];
const TOOLS_NAV: Nav[] = [
  { label: "Alat", href: "/tools" },
  { label: "Jarak aman", href: "/tools/safe-distance" },
];
const HELP_NAV: Nav[] = [{ label: "Bantuan", href: "/help" }];

/** AI gate OFF — TANPA fetch ke provider, tombol sengaja disabled. */
function AiDisabled(): ReactNode {
  return (
    <section className="card space-y-2">
      <p role="status" className="muted">
        Fitur AI tidak tersedia untuk Nathara HSE saat ini. Aktifasi memerlukan
        persetujuan PM/SA dan konfigurasi server.
      </p>
      <button type="button" className="btn" disabled>
        Kirim · AI non-aktif
      </button>
    </section>
  );
}

function ClosedNotice({ children }: { children: ReactNode }): ReactNode {
  return <Notice>{children}</Notice>;
}

const info = (
  title: string,
  description: string,
  back: string,
  nav?: Nav[],
  extra?: ReactNode,
): Page =>
  () => <ModulePage title={title} description={description} back={back} nav={nav} extra={extra} />;

const aiInfo = (title: string, description: string, back: string, nav?: Nav[]): Page =>
  info(title, description, back, nav, <AiDisabled />);

/** Anchor PDF same-origin memakai param dinamis (B2-6, BE yang menghasilkan PDF). */
function ParamExport({ basePath }: { basePath: string }): ReactNode {
  const params = useParams({ strict: false }) as Record<string, string>;
  const id = Object.values(params)[0] ?? "";
  return <DetailExport basePath={basePath} id={id} />;
}

/** Halaman dinamis: param ditampilkan sebagai konteks, BUKAN dipakai sebagai URL API baru. */
const detailInfo = (
  title: string,
  description: string,
  back: string,
  nav?: Nav[],
  extra?: ReactNode,
): Page =>
  () => {
    const params = useParams({ strict: false }) as Record<string, string>;
    const key = Object.values(params)[0] ?? "";
    return (
      <ModulePage
        title={title}
        description={description}
        back={back}
        nav={nav}
        extra={
          <>
            <ClosedNotice>Rekam: {key || "—"}</ClosedNotice>
            {extra}
          </>
        }
      />
    );
  };

/* ================================= APPS (12) ============================== */
export const AppsPage = info("Aplikasi", "Aplikasi dan formulir bawaan Nathara HSE.", "/dashboard", APPS_NAV);
export const AppsResponsesPage = info(
  "Tanggapan formulir",
  "Tanggapan formulir. Unduhan CSV tersedia via endpoint BE same-origin.",
  "/apps",
  APPS_NAV,
  <ListExport basePath="/apps/responses" />,
);
export const AppResponseDetailPage = detailInfo(
  "Tanggapan formulir",
  "Detail tanggapan formulir. Cetak PDF tersedia via endpoint BE same-origin.",
  "/apps/responses",
  APPS_NAV,
  <ParamExport basePath="/apps/responses" />,
);
export const AppSessionsPage = info("Sesi aplikasi", "Sesi pengisian formulir dan status sinkronisasinya.", "/apps", APPS_NAV);
export const AppTemplateDetailPage = detailInfo("Templat formulir", "Templat formulir dan pengaturan aksesnya.", "/apps", APPS_NAV);
export const AppTemplateDesignerPage = aiInfo("Desainer formulir", "Desainer formulir. Bantuan AI dinonaktifkan pada batch ini.", "/apps", APPS_NAV);
export const AppTemplateFillPage = aiInfo("Pengisian terbimbing", "Pengisian terbimbing. AI dan penyimpanan draft berstatus fail-closed.", "/apps", APPS_NAV);
export const AppTemplateFlowsPage = detailInfo("Alur formulir", "Alur otomasi formulir.", "/apps", APPS_NAV);
export const AppTemplateRecordsPage = detailInfo("Catatan formulir", "Rekam data hasil formulir templat ini.", "/apps", APPS_NAV);
export const AppTemplateNewPage = info("Templat formulir baru", "Pembuatan templat dikelola oleh admin HSE.", "/apps", APPS_NAV);
export const AppTranscriptsPage = info("Transkrip", "Transkrip percakapan aplikasi.", "/apps", APPS_NAV);
export const AppTranscriptDetailPage = detailInfo("Transkrip", "Riwayat transkrip per orang.", "/apps/transcripts", APPS_NAV);

/* ============================== ASSISTANT (2) ============================== */
export const AssistantPage = aiInfo(
  "Asisten",
  "Asisten Nathara HSE. Layanan AI tidak aktif — endpoint /v1/assistant/chat menjawab 503.",
  "/dashboard",
);
export const AssistantConversationPage = aiInfo(
  "Percakapan asisten",
  "Riwayat percakapan asisten. Pembuatan giliran baru dinonaktifkan.",
  "/assistant",
);

/* ============================== INSIGHTS (5) =============================== */
export const InsightsPage = aiInfo("Wawasan", "Kartu wawasan otomatis belum tersedia sampai batch AI disetujui.", "/dashboard", INSIGHT_NAV);
export const InsightCardDetailPage = detailInfo("Kartu wawasan", "Detail kartu wawasan.", "/insights", INSIGHT_NAV);
export const InsightCardEditPage = detailInfo("Ubah kartu wawasan", "Perubahan kartu wawasan dikelola oleh admin HSE.", "/insights", INSIGHT_NAV);
export const InsightCardNewPage = info("Kartu wawasan baru", "Pembuatan kartu wawasan dinonaktifkan bersama gerbang AI.", "/insights", INSIGHT_NAV);
export const InsightsLibraryPage = info("Pustaka wawasan", "Pustaka kartu wawasan Nathara HSE.", "/insights", INSIGHT_NAV);

/* SA-HSE-0022 — 51 stub administrasi/platform dihapus total (tidak dipakai).
 * Dulu di sini: 36 halaman administrasi + 15 halaman platform, semuanya
 * info()/aiInfo()/detailInfo() statis — NOL fetch, NOL endpoint khusus.
 * URL lama jatuh ke 404 ramah root notFoundComponent. */

/* =========================== NOTIFICATIONS (2) ============================= */
export const NotificationsPage = info("Notifikasi", "Notifikasi HSE untuk sesi ini.", "/dashboard", NOTIFICATION_NAV);
export const NotificationPreferencesPage = info("Preferensi notifikasi", "Preferensi notifikasi pengguna.", "/notifications", NOTIFICATION_NAV);

/* ================================ FEED (1) ================================= */
export const FeedPage = info("Umpan aktivitas", "Aktivitas terbaru Nathara HSE.", "/dashboard");

/* ================================ TOOLS (4) ================================ */
export const ToolsPage = info("Alat", "Alat bantu keselamatan kerja.", "/dashboard", TOOLS_NAV);
export const SafeDistancePage = info(
  "Jarak aman",
  "Rekam jarak aman. Unduhan CSV tersedia via endpoint BE same-origin.",
  "/tools",
  TOOLS_NAV,
  <ListExport basePath="/tools/safe-distance" />,
);
export const SafeDistanceDetailPage = detailInfo("Catatan jarak aman", "Detail rekam jarak aman.", "/tools/safe-distance", TOOLS_NAV);
export const SafeDistancePrintPage = detailInfo(
  "Cetak jarak aman",
  "Cetak rekam jarak aman melalui endpoint BE same-origin.",
  "/tools/safe-distance",
  TOOLS_NAV,
  <ParamExport basePath="/tools/safe-distance" />,
);

/* ================================= HELP (2) ================================ */
export const HelpPage = info("Bantuan", "Panduan penggunaan Nathara HSE.", "/dashboard", HELP_NAV);
export const HelpArticlePage = detailInfo("Artikel bantuan", "Artikel panduan Nathara HSE.", "/help", HELP_NAV);

/* ================================ ACCOUNT (1) ============================== */
/**
 * SA-HSE-0019 §3.2 — kartu profil read-only (SSO-only). Identitas berasal dari
 * context satu `general-me` di AppShell; badge admin KOSMETIK dari useIsAdmin.
 * NOL form edit, NOL password, NOL endpoint/kolom baru, guard G1 TETAP di BE.
 */
function AccountCard(): ReactNode {
  const viewer = useHseViewerContext();
  const admin = viewer.isAdmin === true;
  return (
    <section className="card space-y-4">
      <PageHeader title="Akun" />
      <div className="hse-account-card">
        <span className="hse-account-avatar">{initials(viewer.name, viewer.email)}</span>
        <div className="min-w-0">
          <p className="hse-account-name">{viewer.name || "Pengguna"}</p>
          <p className="hse-account-email muted">{viewer.email || "—"}</p>
          <span className="dash-role-badge" data-role={admin ? "admin" : "mine"}>
            {admin ? "admin · HSE" : "Pengguna SSO"}
          </span>
        </div>
      </div>
      <p className="muted">
        Perubahan nama/email dikelola di SSO Nathara — halaman ini hanya menampilkan.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <a className="btn" href="/v1/auth/logout">Keluar</a>
        <a className="dash-back-btn" href="/dashboard">Kembali ke Beranda</a>
      </div>
    </section>
  );
}

export const AccountPage: Page = () => <AccountCard />;

/* ============================ KIOSK HISTORY (1) =========================== */
export const KioskHistoryPage = info(
  "Riwayat kiosk",
  "Riwayat kiosk tidak tersedia: akses kiosk non-SSO tetap fail-closed.",
  "/dashboard",
  undefined,
  <ClosedNotice>Masuk dengan SSO admin/HSE untuk mengakses modul HSE.</ClosedNotice>,
);
