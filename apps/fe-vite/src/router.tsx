/**
 * Nathara HSE — routeTree CODE-BASED, SA-HSE-0011 (TANPA codegen/routeTree.gen.ts).
 *
 * Batch 1 (prioritas misi): `/`, `/login`, `/403`, `/dashboard`,
 * `/auth/callback` tipis + `/no-access`, `/maintenance` + stub fail-closed.
 * Batch 2+ (belum diport): 289 page Next lama → path URL identik
 * (`[x]`→`$x`, group `(app)`→pathless layout + <Outlet/>). Catat progress di
 * `plan/dev_hse_0011_vite_react_router.md` — JANGAN 289 sekaligus.
 *
 * Guard tipis client = terjemahan status BE; guard SEJATI (default-deny
 * `admin` + `HSE`) ada di BE Hono. Aset publik TIDAK lewat guard.
 */
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  redirect,
} from "@tanstack/react-router";
import { fetchGeneralMe, fetchMe } from "./lib/auth";
import {
  AppShell,
  CallbackPage,
  DeadUiPage,
  ForbiddenPage,
  LandingRedirect,
  LoginPage,
  MaintenancePage,
  NoAccessPage,
} from "./components/pages";
import {
  DashboardCustomizePage,
  DashboardPage,
  MyListPage,
  MyPage,
  SearchPage,
} from "./components/batch2";
// B2-2 — 32 halaman incidents + corrective-actions + hazard-assessments.
import {
  CorrectiveActionDetailPage,
  CorrectiveActionFlowsPage,
  CorrectiveActionManagePage,
  CorrectiveActionNewPage,
  CorrectiveActionPrintPage,
  CorrectiveActionsPage,
  CorrectiveAgingReportPage,
  CorrectiveByAssigneeReportPage,
  CorrectiveBySourceReportPage,
  CorrectiveOverdueReportPage,
  HazardAssessmentDetailPage,
  HazardAssessmentFlowsPage,
  HazardAssessmentHazardSetsPage,
  HazardAssessmentHazardTypesPage,
  HazardAssessmentHazardsPage,
  HazardAssessmentManagePage,
  HazardAssessmentNewPage,
  HazardAssessmentTasksPage,
  HazardAssessmentTypeDetailPage,
  HazardAssessmentTypeNewPage,
  HazardAssessmentTypesPage,
  HazardAssessmentsPage,
  HazardOwnSignaturePage,
  HazardRiskMatrixPage,
  HazardSignedVersionPage,
  IncidentClassificationsPage,
  IncidentDetailPage,
  IncidentFlowsPage,
  IncidentHoursPage,
  IncidentInjuryTypesPage,
  IncidentManagePage,
  IncidentsPage,
} from "./components/batch2-b22";
// B2-3 — 49 halaman inspections + equipment + locations (URL identik).
import {
  EquipmentAssetsFlowsPage,
  EquipmentCategoriesPage,
  EquipmentCustomFieldsPage,
  EquipmentDetailPage,
  EquipmentFlowsPage,
  EquipmentInspectionDetailPage,
  EquipmentInspectionFlowsPage,
  EquipmentInspectionNewPage,
  EquipmentInspectionTypeDetailPage,
  EquipmentInspectionTypesPage,
  EquipmentInspectionsPage,
  EquipmentLabelDesignPage,
  EquipmentMaintenanceInspectionStatusPage,
  EquipmentMaintenancePage,
  EquipmentMaintenanceSettingsPage,
  EquipmentManagePage,
  EquipmentMapPage,
  EquipmentNewPage,
  EquipmentPage,
  EquipmentQrPageRoute,
  EquipmentScanPageRoute,
  EquipmentStationPage,
  EquipmentStationSettingsPage,
  EquipmentTypesPage,
  EquipmentVehicleLogDetailPage,
  EquipmentVehicleLogFlowsPage,
  EquipmentVehicleLogNewPage,
  EquipmentVehicleLogPage,
  EquipmentVehicleLogSettingsPage,
  EquipmentVehicleLogSummaryPage,
  EquipmentWorkOrderDetailPage,
  EquipmentWorkOrderNewPage,
  EquipmentWorkOrdersPage,
  InspectionBankDetailPage,
  InspectionBanksPage,
  InspectionFlowsPage,
  InspectionManagePage,
  InspectionRecordDetailPage,
  InspectionRecordNewPage,
  InspectionRecordsPage,
  InspectionTypeDetailPage,
  InspectionTypesPage,
  InspectionsPage,
  LocationCustomFieldsPage,
  LocationDetailPage,
  LocationManagePage,
  LocationNewPage,
  LocationUnitsPage,
  LocationsPage,
} from "./components/batch2-b23";
// B2-4 — 60 halaman people (17) + training (30) + ppe (13), URL identik.
import {
  PeoplePage,
  PersonDetailPage,
  PersonNewPage,
  PeopleBadgeDesignPage,
  PeopleCrewsPage,
  PeopleCustomFieldsPage,
  PeopleDepartmentsPage,
  PeopleGroupsPage,
  PeopleGroupDetailPage,
  PeopleManagePage,
  PeopleOrgChartPage,
  PeopleTitlesPage,
  PeopleTitleDetailPage,
  PeopleTitlePdfPage,
  PeopleTitleTasksPage,
  PeopleTitleNewPage,
  PeopleTradesPage,
  TrainingPage,
  TrainingRecordsPage,
  TrainingRecordDetailPage,
  TrainingAssessmentsPage,
  TrainingAssessmentDetailPage,
  TrainingAssessmentCertificatePage,
  TrainingAssessmentTypesPage,
  TrainingAssessmentTypeDetailPage,
  TrainingAuthoritiesPage,
  TrainingAuthorityDetailPage,
  TrainingClassesPage,
  TrainingClassDetailPage,
  TrainingClassCalendarPage,
  TrainingClassFlowsPage,
  TrainingCoursesPage,
  TrainingCourseDetailPage,
  TrainingCourseCompletionsPage,
  TrainingCourseEvaluationsPage,
  TrainingCoursePresentPage,
  TrainingCredentialDesignsPage,
  TrainingFlowsPage,
  TrainingLearnPage,
  TrainingLearnCoursePage,
  TrainingLibraryPage,
  TrainingLibraryDetailPage,
  TrainingManagePage,
  TrainingSkillsPage,
  TrainingSkillDetailPage,
  TrainingSkillTypesPage,
  TrainingSkillTypeDetailPage,
  PpePage,
  PpeNewPage,
  PpeDetailPage,
  PpeBanksPage,
  PpeBankDetailPage,
  PpeCustomFieldsPage,
  PpeFlowsPage,
  PpeInspectionsPage,
  PpeIssuePage,
  PpeManagePage,
  PpeTypesPage,
  PpeTypeDetailPage,
  PpeTypeNewPage,
} from "./components/batch2-b24";
// B2-5 — 42 halaman documents (16) + compliance (8) + journals (6) + reports (12).
import {
  DocumentsPage,
  DocumentManagePage,
  DocumentDetailPage,
  DocumentEditorPage,
  DocumentReadPage,
  DocumentSignOffPage,
  DocumentVersionChangesPage,
  DocumentBooksPage,
  DocumentBookDetailPage,
  DocumentCategoriesPage,
  DocumentFlowsPage,
  DocumentManagementReviewsPage,
  DocumentManagementReviewDetailPage,
  DocumentManagementReviewFlowsPage,
  DocumentSignOffSessionPage,
  DocumentTypesPage,
  CompliancePage,
  ComplianceObligationsPage,
  ComplianceAgingPage,
  ComplianceExpiringPage,
  ComplianceByPersonPage,
  ComplianceMinePage,
  ComplianceObligationDetailPage,
  ComplianceObligationHistoryPage,
  JournalsPage,
  JournalRecordsPage,
  JournalManagePage,
  JournalDetailPage,
  JournalTagsPage,
  JournalFlowsPage,
  ReportsPage,
  ReportDefinitionsPage,
  ReportDefinitionNewPage,
  ReportDefinitionDetailPage,
  ReportDefinitionEditPage,
  ReportSchedulesPage,
  ReportScheduleDetailPage,
  ReportScheduleRunDetailPage,
  ReportBriefsPage,
  ReportBriefDetailPage,
  ReportBriefNewPage,
  ReportBriefRunDetailPage,
} from "./components/batch2-b25";
// B2-7 — 82 halaman sisa (URL identik), AI-gate OFF + guard admin ganda.
import {
  AccountPage,
  AdminAiPage,
  AdminAiUsagePage,
  AdminApiKeyDetailPage,
  AdminApiKeysPage,
  AdminAssistantLogPage,
  AdminAuditPage,
  AdminDataSourcesPage,
  AdminDataSourceDetailPage,
  AdminEmailPage,
  AdminEmailLogPage,
  AdminEmailLogDetailPage,
  AdminEmailTemplatesPage,
  AdminEmailTemplateDetailPage,
  AdminExportPage,
  AdminIntegrationsPage,
  AdminIntegrationDetailPage,
  AdminIntegrationRunDetailPage,
  AdminIntegrationTrackersPage,
  AdminIntegrationTrackerDetailPage,
  AdminOutboundIntegrationDetailPage,
  AdminNavigationPage,
  AdminNotificationsPage,
  AdminPage,
  AdminPdfTemplatesPage,
  AdminPdfTemplateDetailPage,
  AdminPrintingPage,
  AdminRolesPage,
  AdminRoleDetailPage,
  AdminRoleNewPage,
  AdminSettingsPage,
  AdminSmsPage,
  AdminSmsLogPage,
  AdminSmsLogDetailPage,
  AdminUsersPage,
  AdminUserDetailPage,
  AdminUserInvitePage,
  AdminWalkthroughsPage,
  AppResponseDetailPage,
  AppsPage,
  AppsResponsesPage,
  AppSessionsPage,
  AppTemplateDetailPage,
  AppTemplateDesignerPage,
  AppTemplateFillPage,
  AppTemplateFlowsPage,
  AppTemplateRecordsPage,
  AppTemplateNewPage,
  AppTranscriptsPage,
  AppTranscriptDetailPage,
  AssistantPage,
  AssistantConversationPage,
  FeedPage,
  HelpPage,
  HelpArticlePage,
  InsightCardDetailPage,
  InsightCardEditPage,
  InsightCardNewPage,
  InsightsPage,
  InsightsLibraryPage,
  KioskHistoryPage,
  NotificationPreferencesPage,
  NotificationsPage,
  PlatformPage,
  PlatformAiPage,
  PlatformDatabasePage,
  PlatformEmailPage,
  PlatformEmailLogPage,
  PlatformEmailLogDetailPage,
  PlatformFeedbackPage,
  PlatformSmsPage,
  PlatformSmsLogPage,
  PlatformSmsLogDetailPage,
  PlatformTenantsPage,
  PlatformTenantNewPage,
  PlatformSeedTemplatesPage,
  PlatformUsersPage,
  PlatformUserDetailPage,
  SafeDistancePage,
  SafeDistanceDetailPage,
  SafeDistancePrintPage,
  ToolsPage,
} from "./components/batch2-b27";
// B2-8 — viewer WOPI tipis + stub fail-closed invite/verify/kiosk.
import { FailClosedPage, WopiViewerPage } from "./components/batch2-b28";

