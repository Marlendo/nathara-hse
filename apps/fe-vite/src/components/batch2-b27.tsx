/**
 * B2-7 — 82 halaman sisa (apps 12, assistant 2, insights 5, admin 37,
 * platform 15, notifications 2, feed 1, tools 4, help 2, account 1,
 * kiosk-history 1). URL code-based IDENTIK dengan page Next lama
 * (`[x]` → `$x`, group `(app)` → pathless layout + <Outlet/>).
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

type Nav = { label: string; href: string };
type Page = () => ReactNode;

const APPS_NAV: Nav[] = [
  { label: "Applications", href: "/apps" },
  { label: "Responses", href: "/apps/responses" },
  { label: "Sessions", href: "/apps/sessions" },
  { label: "Transcripts", href: "/apps/transcripts" },
];
const INSIGHT_NAV: Nav[] = [
  { label: "Insights", href: "/insights" },
  { label: "Library", href: "/insights/library" },
];
const ADMIN_NAV: Nav[] = [
  { label: "Overview", href: "/admin" },
  { label: "Users", href: "/admin/users" },
  { label: "Roles", href: "/admin/roles" },
  { label: "API keys", href: "/admin/api-keys" },
  { label: "Audit", href: "/admin/audit" },
  { label: "Integrations", href: "/admin/integrations" },
  { label: "Notifications", href: "/admin/notifications" },
  { label: "Email", href: "/admin/email" },
  { label: "SMS", href: "/admin/sms" },
  { label: "Data sources", href: "/admin/data-sources" },
  { label: "PDF templates", href: "/admin/pdf-templates" },
  { label: "Printing", href: "/admin/printing" },
  { label: "Navigation", href: "/admin/navigation" },
  { label: "Export", href: "/admin/export" },
  { label: "Walkthroughs", href: "/admin/walkthroughs" },
  { label: "Assistant log", href: "/admin/assistant-log" },
  { label: "AI", href: "/admin/ai" },
  { label: "Settings", href: "/admin/settings" },
];
const PLATFORM_NAV: Nav[] = [
  { label: "Overview", href: "/platform" },
  { label: "Tenants", href: "/platform/tenants" },
  { label: "Users", href: "/platform/users" },
  { label: "Database", href: "/platform/database" },
  { label: "Email", href: "/platform/email" },
  { label: "SMS", href: "/platform/sms" },
  { label: "Feedback", href: "/platform/feedback" },
  { label: "AI", href: "/platform/ai" },
];
const NOTIFICATION_NAV: Nav[] = [
  { label: "Notifications", href: "/notifications" },
  { label: "Preferences", href: "/notifications/preferences" },
];
const TOOLS_NAV: Nav[] = [
  { label: "Tools", href: "/tools" },
  { label: "Safe distance", href: "/tools/safe-distance" },
];
const HELP_NAV: Nav[] = [{ label: "Help", href: "/help" }];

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
  return <p role="status" className="muted">{children}</p>;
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
export const AppsPage = info("Applications", "Aplikasi dan formulir bawaan Nathara HSE.", "/dashboard", APPS_NAV);
export const AppsResponsesPage = info(
  "Form responses",
  "Tanggapan formulir. Unduhan CSV tersedia via endpoint BE same-origin.",
  "/apps",
  APPS_NAV,
  <ListExport basePath="/apps/responses" />,
);
export const AppResponseDetailPage = detailInfo(
  "Form response",
  "Detail tanggapan formulir. Cetak PDF tersedia via endpoint BE same-origin.",
  "/apps/responses",
  APPS_NAV,
  <ParamExport basePath="/apps/responses" />,
);
export const AppSessionsPage = info("App sessions", "Sesi pengisian formulir dan status sinkronisasinya.", "/apps", APPS_NAV);
export const AppTemplateDetailPage = detailInfo("Form template", "Template formulir dan pengaturan aksesnya.", "/apps", APPS_NAV);
export const AppTemplateDesignerPage = aiInfo("Form designer", "Desainer formulir. Bantuan AI dinonaktifkan pada batch ini.", "/apps", APPS_NAV);
export const AppTemplateFillPage = aiInfo("Guided fill", "Pengisian terbimbing. AI dan draft-save berstatus fail-closed.", "/apps", APPS_NAV);
export const AppTemplateFlowsPage = detailInfo("Form flows", "Alur otomasi formulir.", "/apps", APPS_NAV);
export const AppTemplateRecordsPage = detailInfo("Form records", "Rekam data hasil formulir template ini.", "/apps", APPS_NAV);
export const AppTemplateNewPage = info("New form template", "Pembuatan template dikelola oleh admin HSE.", "/apps", APPS_NAV);
export const AppTranscriptsPage = info("Transcripts", "Transkrip percakapan aplikasi.", "/apps", APPS_NAV);
export const AppTranscriptDetailPage = detailInfo("Transcript", "Riwayat transkrip per orang.", "/apps/transcripts", APPS_NAV);

/* ============================== ASSISTANT (2) ============================== */
export const AssistantPage = aiInfo(
  "Assistant",
  "Asisten Nathara HSE. Layanan AI tidak aktif — endpoint /v1/assistant/chat menjawab 503.",
  "/dashboard",
);
export const AssistantConversationPage = aiInfo(
  "Assistant conversation",
  "Riwayat percakapan asisten. Pembuatan giliran baru dinonaktifkan.",
  "/assistant",
);

