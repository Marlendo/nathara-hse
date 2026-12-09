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
import { fetchMe } from "./lib/auth";
import {
  AppShell,
  CallbackPage,
  DeadUiPage,
  ForbiddenPage,
  LandingRedirect,
  LoginPage,
  MaintenancePage,
  NoAccessPage,
  PageStub,
} from "./components/pages";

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
const ssoLinkRoute = dead("/sso/link");
const authContinueRoute = dead("/auth/continue");
const inviteAcceptRoute = dead("/invite/accept");
const inviteTokenRoute = dead("/invite/$token");
const verifyRoute = dead("/verify");
const verifyPersonRoute = dead("/verify/person");
const verifyTokenRoute = dead("/verify/$token");
const kioskRoute = dead("/kiosk");
const equipmentKioskRoute = dead("/equipment-kiosk");
const wopiRoute = dead("/wopi/files/$fileId");

/* ---------------- (app)/* — pathless layout + guard ---------------- */
const appLayout = createRoute({
  getParentRoute: () => rootRoute,
  id: "_app",
  beforeLoad: requireSsoSession,
  component: AppShell,
});
const dashboardRoute = createRoute({
  getParentRoute: () => appLayout,
  path: "/dashboard",
  component: () => <PageStub title="Dashboard" section="Nathara HSE" />,
});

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
  inviteTokenRoute,
  verifyRoute,
  verifyPersonRoute,
  verifyTokenRoute,
  kioskRoute,
  equipmentKioskRoute,
  wopiRoute,
  appLayout.addChildren([dashboardRoute]),
]);

export const router = createRouter({ routeTree, defaultPreload: "intent" });

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