async function requireSsoSession(): Promise<void> {
  const { status } = await fetchMe();
  if (status === 200) return;
  const next = window.location.pathname + window.location.search;
  if (status === 401) {
    throw redirect({ href: `/login?next=${encodeURIComponent(next)}` });
  }
  if (status === 403) throw redirect({ href: "/403" });
  if (status === 503) throw redirect({ href: "/maintenance" });
  throw redirect({ href: "/login?error=sso-failed" });
}

/**
 * SA-HSE-0016 — G1: `general-me` 200 untuk SETIAP user SSO (admin atau non-HSE).
 * FE hanya menerjemahkan status: 401→login?next=, 403→/403?reason=, 503→maintenance.
 * Peran TIDAK diperiksa di sini; A1 tetap memakai `requireSsoSession`.
 */
async function requireGeneralSession(): Promise<void> {
  const { status, me, reason } = await fetchGeneralMe();
  if (status === 200 && me) return;
  const next = window.location.pathname + window.location.search;
  if (status === 401 || status === 0) {
    throw redirect({ href: `/login?next=${encodeURIComponent(next)}` });
  }
  if (status === 403) {
    throw redirect({ href: reason ? `/403?reason=${reason}` : "/403" });
  }
  if (status === 503) throw redirect({ href: "/maintenance" });
  throw redirect({ href: "/login?error=sso-failed" });
}

/** `/search` + `/feed` dibuka HANYA dengan `?scope=mine` (R2). */
async function requireMineScope(): Promise<void> {
  const url = new URL(window.location.href);
  if (url.searchParams.get("scope") === "mine") return;
  url.searchParams.set("scope", "mine");
  throw redirect({ href: `${url.pathname}${url.search}` });
}

const rootRoute = createRootRoute({
  component: () => <Outlet />,
  notFoundComponent: () => (
    <section className="page">
      <div className="card">
        <h1>Halaman tidak ditemukan</h1>
        <p className="muted">Periksa alamat, atau kembali ke Nathara HSE.</p>
      </div>
    </section>
  ),
});

/* ---------------- Publik (Batch 1) ---------------- */
const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  component: LandingRedirect,
});
const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  component: LoginPage,
});
const callbackRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/auth/callback",
  component: CallbackPage,
});
const forbiddenRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/403",
  component: ForbiddenPage,
});
const noAccessRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/no-access",
  component: NoAccessPage,
});
const maintenanceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/maintenance",
  component: MaintenancePage,
});

/* ---------------- Stub fail-closed (non-SSO warisan) ---------------- */
const dead = (path: string) =>
  createRoute({
    getParentRoute: () => rootRoute,
    path,
    component: DeadUiPage,
  });
const closed = (path: string, title: string, description: string) =>
  createRoute({
    getParentRoute: () => rootRoute,
    path,
    component: () => <FailClosedPage title={title} description={description} />,
  });
const ssoLinkRoute = dead("/sso/link");
const authContinueRoute = dead("/auth/continue");
const INVITE_CLOSED = "Undangan tidak tersedia. Semua akses Nathara HSE memakai SSO.";
const VERIFY_CLOSED = "Verifikasi publik tidak tersedia. Semua akses Nathara HSE memakai SSO.";
const KIOSK_CLOSED = "Kiosk tidak tersedia. Semua akses Nathara HSE memakai SSO.";
const inviteAcceptRoute = closed("/invite/accept", "Undangan tidak tersedia", INVITE_CLOSED);
const inviteStatusRoute = closed("/invite/status", "Undangan tidak tersedia", INVITE_CLOSED);
const inviteGrantRoute = closed("/invite/$grant", "Undangan tidak tersedia", INVITE_CLOSED);
const verifyRoute = closed("/verify", "Verifikasi tidak tersedia", VERIFY_CLOSED);
const verifyPersonRoute = closed("/verify/person", "Verifikasi tidak tersedia", VERIFY_CLOSED);
const verifyCodeRoute = closed("/verify/$code", "Verifikasi tidak tersedia", VERIFY_CLOSED);
const kioskRoute = closed("/kiosk", "Kiosk tidak tersedia", KIOSK_CLOSED);
const equipmentKioskRoute = closed("/equipment-kiosk", "Kiosk tidak tersedia", KIOSK_CLOSED);
const wopiRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/wopi/files/$fileId",
  component: WopiViewerPage,
});