/* ============================== INSIGHTS (5) =============================== */
export const InsightsPage = aiInfo("Insights", "Kartu insight otomatis belum tersedia sampai batch AI disetujui.", "/dashboard", INSIGHT_NAV);
export const InsightCardDetailPage = detailInfo("Insight card", "Detail kartu insight.", "/insights", INSIGHT_NAV);
export const InsightCardEditPage = detailInfo("Edit insight card", "Perubahan kartu insight dikelola oleh admin HSE.", "/insights", INSIGHT_NAV);
export const InsightCardNewPage = info("New insight card", "Pembuatan kartu insight dinonaktifkan bersama gate AI.", "/insights", INSIGHT_NAV);
export const InsightsLibraryPage = info("Insights library", "Pustaka kartu insight Nathara HSE.", "/insights", INSIGHT_NAV);

/* =============================== ADMIN (37) ================================ */
export const AdminPage = info("Administration", "Pengelolaan pengguna, peran, integrasi, dan pengaturan Nathara HSE.", "/dashboard", ADMIN_NAV);
export const AdminAiPage = aiInfo("AI settings", "Konfigurasi AI tidak aktif — diperlukan persetujuan PM/SA.", "/admin", ADMIN_NAV);
export const AdminAiUsagePage = aiInfo("AI usage", "Pemakaian AI tidak tersedia pada batch ini.", "/admin/ai", ADMIN_NAV);
export const AdminApiKeysPage = info("API keys", "Kunci API untuk integrasi. Kunci hanya dikelola di server.", "/admin", ADMIN_NAV);
export const AdminApiKeyDetailPage = detailInfo("API key", "Detail kunci API (nilai kunci tidak pernah ditampilkan).", "/admin/api-keys", ADMIN_NAV);
export const AdminAssistantLogPage = aiInfo("Assistant log", "Log asisten tidak tersedia sampai gate AI dibuka.", "/admin", ADMIN_NAV);
export const AdminAuditPage = info("Audit", "Jejak audit keamanan dan aktivitas HSE.", "/admin", ADMIN_NAV);
export const AdminDataSourcesPage = info("Data sources", "Sumber data yang dipakai modul HSE.", "/admin", ADMIN_NAV);
export const AdminDataSourceDetailPage = detailInfo("Data source", "Konfigurasi sumber data.", "/admin/data-sources", ADMIN_NAV);
export const AdminEmailPage = info("Email", "Pengaturan pengiriman email notifikasi.", "/admin", ADMIN_NAV);
export const AdminEmailLogPage = info("Email log", "Riwayat pengiriman email.", "/admin", ADMIN_NAV);
export const AdminEmailLogDetailPage = detailInfo("Email log", "Detail pengiriman email.", "/admin/email-log", ADMIN_NAV);
export const AdminEmailTemplatesPage = info("Email templates", "Templat email Nathara HSE.", "/admin", ADMIN_NAV);
export const AdminEmailTemplateDetailPage = detailInfo("Email template", "Detail templat email.", "/admin/email-templates", ADMIN_NAV);
export const AdminExportPage = info("Export", "Pengaturan ekspor PDF/CSV (diproses BE).", "/admin", ADMIN_NAV);
export const AdminIntegrationsPage = info("Integrations", "Integrasi eksternal Nathara HSE.", "/admin", ADMIN_NAV);
export const AdminIntegrationDetailPage = detailInfo("Integration", "Detail integrasi.", "/admin/integrations", ADMIN_NAV);
export const AdminIntegrationRunDetailPage = detailInfo("Integration run", "Detail eksekusi integrasi.", "/admin/integrations", ADMIN_NAV);
export const AdminIntegrationTrackersPage = detailInfo("Integration trackers", "Pelacak integrasi.", "/admin/integrations", ADMIN_NAV);
export const AdminIntegrationTrackerDetailPage = detailInfo("Integration tracker", "Detail pelacak integrasi.", "/admin/integrations", ADMIN_NAV);
export const AdminOutboundIntegrationDetailPage = detailInfo("Outbound integration", "Detail integrasi keluar.", "/admin/integrations", ADMIN_NAV);
export const AdminNavigationPage = info("Navigation", "Susunan navigasi aplikasi Nathara HSE.", "/admin", ADMIN_NAV);
export const AdminNotificationsPage = info("Notifications", "Pengaturan notifikasi admin.", "/admin", ADMIN_NAV);
export const AdminPdfTemplatesPage = info("PDF templates", "Templat cetak PDF (diproses BE).", "/admin", ADMIN_NAV);
export const AdminPdfTemplateDetailPage = detailInfo("PDF template", "Detail templat PDF.", "/admin/pdf-templates", ADMIN_NAV);
export const AdminPrintingPage = info("Printing", "Pengaturan pencetakan Nathara HSE.", "/admin", ADMIN_NAV);
export const AdminRolesPage = info("Roles", "Peran dan izin aplikasi.", "/admin", ADMIN_NAV);
export const AdminRoleDetailPage = detailInfo("Role", "Detail peran dan izin.", "/admin/roles", ADMIN_NAV);
export const AdminRoleNewPage = info("New role", "Pembuatan peran baru dikelola oleh admin HSE.", "/admin/roles", ADMIN_NAV);
export const AdminSettingsPage = info("Settings", "Pengaturan umum aplikasi Nathara HSE.", "/admin", ADMIN_NAV);
export const AdminSmsPage = info("SMS", "Pengaturan pengiriman SMS notifikasi.", "/admin", ADMIN_NAV);
export const AdminSmsLogPage = info("SMS log", "Riwayat pengiriman SMS.", "/admin", ADMIN_NAV);
export const AdminSmsLogDetailPage = detailInfo("SMS log", "Detail pengiriman SMS.", "/admin/sms-log", ADMIN_NAV);
export const AdminUsersPage = info("Users", "Pengguna Nathara HSE (provision via SSO).", "/admin", ADMIN_NAV);
export const AdminUserDetailPage = detailInfo("User", "Detail pengguna dan aksesnya.", "/admin/users", ADMIN_NAV);
export const AdminUserInvitePage = info(
  "Invite user",
  "Undangan lama non-SSO dinonaktifkan. Pengguna baru dibuat otomatis saat login SSO.",
  "/admin/users",
  ADMIN_NAV,
  <ClosedNotice>Tidak ada undangan manual — gunakan SSO Nathara.</ClosedNotice>,
);
export const AdminWalkthroughsPage = info("Walkthroughs", "Panduan langkah aplikasi.", "/admin", ADMIN_NAV);