/* ---------------- (app)/* — pathless layout + guard ---------------- */
const appLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: "_app",
  beforeLoad: requireSsoSession,
  component: AppShell,
});

/**
 * B2-7 — guard ganda FE untuk admin/platform. Guard SEJATI tetap BE Hono
 * (`/v1/*` default-deny `admin` + `HSE`); FE hanya menerjemahkan `/v1/auth/me`
 * menjadi redirect 403 (BUKAN keputusan otorisasi).
 */
async function requireAdminHseSession(): Promise<void> {
  const { status, me } = await fetchMe();
  if (status === 200 && me) {
    if (me.user.role === "admin" && me.user.scope === "HSE") return;
    throw redirect({ href: "/403" });
  }
  const next = window.location.pathname + window.location.search;
  if (status === 401) throw redirect({ href: `/login?next=${encodeURIComponent(next)}` });
  if (status === 403) throw redirect({ href: "/403" });
  if (status === 503) throw redirect({ href: "/maintenance" });
  throw redirect({ href: "/login?error=sso-failed" });
}

const adminLayout = createRoute({
  getParentRoute: () => appLayout,
  id: "_admin",
  beforeLoad: requireAdminHseSession,
  component: () => <Outlet />,
});

/**
 * SA-HSE-0016 — layout umum G1. SATU sumber kebenaran guard: rute §(a)
 * berpindah ke sini; appLayout/adminLayout TETAP A1 untuk sisanya.
 */
const generalLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: "_general",
  beforeLoad: requireGeneralSession,
  component: AppShell,
});

const dashboardRoute = createRoute({
  getParentRoute: () => generalLayout,
  path: "/dashboard",
  component: DashboardPage,
});
const dashboardCustomizeRoute = createRoute({
  getParentRoute: () => generalLayout,
  path: "/dashboard/customize",
  component: DashboardCustomizePage,
});
const searchRoute = createRoute({
  getParentRoute: () => generalLayout,
  beforeLoad: requireMineScope,
  path: "/search",
  component: SearchPage,
});
const myRoute = createRoute({
  getParentRoute: () => generalLayout,
  path: "/my",
  component: MyPage,
});
const myChild = (path: string, key: keyof typeof MY_LIST_PATHS) =>
  createRoute({
    getParentRoute: () => generalLayout,
    path,
    component: () => <MyListPage path={MY_LIST_PATHS[key]} />,
  });
const MY_LIST_PATHS = {
  tasks: "/my/tasks",
  incidents: "/my/incidents",
  inProgress: "/my/in-progress",
  history: "/my/history",
  notifications: "/my/notifications",
  training: "/my/training",
  wallet: "/my/wallet",
  assessments: "/my/hazard-assessments",
  inspections: "/my/inspections",
} as const;
const myTasksRoute = myChild("/my/tasks", "tasks");
const myIncidentsRoute = myChild("/my/incidents", "incidents");
const myInProgressRoute = myChild("/my/in-progress", "inProgress");
const myHistoryRoute = myChild("/my/history", "history");
const myNotificationsRoute = myChild("/my/notifications", "notifications");
const myTrainingRoute = myChild("/my/training", "training");
const myWalletRoute = myChild("/my/wallet", "wallet");
const myAssessmentsRoute = myChild("/my/hazard-assessments", "assessments");
const myInspectionsRoute = myChild("/my/inspections", "inspections");

/* ---------------- B2-2 — incidents (7 rute, URL identik) ---------------- */
const incidentsRoute = createRoute({ getParentRoute: () => appLayout, path: "/incidents", component: IncidentsPage });
const incidentDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/incidents/$id", component: IncidentDetailPage });
const incidentClassificationsRoute = createRoute({ getParentRoute: () => appLayout, path: "/incidents/classifications", component: IncidentClassificationsPage });
const incidentInjuryTypesRoute = createRoute({ getParentRoute: () => appLayout, path: "/incidents/injury-types", component: IncidentInjuryTypesPage });
const incidentHoursRoute = createRoute({ getParentRoute: () => appLayout, path: "/incidents/hours", component: IncidentHoursPage });
const incidentFlowsRoute = createRoute({ getParentRoute: () => appLayout, path: "/incidents/flows", component: IncidentFlowsPage });
const incidentManageRoute = createRoute({ getParentRoute: () => appLayout, path: "/incidents/manage", component: IncidentManagePage });

/* ---------------- B2-2 — corrective-actions (10 rute) ---------------- */
const correctiveActionsRoute = createRoute({ getParentRoute: () => appLayout, path: "/corrective-actions", component: CorrectiveActionsPage });
const correctiveActionDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/corrective-actions/$id", component: CorrectiveActionDetailPage });
const correctiveActionPrintRoute = createRoute({ getParentRoute: () => appLayout, path: "/corrective-actions/$id/print", component: CorrectiveActionPrintPage });
const correctiveActionNewRoute = createRoute({ getParentRoute: () => appLayout, path: "/corrective-actions/new", component: CorrectiveActionNewPage });
const correctiveActionFlowsRoute = createRoute({ getParentRoute: () => appLayout, path: "/corrective-actions/flows", component: CorrectiveActionFlowsPage });
const correctiveActionManageRoute = createRoute({ getParentRoute: () => appLayout, path: "/corrective-actions/manage", component: CorrectiveActionManagePage });
const correctiveAgingReportRoute = createRoute({ getParentRoute: () => appLayout, path: "/corrective-actions/reports/aging", component: CorrectiveAgingReportPage });
const correctiveByAssigneeReportRoute = createRoute({ getParentRoute: () => appLayout, path: "/corrective-actions/reports/by-assignee", component: CorrectiveByAssigneeReportPage });
const correctiveBySourceReportRoute = createRoute({ getParentRoute: () => appLayout, path: "/corrective-actions/reports/by-source", component: CorrectiveBySourceReportPage });
const correctiveOverdueReportRoute = createRoute({ getParentRoute: () => appLayout, path: "/corrective-actions/reports/overdue", component: CorrectiveOverdueReportPage });

/* ---------------- B2-2 — hazard-assessments (15 rute) ---------------- */
const hazardAssessmentsRoute = createRoute({ getParentRoute: () => appLayout, path: "/hazard-assessments", component: HazardAssessmentsPage });
const hazardAssessmentDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/hazard-assessments/$id", component: HazardAssessmentDetailPage });
const hazardSignedVersionRoute = createRoute({ getParentRoute: () => appLayout, path: "/hazard-assessments/$id/signing/$revision", component: HazardSignedVersionPage });
const hazardOwnSignatureRoute = createRoute({ getParentRoute: () => appLayout, path: "/hazard-assessments/sign/$signatureId", component: HazardOwnSignaturePage });
const hazardAssessmentNewRoute = createRoute({ getParentRoute: () => appLayout, path: "/hazard-assessments/new", component: HazardAssessmentNewPage });
const hazardAssessmentFlowsRoute = createRoute({ getParentRoute: () => appLayout, path: "/hazard-assessments/flows", component: HazardAssessmentFlowsPage });
const hazardAssessmentManageRoute = createRoute({ getParentRoute: () => appLayout, path: "/hazard-assessments/manage", component: HazardAssessmentManagePage });
const hazardAssessmentHazardsRoute = createRoute({ getParentRoute: () => appLayout, path: "/hazard-assessments/hazards", component: HazardAssessmentHazardsPage });
const hazardAssessmentHazardSetsRoute = createRoute({ getParentRoute: () => appLayout, path: "/hazard-assessments/hazards/sets", component: HazardAssessmentHazardSetsPage });
const hazardAssessmentHazardTypesRoute = createRoute({ getParentRoute: () => appLayout, path: "/hazard-assessments/hazards/types", component: HazardAssessmentHazardTypesPage });
const hazardAssessmentTasksRoute = createRoute({ getParentRoute: () => appLayout, path: "/hazard-assessments/tasks", component: HazardAssessmentTasksPage });
const hazardAssessmentTypesRoute = createRoute({ getParentRoute: () => appLayout, path: "/hazard-assessments/types", component: HazardAssessmentTypesPage });
const hazardAssessmentTypeDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/hazard-assessments/types/$id", component: HazardAssessmentTypeDetailPage });
const hazardAssessmentTypeNewRoute = createRoute({ getParentRoute: () => appLayout, path: "/hazard-assessments/types/new", component: HazardAssessmentTypeNewPage });
const hazardRiskMatrixRoute = createRoute({ getParentRoute: () => appLayout, path: "/hazard-assessments/risk-matrix", component: HazardRiskMatrixPage });

/* ---------------- B2-3 — inspections (10 rute, URL identik) ---------------- */
const inspectionsRoute = createRoute({ getParentRoute: () => appLayout, path: "/inspections", component: InspectionsPage });
const inspectionRecordsRoute = createRoute({ getParentRoute: () => appLayout, path: "/inspections/records", component: InspectionRecordsPage });
const inspectionRecordNewRoute = createRoute({ getParentRoute: () => appLayout, path: "/inspections/records/new", component: InspectionRecordNewPage });
const inspectionRecordDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/inspections/records/$id", component: InspectionRecordDetailPage });
const inspectionTypesRoute = createRoute({ getParentRoute: () => appLayout, path: "/inspections/types", component: InspectionTypesPage });
const inspectionTypeDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/inspections/types/$id", component: InspectionTypeDetailPage });
const inspectionBanksRoute = createRoute({ getParentRoute: () => appLayout, path: "/inspections/banks", component: InspectionBanksPage });
const inspectionBankDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/inspections/banks/$id", component: InspectionBankDetailPage });
const inspectionFlowsRoute = createRoute({ getParentRoute: () => appLayout, path: "/inspections/flows", component: InspectionFlowsPage });
const inspectionManageRoute = createRoute({ getParentRoute: () => appLayout, path: "/inspections/manage", component: InspectionManagePage });

/* ---------------- B2-3 — equipment (33 rute, URL identik) ------------------ */
const equipmentRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment", component: EquipmentPage });
const equipmentNewRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/new", component: EquipmentNewPage });
const equipmentDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/$id", component: EquipmentDetailPage });
const equipmentQrRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/$id/qr", component: EquipmentQrPageRoute });
const equipmentLabelDesignRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/labels/design", component: EquipmentLabelDesignPage });
const equipmentScanRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/scan/$qrToken", component: EquipmentScanPageRoute });
const equipmentTypesRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/types", component: EquipmentTypesPage });
const equipmentCategoriesRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/categories", component: EquipmentCategoriesPage });
const equipmentCustomFieldsRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/custom-fields", component: EquipmentCustomFieldsPage });
const equipmentFlowsRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/flows", component: EquipmentFlowsPage });
const equipmentManageRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/manage", component: EquipmentManagePage });
const equipmentMapRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/map", component: EquipmentMapPage });
const equipmentStationRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/station", component: EquipmentStationPage });
const equipmentStationSettingsRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/station/settings", component: EquipmentStationSettingsPage });
const equipmentInspectionTypesRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/inspection-types", component: EquipmentInspectionTypesPage });
const equipmentInspectionTypeDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/inspection-types/$id", component: EquipmentInspectionTypeDetailPage });
const equipmentInspectionsRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/inspections", component: EquipmentInspectionsPage });
const equipmentInspectionNewRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/inspections/new", component: EquipmentInspectionNewPage });
const equipmentInspectionDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/inspections/$id", component: EquipmentInspectionDetailPage });
const equipmentInspectionFlowsRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/inspections/flows", component: EquipmentInspectionFlowsPage });
const equipmentMaintenanceRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/maintenance", component: EquipmentMaintenancePage });
const equipmentMaintenanceInspectionStatusRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/maintenance/inspection-status", component: EquipmentMaintenanceInspectionStatusPage });
const equipmentMaintenanceSettingsRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/maintenance/settings", component: EquipmentMaintenanceSettingsPage });
const equipmentAssetsFlowsRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/assets/flows", component: EquipmentAssetsFlowsPage });
const equipmentVehicleLogRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/vehicle-log", component: EquipmentVehicleLogPage });
const equipmentVehicleLogNewRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/vehicle-log/new", component: EquipmentVehicleLogNewPage });
const equipmentVehicleLogDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/vehicle-log/$id", component: EquipmentVehicleLogDetailPage });
const equipmentVehicleLogFlowsRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/vehicle-log/flows", component: EquipmentVehicleLogFlowsPage });
const equipmentVehicleLogSettingsRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/vehicle-log/settings", component: EquipmentVehicleLogSettingsPage });
const equipmentVehicleLogSummaryRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/vehicle-log/summary", component: EquipmentVehicleLogSummaryPage });
const equipmentWorkOrdersRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/work-orders", component: EquipmentWorkOrdersPage });
const equipmentWorkOrderNewRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/work-orders/new", component: EquipmentWorkOrderNewPage });
const equipmentWorkOrderDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/equipment/work-orders/$id", component: EquipmentWorkOrderDetailPage });

/* ---------------- B2-3 — locations (6 rute, URL identik) ------------------- */
const locationsRoute = createRoute({ getParentRoute: () => appLayout, path: "/locations", component: LocationsPage });
const locationDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/locations/$id", component: LocationDetailPage });
const locationNewRoute = createRoute({ getParentRoute: () => appLayout, path: "/locations/new", component: LocationNewPage });
const locationUnitsRoute = createRoute({ getParentRoute: () => appLayout, path: "/locations/units", component: LocationUnitsPage });
const locationCustomFieldsRoute = createRoute({ getParentRoute: () => appLayout, path: "/locations/custom-fields", component: LocationCustomFieldsPage });
const locationManageRoute = createRoute({ getParentRoute: () => appLayout, path: "/locations/manage", component: LocationManagePage });

/* ---------------- B2-4 — people (17 rute, URL identik) -------------------- */
const peopleRoute = createRoute({ getParentRoute: () => appLayout, path: "/people", component: PeoplePage });
const personDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/people/$id", component: PersonDetailPage });
const personNewRoute = createRoute({ getParentRoute: () => appLayout, path: "/people/new", component: PersonNewPage });
const peopleBadgeDesignRoute = createRoute({ getParentRoute: () => appLayout, path: "/people/badges/design", component: PeopleBadgeDesignPage });
const peopleCrewsRoute = createRoute({ getParentRoute: () => appLayout, path: "/people/crews", component: PeopleCrewsPage });
const peopleCustomFieldsRoute = createRoute({ getParentRoute: () => appLayout, path: "/people/custom-fields", component: PeopleCustomFieldsPage });
const peopleDepartmentsRoute = createRoute({ getParentRoute: () => appLayout, path: "/people/departments", component: PeopleDepartmentsPage });
const peopleGroupsRoute = createRoute({ getParentRoute: () => appLayout, path: "/people/groups", component: PeopleGroupsPage });
const peopleGroupDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/people/groups/$id", component: PeopleGroupDetailPage });
const peopleManageRoute = createRoute({ getParentRoute: () => appLayout, path: "/people/manage", component: PeopleManagePage });
const peopleOrgChartRoute = createRoute({ getParentRoute: () => appLayout, path: "/people/org-chart", component: PeopleOrgChartPage });
const peopleTitlesRoute = createRoute({ getParentRoute: () => appLayout, path: "/people/titles", component: PeopleTitlesPage });
const peopleTitleDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/people/titles/$id", component: PeopleTitleDetailPage });
const peopleTitlePdfRoute = createRoute({ getParentRoute: () => appLayout, path: "/people/titles/$id/pdf", component: PeopleTitlePdfPage });
const peopleTitleTasksRoute = createRoute({ getParentRoute: () => appLayout, path: "/people/titles/$id/tasks", component: PeopleTitleTasksPage });
const peopleTitleNewRoute = createRoute({ getParentRoute: () => appLayout, path: "/people/titles/new", component: PeopleTitleNewPage });
const peopleTradesRoute = createRoute({ getParentRoute: () => appLayout, path: "/people/trades", component: PeopleTradesPage });