/* ============================== PLATFORM (15) ============================== */
export const PlatformPage = info("Platform", "Pengelolaan tenant dan layanan platform Nathara HSE.", "/dashboard", PLATFORM_NAV);
export const PlatformAiPage = aiInfo("Platform AI", "Konfigurasi AI platform tidak aktif.", "/platform", PLATFORM_NAV);
export const PlatformDatabasePage = info("Database", "Status koneksi database pusat (lihat /v1/health).", "/platform", PLATFORM_NAV);
export const PlatformEmailPage = info("Platform email", "Layanan email platform.", "/platform", PLATFORM_NAV);
export const PlatformEmailLogPage = info("Platform email log", "Riwayat email platform.", "/platform", PLATFORM_NAV);
export const PlatformEmailLogDetailPage = detailInfo("Platform email log", "Detail email platform.", "/platform/email-log", PLATFORM_NAV);
export const PlatformFeedbackPage = aiInfo("Platform feedback", "Masukan platform berbasis AI tidak tersedia.", "/platform", PLATFORM_NAV);
export const PlatformSmsPage = info("Platform SMS", "Layanan SMS platform.", "/platform", PLATFORM_NAV);
export const PlatformSmsLogPage = info("Platform SMS log", "Riwayat SMS platform.", "/platform", PLATFORM_NAV);
export const PlatformSmsLogDetailPage = detailInfo("Platform SMS log", "Detail SMS platform.", "/platform/sms-log", PLATFORM_NAV);
export const PlatformTenantsPage = info("Tenants", "Tenant Nathara HSE.", "/platform", PLATFORM_NAV);
export const PlatformTenantNewPage = info("New tenant", "Pembuatan tenant memerlukan persetujuan admin platform.", "/platform/tenants", PLATFORM_NAV);
export const PlatformSeedTemplatesPage = info("Seed templates", "Pembibitan templat tenant.", "/platform/tenants", PLATFORM_NAV);
export const PlatformUsersPage = info("Platform users", "Pengguna lintas tenant (provision via SSO).", "/platform", PLATFORM_NAV);
export const PlatformUserDetailPage = detailInfo("Platform user", "Detail pengguna platform.", "/platform/users", PLATFORM_NAV);