/* ---------------- B2-4 — training (30 rute, URL identik) ------------------ */
const trainingRoute = createRoute({ getParentRoute: () => appLayout, path: "/training", component: TrainingPage });
const trainingAssessmentsRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/assessments", component: TrainingAssessmentsPage });
const trainingAssessmentDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/assessments/$id", component: TrainingAssessmentDetailPage });
const trainingAssessmentCertificateRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/assessments/$id/certificate", component: TrainingAssessmentCertificatePage });
const trainingAssessmentTypesRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/assessments/types", component: TrainingAssessmentTypesPage });
const trainingAssessmentTypeDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/assessments/types/$id", component: TrainingAssessmentTypeDetailPage });
const trainingAuthoritiesRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/authorities", component: TrainingAuthoritiesPage });
const trainingAuthorityDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/authorities/$id", component: TrainingAuthorityDetailPage });
const trainingClassesRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/classes", component: TrainingClassesPage });
const trainingClassDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/classes/$id", component: TrainingClassDetailPage });
const trainingClassCalendarRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/classes/calendar", component: TrainingClassCalendarPage });
const trainingClassFlowsRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/classes/flows", component: TrainingClassFlowsPage });
const trainingCoursesRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/courses", component: TrainingCoursesPage });
const trainingCourseDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/courses/$id", component: TrainingCourseDetailPage });
const trainingCourseCompletionsRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/courses/$id/completions", component: TrainingCourseCompletionsPage });
const trainingCourseEvaluationsRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/courses/$id/evaluations", component: TrainingCourseEvaluationsPage });
const trainingCoursePresentRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/courses/$id/present", component: TrainingCoursePresentPage });
const trainingCredentialDesignsRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/credential-designs", component: TrainingCredentialDesignsPage });
const trainingFlowsRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/flows", component: TrainingFlowsPage });
const trainingLearnRoute = createRoute({ getParentRoute: () => generalLayout, path: "/training/learn", component: TrainingLearnPage });
const trainingLearnCourseRoute = createRoute({ getParentRoute: () => generalLayout, path: "/training/learn/$courseId", component: TrainingLearnCoursePage });
const trainingLibraryRoute = createRoute({ getParentRoute: () => generalLayout, path: "/training/library", component: TrainingLibraryPage });
const trainingLibraryDetailRoute = createRoute({ getParentRoute: () => generalLayout, path: "/training/library/$id", component: TrainingLibraryDetailPage });
const trainingManageRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/manage", component: TrainingManagePage });
const trainingRecordsRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/records", component: TrainingRecordsPage });
const trainingRecordDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/records/$id", component: TrainingRecordDetailPage });
const trainingSkillsRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/skills", component: TrainingSkillsPage });
const trainingSkillDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/skills/$id", component: TrainingSkillDetailPage });
const trainingSkillTypesRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/skills/types", component: TrainingSkillTypesPage });
const trainingSkillTypeDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/training/skills/types/$id", component: TrainingSkillTypeDetailPage });

/* ---------------- B2-4 — ppe (13 rute, URL identik) ----------------------- */
const ppeRoute = createRoute({ getParentRoute: () => appLayout, path: "/ppe", component: PpePage });
const ppeNewRoute = createRoute({ getParentRoute: () => appLayout, path: "/ppe/new", component: PpeNewPage });
const ppeDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/ppe/$id", component: PpeDetailPage });
const ppeBanksRoute = createRoute({ getParentRoute: () => appLayout, path: "/ppe/banks", component: PpeBanksPage });
const ppeBankDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/ppe/banks/$id", component: PpeBankDetailPage });
const ppeCustomFieldsRoute = createRoute({ getParentRoute: () => appLayout, path: "/ppe/custom-fields", component: PpeCustomFieldsPage });
const ppeFlowsRoute = createRoute({ getParentRoute: () => appLayout, path: "/ppe/flows", component: PpeFlowsPage });
const ppeInspectionsRoute = createRoute({ getParentRoute: () => appLayout, path: "/ppe/inspections", component: PpeInspectionsPage });
const ppeIssueRoute = createRoute({ getParentRoute: () => appLayout, path: "/ppe/issue", component: PpeIssuePage });
const ppeManageRoute = createRoute({ getParentRoute: () => appLayout, path: "/ppe/manage", component: PpeManagePage });
const ppeTypesRoute = createRoute({ getParentRoute: () => appLayout, path: "/ppe/types", component: PpeTypesPage });
const ppeTypeDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/ppe/types/$id", component: PpeTypeDetailPage });
const ppeTypeNewRoute = createRoute({ getParentRoute: () => appLayout, path: "/ppe/types/new", component: PpeTypeNewPage });

/* ---------------- B2-5 — documents (16 rute, URL identik) ----------------- */
const documentsRoute = createRoute({ getParentRoute: () => appLayout, path: "/documents", component: DocumentsPage });
const documentDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/documents/$id", component: DocumentDetailPage });
const documentEditorRoute = createRoute({ getParentRoute: () => appLayout, path: "/documents/$id/editor", component: DocumentEditorPage });
const documentReadRoute = createRoute({ getParentRoute: () => appLayout, path: "/documents/$id/read", component: DocumentReadPage });
const documentSignOffRoute = createRoute({ getParentRoute: () => appLayout, path: "/documents/$id/sign-off", component: DocumentSignOffPage });
const documentVersionChangesRoute = createRoute({ getParentRoute: () => appLayout, path: "/documents/$id/versions/$versionId/changes", component: DocumentVersionChangesPage });
const documentBooksRoute = createRoute({ getParentRoute: () => appLayout, path: "/documents/books", component: DocumentBooksPage });
const documentBookDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/documents/books/$id", component: DocumentBookDetailPage });
const documentCategoriesRoute = createRoute({ getParentRoute: () => appLayout, path: "/documents/categories", component: DocumentCategoriesPage });
const documentFlowsRoute = createRoute({ getParentRoute: () => appLayout, path: "/documents/flows", component: DocumentFlowsPage });
const documentManageRoute = createRoute({ getParentRoute: () => appLayout, path: "/documents/manage", component: DocumentManagePage });
const documentManagementReviewsRoute = createRoute({ getParentRoute: () => appLayout, path: "/documents/management-reviews", component: DocumentManagementReviewsPage });
const documentManagementReviewFlowsRoute = createRoute({ getParentRoute: () => appLayout, path: "/documents/management-reviews/flows", component: DocumentManagementReviewFlowsPage });
const documentManagementReviewDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/documents/management-reviews/$id", component: DocumentManagementReviewDetailPage });
const documentSignOffSessionRoute = createRoute({ getParentRoute: () => appLayout, path: "/documents/sign-off-sessions/$sessionId", component: DocumentSignOffSessionPage });
const documentTypesRoute = createRoute({ getParentRoute: () => appLayout, path: "/documents/types", component: DocumentTypesPage });

/* ---------------- B2-5 — compliance (8 rute, URL identik) ----------------- */
const complianceRoute = createRoute({ getParentRoute: () => appLayout, path: "/compliance", component: CompliancePage });
const complianceAgingRoute = createRoute({ getParentRoute: () => appLayout, path: "/compliance/aging", component: ComplianceAgingPage });
const complianceByPersonRoute = createRoute({ getParentRoute: () => appLayout, path: "/compliance/by-person", component: ComplianceByPersonPage });
const complianceExpiringRoute = createRoute({ getParentRoute: () => appLayout, path: "/compliance/expiring", component: ComplianceExpiringPage });
const complianceMineRoute = createRoute({ getParentRoute: () => appLayout, path: "/compliance/mine", component: ComplianceMinePage });
const complianceObligationsRoute = createRoute({ getParentRoute: () => appLayout, path: "/compliance/obligations", component: ComplianceObligationsPage });
const complianceObligationDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/compliance/obligations/$id", component: ComplianceObligationDetailPage });
const complianceObligationHistoryRoute = createRoute({ getParentRoute: () => appLayout, path: "/compliance/obligations/$id/history", component: ComplianceObligationHistoryPage });

/* ---------------- B2-5 — journals (6 rute, URL identik) ------------------- */
const journalsRoute = createRoute({ getParentRoute: () => appLayout, path: "/journals", component: JournalsPage });
const journalFlowsRoute = createRoute({ getParentRoute: () => appLayout, path: "/journals/flows", component: JournalFlowsPage });
const journalDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/journals/$id", component: JournalDetailPage });
const journalManageRoute = createRoute({ getParentRoute: () => appLayout, path: "/journals/manage", component: JournalManagePage });
const journalRecordsRoute = createRoute({ getParentRoute: () => appLayout, path: "/journals/records", component: JournalRecordsPage });
const journalTagsRoute = createRoute({ getParentRoute: () => appLayout, path: "/journals/tags", component: JournalTagsPage });

/* ---------------- B2-5 — reports (12 rute, URL identik) ------------------- */
const reportsRoute = createRoute({ getParentRoute: () => appLayout, path: "/reports", component: ReportsPage });
const reportBriefsRoute = createRoute({ getParentRoute: () => appLayout, path: "/reports/briefs", component: ReportBriefsPage });
const reportBriefDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/reports/briefs/$id", component: ReportBriefDetailPage });
const reportBriefRunDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/reports/briefs/$id/runs/$runId", component: ReportBriefRunDetailPage });
const reportBriefNewRoute = createRoute({ getParentRoute: () => appLayout, path: "/reports/briefs/new", component: ReportBriefNewPage });
const reportDefinitionsRoute = createRoute({ getParentRoute: () => appLayout, path: "/reports/definitions", component: ReportDefinitionsPage });
const reportDefinitionDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/reports/definitions/$id", component: ReportDefinitionDetailPage });
const reportDefinitionEditRoute = createRoute({ getParentRoute: () => appLayout, path: "/reports/definitions/$id/edit", component: ReportDefinitionEditPage });
const reportDefinitionNewRoute = createRoute({ getParentRoute: () => appLayout, path: "/reports/definitions/new", component: ReportDefinitionNewPage });
const reportSchedulesRoute = createRoute({ getParentRoute: () => appLayout, path: "/reports/schedules", component: ReportSchedulesPage });
const reportScheduleDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/reports/schedules/$id", component: ReportScheduleDetailPage });
const reportScheduleRunDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/reports/schedules/$id/runs/$runId", component: ReportScheduleRunDetailPage });

/* ---------------- B2-7 — apps (12 rute, URL identik) ----------------------- */
const appsRoute = createRoute({ getParentRoute: () => appLayout, path: "/apps", component: AppsPage });
const appsResponsesRoute = createRoute({ getParentRoute: () => appLayout, path: "/apps/responses", component: AppsResponsesPage });
const appResponseDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/apps/responses/$id", component: AppResponseDetailPage });
const appSessionsRoute = createRoute({ getParentRoute: () => appLayout, path: "/apps/sessions", component: AppSessionsPage });
const appTemplateDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/apps/templates/$id", component: AppTemplateDetailPage });
const appTemplateDesignerRoute = createRoute({ getParentRoute: () => appLayout, path: "/apps/templates/$id/designer", component: AppTemplateDesignerPage });
const appTemplateFillRoute = createRoute({ getParentRoute: () => appLayout, path: "/apps/templates/$id/fill", component: AppTemplateFillPage });
const appTemplateFlowsRoute = createRoute({ getParentRoute: () => appLayout, path: "/apps/templates/$id/flows", component: AppTemplateFlowsPage });
const appTemplateRecordsRoute = createRoute({ getParentRoute: () => appLayout, path: "/apps/templates/$id/records", component: AppTemplateRecordsPage });
const appTemplateNewRoute = createRoute({ getParentRoute: () => appLayout, path: "/apps/templates/new", component: AppTemplateNewPage });
const appTranscriptsRoute = createRoute({ getParentRoute: () => appLayout, path: "/apps/transcripts", component: AppTranscriptsPage });
const appTranscriptDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/apps/transcripts/$personId", component: AppTranscriptDetailPage });

/* ---------------- B2-7 — assistant (2) + insights (5) ---------------------- */
const assistantRoute = createRoute({ getParentRoute: () => appLayout, path: "/assistant", component: AssistantPage });
const assistantConversationRoute = createRoute({ getParentRoute: () => appLayout, path: "/assistant/$id", component: AssistantConversationPage });
const insightsRoute = createRoute({ getParentRoute: () => appLayout, path: "/insights", component: InsightsPage });
const insightCardDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/insights/cards/$id", component: InsightCardDetailPage });
const insightCardEditRoute = createRoute({ getParentRoute: () => appLayout, path: "/insights/cards/$id/edit", component: InsightCardEditPage });
const insightCardNewRoute = createRoute({ getParentRoute: () => appLayout, path: "/insights/cards/new", component: InsightCardNewPage });
const insightsLibraryRoute = createRoute({ getParentRoute: () => appLayout, path: "/insights/library", component: InsightsLibraryPage });

/* ---------------- B2-7 — admin (37 rute, guard ganda) ---------------------- */
const adminRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin", component: AdminPage });
const adminAiRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/ai", component: AdminAiPage });
const adminAiUsageRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/ai/usage", component: AdminAiUsagePage });
const adminApiKeysRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/api-keys", component: AdminApiKeysPage });
const adminApiKeyDetailRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/api-keys/$id", component: AdminApiKeyDetailPage });
const adminAssistantLogRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/assistant-log", component: AdminAssistantLogPage });
const adminAuditRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/audit", component: AdminAuditPage });
const adminDataSourcesRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/data-sources", component: AdminDataSourcesPage });
const adminDataSourceDetailRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/data-sources/$id", component: AdminDataSourceDetailPage });
const adminEmailRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/email", component: AdminEmailPage });
const adminEmailLogRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/email-log", component: AdminEmailLogPage });
const adminEmailLogDetailRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/email-log/$id", component: AdminEmailLogDetailPage });
const adminEmailTemplatesRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/email-templates", component: AdminEmailTemplatesPage });
const adminEmailTemplateDetailRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/email-templates/$id", component: AdminEmailTemplateDetailPage });
const adminExportRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/export", component: AdminExportPage });
const adminIntegrationsRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/integrations", component: AdminIntegrationsPage });
const adminIntegrationDetailRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/integrations/$id", component: AdminIntegrationDetailPage });
const adminIntegrationRunDetailRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/integrations/$id/runs/$runId", component: AdminIntegrationRunDetailPage });
const adminIntegrationTrackersRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/integrations/$id/trackers", component: AdminIntegrationTrackersPage });
const adminIntegrationTrackerDetailRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/integrations/$id/trackers/$trackerId", component: AdminIntegrationTrackerDetailPage });
const adminOutboundIntegrationDetailRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/integrations/outbound/$id", component: AdminOutboundIntegrationDetailPage });
const adminNavigationRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/navigation", component: AdminNavigationPage });
const adminNotificationsRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/notifications", component: AdminNotificationsPage });
const adminPdfTemplatesRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/pdf-templates", component: AdminPdfTemplatesPage });
const adminPdfTemplateDetailRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/pdf-templates/$id", component: AdminPdfTemplateDetailPage });
const adminPrintingRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/printing", component: AdminPrintingPage });
const adminRolesRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/roles", component: AdminRolesPage });
const adminRoleDetailRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/roles/$id", component: AdminRoleDetailPage });
const adminRoleNewRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/roles/new", component: AdminRoleNewPage });
const adminSettingsRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/settings", component: AdminSettingsPage });
const adminSmsRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/sms", component: AdminSmsPage });
const adminSmsLogRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/sms-log", component: AdminSmsLogPage });
const adminSmsLogDetailRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/sms-log/$id", component: AdminSmsLogDetailPage });
const adminUsersRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/users", component: AdminUsersPage });
const adminUserDetailRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/users/$id", component: AdminUserDetailPage });
const adminUserInviteRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/users/invite", component: AdminUserInvitePage });
const adminWalkthroughsRoute = createRoute({ getParentRoute: () => adminLayout, path: "/admin/walkthroughs", component: AdminWalkthroughsPage });