/* =========================== NOTIFICATIONS (2) ============================= */
export const NotificationsPage = info("Notifications", "Notifikasi HSE untuk sesi ini.", "/dashboard", NOTIFICATION_NAV);
export const NotificationPreferencesPage = info("Notification preferences", "Preferensi notifikasi pengguna.", "/notifications", NOTIFICATION_NAV);

/* ================================ FEED (1) ================================= */
export const FeedPage = info("Feed", "Aktivitas terbaru Nathara HSE.", "/dashboard");

/* ================================ TOOLS (4) ================================ */
export const ToolsPage = info("Tools", "Alat bantu keselamatan kerja.", "/dashboard", TOOLS_NAV);
export const SafeDistancePage = info(
  "Safe distance",
  "Rekam jarak aman. Unduhan CSV tersedia via endpoint BE same-origin.",
  "/tools",
  TOOLS_NAV,
  <ListExport basePath="/tools/safe-distance" />,
);
export const SafeDistanceDetailPage = detailInfo("Safe distance record", "Detail rekam jarak aman.", "/tools/safe-distance", TOOLS_NAV);
export const SafeDistancePrintPage = detailInfo(
  "Safe distance print",
  "Cetak rekam jarak aman melalui endpoint BE same-origin.",
  "/tools/safe-distance",
  TOOLS_NAV,
  <ParamExport basePath="/tools/safe-distance" />,
);

/* ================================= HELP (2) ================================ */
export const HelpPage = info("Help", "Panduan penggunaan Nathara HSE.", "/dashboard", HELP_NAV);
export const HelpArticlePage = detailInfo("Help article", "Artikel panduan Nathara HSE.", "/help", HELP_NAV);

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
      <h1>Akun</h1>
      <div className="hse-account-card">
        <span className="hse-account-avatar">{initials(viewer.name, viewer.email)}</span>
        <div className="min-w-0">
          <p className="hse-account-name">{viewer.name || "User"}</p>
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
        <a className="dash-back-btn" href="/dashboard">Kembali ke Dashboard</a>
      </div>
    </section>
  );
}

export const AccountPage: Page = () => <AccountCard />;

/* ============================ KIOSK HISTORY (1) =========================== */
export const KioskHistoryPage = info(
  "Kiosk history",
  "Riwayat kiosk tidak tersedia: akses kiosk non-SSO tetap fail-closed.",
  "/dashboard",
  undefined,
  <ClosedNotice>Masuk dengan SSO admin/HSE untuk mengakses modul HSE.</ClosedNotice>,
);