/* ---------------- B2-7 — platform (15 rute, guard ganda) ------------------ */
const platformRoute = createRoute({ getParentRoute: () => adminLayout, path: "/platform", component: PlatformPage });
const platformAiRoute = createRoute({ getParentRoute: () => adminLayout, path: "/platform/ai", component: PlatformAiPage });
const platformDatabaseRoute = createRoute({ getParentRoute: () => adminLayout, path: "/platform/database", component: PlatformDatabasePage });
const platformEmailRoute = createRoute({ getParentRoute: () => adminLayout, path: "/platform/email", component: PlatformEmailPage });
const platformEmailLogRoute = createRoute({ getParentRoute: () => adminLayout, path: "/platform/email-log", component: PlatformEmailLogPage });
const platformEmailLogDetailRoute = createRoute({ getParentRoute: () => adminLayout, path: "/platform/email-log/$id", component: PlatformEmailLogDetailPage });
const platformFeedbackRoute = createRoute({ getParentRoute: () => adminLayout, path: "/platform/feedback", component: PlatformFeedbackPage });
const platformSmsRoute = createRoute({ getParentRoute: () => adminLayout, path: "/platform/sms", component: PlatformSmsPage });
const platformSmsLogRoute = createRoute({ getParentRoute: () => adminLayout, path: "/platform/sms-log", component: PlatformSmsLogPage });
const platformSmsLogDetailRoute = createRoute({ getParentRoute: () => adminLayout, path: "/platform/sms-log/$id", component: PlatformSmsLogDetailPage });
const platformTenantsRoute = createRoute({ getParentRoute: () => adminLayout, path: "/platform/tenants", component: PlatformTenantsPage });
const platformTenantNewRoute = createRoute({ getParentRoute: () => adminLayout, path: "/platform/tenants/new", component: PlatformTenantNewPage });
const platformSeedTemplatesRoute = createRoute({ getParentRoute: () => adminLayout, path: "/platform/tenants/seed-templates", component: PlatformSeedTemplatesPage });
const platformUsersRoute = createRoute({ getParentRoute: () => adminLayout, path: "/platform/users", component: PlatformUsersPage });
const platformUserDetailRoute = createRoute({ getParentRoute: () => adminLayout, path: "/platform/users/$id", component: PlatformUserDetailPage });

/* -------------- B2-7 — notif/feed/tools/help/account/kiosk ---------------- */
const notificationsRoute = createRoute({ getParentRoute: () => generalLayout, path: "/notifications", component: NotificationsPage });
const notificationPreferencesRoute = createRoute({ getParentRoute: () => generalLayout, path: "/notifications/preferences", component: NotificationPreferencesPage });
const feedRoute = createRoute({ getParentRoute: () => generalLayout, beforeLoad: requireMineScope, path: "/feed", component: FeedPage });
const toolsRoute = createRoute({ getParentRoute: () => appLayout, path: "/tools", component: ToolsPage });
const safeDistanceRoute = createRoute({ getParentRoute: () => appLayout, path: "/tools/safe-distance", component: SafeDistancePage });
const safeDistanceDetailRoute = createRoute({ getParentRoute: () => appLayout, path: "/tools/safe-distance/$id", component: SafeDistanceDetailPage });
const safeDistancePrintRoute = createRoute({ getParentRoute: () => appLayout, path: "/tools/safe-distance/$id/print", component: SafeDistancePrintPage });
const helpRoute = createRoute({ getParentRoute: () => generalLayout, path: "/help", component: HelpPage });
const helpArticleRoute = createRoute({ getParentRoute: () => generalLayout, path: "/help/$slug", component: HelpArticlePage });
const accountRoute = createRoute({ getParentRoute: () => generalLayout, path: "/account", component: AccountPage });
const kioskHistoryRoute = createRoute({ getParentRoute: () => appLayout, path: "/kiosk-history", component: KioskHistoryPage });

const routeTree = rootRoute.addChildren([
  indexRoute,
  loginRoute,
  callbackRoute,
  forbiddenRoute,
  noAccessRoute,
  maintenanceRoute,
  ssoLinkRoute,
  authContinueRoute,
  inviteAcceptRoute,
  inviteStatusRoute,
  inviteGrantRoute,
  verifyRoute,
  verifyPersonRoute,
  verifyCodeRoute,
  kioskRoute,
  equipmentKioskRoute,
  wopiRoute,
  // SA-HSE-0016 — G1 umum (non-HSE 200). SATU guard: generalLayout.
  generalLayout.addChildren([
    dashboardRoute,
    dashboardCustomizeRoute,
    searchRoute,
    myRoute,
    myTasksRoute,
    myIncidentsRoute,
    myInProgressRoute,
    myHistoryRoute,
    myNotificationsRoute,
    myTrainingRoute,
    myWalletRoute,
    myAssessmentsRoute,
    myInspectionsRoute,
    notificationsRoute,
    notificationPreferencesRoute,
    feedRoute,
    helpRoute,
    helpArticleRoute,
    accountRoute,
    trainingLearnRoute,
    trainingLearnCourseRoute,
    trainingLibraryRoute,
    trainingLibraryDetailRoute,
  ]),
  // A1 — sensitif: admin+HSE exact, tetap appLayout/adminLayout.
  appLayout.addChildren([
    // B2-2 — incidents (7)
    incidentsRoute,
    incidentDetailRoute,
    incidentClassificationsRoute,
    incidentInjuryTypesRoute,
    incidentHoursRoute,
    incidentFlowsRoute,
    incidentManageRoute,
    // B2-2 — corrective-actions (10)
    correctiveActionsRoute,
    correctiveActionDetailRoute,
    correctiveActionPrintRoute,
    correctiveActionNewRoute,
    correctiveActionFlowsRoute,
    correctiveActionManageRoute,
    correctiveAgingReportRoute,
    correctiveByAssigneeReportRoute,
    correctiveBySourceReportRoute,
    correctiveOverdueReportRoute,
    // B2-2 — hazard-assessments (15)
    hazardAssessmentsRoute,
    hazardAssessmentDetailRoute,
    hazardSignedVersionRoute,
    hazardOwnSignatureRoute,
    hazardAssessmentNewRoute,
    hazardAssessmentFlowsRoute,
    hazardAssessmentManageRoute,
    hazardAssessmentHazardsRoute,
    hazardAssessmentHazardSetsRoute,
    hazardAssessmentHazardTypesRoute,
    hazardAssessmentTasksRoute,
    hazardAssessmentTypesRoute,
    hazardAssessmentTypeDetailRoute,
    hazardAssessmentTypeNewRoute,
    hazardRiskMatrixRoute,
    // B2-3 — inspections (10)
    inspectionsRoute,
    inspectionRecordsRoute,
    inspectionRecordNewRoute,
    inspectionRecordDetailRoute,
    inspectionTypesRoute,
    inspectionTypeDetailRoute,
    inspectionBanksRoute,
    inspectionBankDetailRoute,
    inspectionFlowsRoute,
    inspectionManageRoute,
    // B2-3 — equipment (33)
    equipmentRoute,
    equipmentNewRoute,
    equipmentDetailRoute,
    equipmentQrRoute,
    equipmentLabelDesignRoute,
    equipmentScanRoute,
    equipmentTypesRoute,
    equipmentCategoriesRoute,
    equipmentCustomFieldsRoute,
    equipmentFlowsRoute,
    equipmentManageRoute,
    equipmentMapRoute,
    equipmentStationRoute,
    equipmentStationSettingsRoute,
    equipmentInspectionTypesRoute,
    equipmentInspectionTypeDetailRoute,
    equipmentInspectionsRoute,
    equipmentInspectionNewRoute,
    equipmentInspectionDetailRoute,
    equipmentInspectionFlowsRoute,
    equipmentMaintenanceRoute,
    equipmentMaintenanceInspectionStatusRoute,
    equipmentMaintenanceSettingsRoute,
    equipmentAssetsFlowsRoute,
    equipmentVehicleLogRoute,
    equipmentVehicleLogNewRoute,
    equipmentVehicleLogDetailRoute,
    equipmentVehicleLogFlowsRoute,
    equipmentVehicleLogSettingsRoute,
    equipmentVehicleLogSummaryRoute,
    equipmentWorkOrdersRoute,
    equipmentWorkOrderNewRoute,
    equipmentWorkOrderDetailRoute,
    // B2-3 — locations (6)
    locationsRoute,
    locationDetailRoute,
    locationNewRoute,
    locationUnitsRoute,
    locationCustomFieldsRoute,
    locationManageRoute,
    // B2-4 — people (17)
    peopleRoute,
    personDetailRoute,
    personNewRoute,
    peopleBadgeDesignRoute,
    peopleCrewsRoute,
    peopleCustomFieldsRoute,
    peopleDepartmentsRoute,
    peopleGroupsRoute,
    peopleGroupDetailRoute,
    peopleManageRoute,
    peopleOrgChartRoute,
    peopleTitlesRoute,
    peopleTitleDetailRoute,
    peopleTitlePdfRoute,
    peopleTitleTasksRoute,
    peopleTitleNewRoute,
    peopleTradesRoute,
    // B2-4 — training (30)
    trainingRoute,
    trainingAssessmentsRoute,
    trainingAssessmentDetailRoute,
    trainingAssessmentCertificateRoute,
    trainingAssessmentTypesRoute,
    trainingAssessmentTypeDetailRoute,
    trainingAuthoritiesRoute,
    trainingAuthorityDetailRoute,
    trainingClassesRoute,
    trainingClassDetailRoute,
    trainingClassCalendarRoute,
    trainingClassFlowsRoute,
    trainingCoursesRoute,
    trainingCourseDetailRoute,
    trainingCourseCompletionsRoute,
    trainingCourseEvaluationsRoute,
    trainingCoursePresentRoute,
    trainingCredentialDesignsRoute,
    trainingFlowsRoute,
    trainingManageRoute,
    trainingRecordsRoute,
    trainingRecordDetailRoute,
    trainingSkillsRoute,
    trainingSkillDetailRoute,
    trainingSkillTypesRoute,
    trainingSkillTypeDetailRoute,
    // B2-4 — ppe (13)
    ppeRoute,
    ppeNewRoute,
    ppeDetailRoute,
    ppeBanksRoute,
    ppeBankDetailRoute,
    ppeCustomFieldsRoute,
    ppeFlowsRoute,
    ppeInspectionsRoute,
    ppeIssueRoute,
    ppeManageRoute,
    ppeTypesRoute,
    ppeTypeDetailRoute,
    ppeTypeNewRoute,
    // B2-5 — documents (16)
    documentsRoute,
    documentDetailRoute,
    documentEditorRoute,
    documentReadRoute,
    documentSignOffRoute,
    documentVersionChangesRoute,
    documentBooksRoute,
    documentBookDetailRoute,
    documentCategoriesRoute,
    documentFlowsRoute,
    documentManageRoute,
    documentManagementReviewsRoute,
    documentManagementReviewFlowsRoute,
    documentManagementReviewDetailRoute,
    documentSignOffSessionRoute,
    documentTypesRoute,
    // B2-5 — compliance (8)
    complianceRoute,
    complianceAgingRoute,
    complianceByPersonRoute,
    complianceExpiringRoute,
    complianceMineRoute,
    complianceObligationsRoute,
    complianceObligationDetailRoute,
    complianceObligationHistoryRoute,
    // B2-5 — journals (6)
    journalsRoute,
    journalFlowsRoute,
    journalDetailRoute,
    journalManageRoute,
    journalRecordsRoute,
    journalTagsRoute,
    // B2-5 — reports (12)
    reportsRoute,
    reportBriefsRoute,
    reportBriefDetailRoute,
    reportBriefRunDetailRoute,
    reportBriefNewRoute,
    reportDefinitionsRoute,
    reportDefinitionDetailRoute,
    reportDefinitionEditRoute,
    reportDefinitionNewRoute,
    reportSchedulesRoute,
    reportScheduleDetailRoute,
    reportScheduleRunDetailRoute,
    // B2-7 — apps (12)
    appsRoute,
    appsResponsesRoute,
    appResponseDetailRoute,
    appSessionsRoute,
    appTemplateDetailRoute,
    appTemplateDesignerRoute,
    appTemplateFillRoute,
    appTemplateFlowsRoute,
    appTemplateRecordsRoute,
    appTemplateNewRoute,
    appTranscriptsRoute,
    appTranscriptDetailRoute,
    // B2-7 — assistant (2) + insights (5)
    assistantRoute,
    assistantConversationRoute,
    insightsRoute,
    insightCardDetailRoute,
    insightCardEditRoute,
    insightCardNewRoute,
    insightsLibraryRoute,
    // B2-7 — tools/kiosk-history TETAP A1 (G1 dipindah ke generalLayout).
    toolsRoute,
    safeDistanceRoute,
    safeDistanceDetailRoute,
    safeDistancePrintRoute,
    kioskHistoryRoute,
    // B2-7 — admin (37) + platform (15) di BALIK guard ganda.
    adminLayout.addChildren([
      adminRoute,
      adminAiRoute,
      adminAiUsageRoute,
      adminApiKeysRoute,
      adminApiKeyDetailRoute,
      adminAssistantLogRoute,
      adminAuditRoute,
      adminDataSourcesRoute,
      adminDataSourceDetailRoute,
      adminEmailRoute,
      adminEmailLogRoute,
      adminEmailLogDetailRoute,
      adminEmailTemplatesRoute,
      adminEmailTemplateDetailRoute,
      adminExportRoute,
      adminIntegrationsRoute,
      adminIntegrationDetailRoute,
      adminIntegrationRunDetailRoute,
      adminIntegrationTrackersRoute,
      adminIntegrationTrackerDetailRoute,
      adminOutboundIntegrationDetailRoute,
      adminNavigationRoute,
      adminNotificationsRoute,
      adminPdfTemplatesRoute,
      adminPdfTemplateDetailRoute,
      adminPrintingRoute,
      adminRolesRoute,
      adminRoleDetailRoute,
      adminRoleNewRoute,
      adminSettingsRoute,
      adminSmsRoute,
      adminSmsLogRoute,
      adminSmsLogDetailRoute,
      adminUsersRoute,
      adminUserDetailRoute,
      adminUserInviteRoute,
      adminWalkthroughsRoute,
      // platform (15)
      platformRoute,
      platformAiRoute,
      platformDatabaseRoute,
      platformEmailRoute,
      platformEmailLogRoute,
      platformEmailLogDetailRoute,
      platformFeedbackRoute,
      platformSmsRoute,
      platformSmsLogRoute,
      platformSmsLogDetailRoute,
      platformTenantsRoute,
      platformTenantNewRoute,
      platformSeedTemplatesRoute,
      platformUsersRoute,
      platformUserDetailRoute,
    ]),
  ]),
]);

export const router = createRouter({ routeTree, defaultPreload: "intent" });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
