/**
 * SA-HSE-0029 §6 — endpoint admin Organisasi + Karyawan (prefix `/v1/admin`).
 *
 * Guard kanonis A1 untuk SEMUA rute: `denyNonHseSession` (sesi non-HSE →
 * 403 jelas + audit `sso.login.denied`) → `requirePrincipal` (anon → 401)
 * → sesi SSO admin/HSE wajib (API-key ditolak 403: halaman admin adalah
 * jalur sesi) → CSRF untuk mutasi. Error envelope seragam
 * `{ error: { code, message, details? } }`; audit DB tanpa PII (§6.6).
 * NOL panggilan ke IdP; NOL tulis ke tabel kredensial/SSO.
 */
import { Hono } from "hono";
import { z } from "zod";
import { auditReject } from "../../lib/audit";
import {
  AdminOrgError,
  addMember,
  adminDbAvailable,
  auditAdminOrgFailure,
  clampPagination,
  createTenant,
  listEmployees,
  listMembers,
  listTenants,
  patchMember,
  patchTenant,
  removeMember,
  type AdminActor,
} from "../../lib/admin-org";
import { getAdminDb } from "../../lib/db";
import { apiError, apiHeaders } from "../../lib/http";
import {
  csrfGuard,
  requirePrincipal,
  type Principal,
  type PrincipalEnv,
} from "../../lib/principal";
import { denyNonHseSession } from "../../middlewares/guard";
import {
  DERIVED_STATUSES,
  UUID_RE,
  addMemberBody,
  createTenantBody,
  patchMemberBody,
  patchTenantBody,
  type DerivedStatus,
} from "../../schemas/admin-org";

export const adminOrgRoutes = new Hono<PrincipalEnv>();

type AdminContext = {
  principal: Extract<Principal, { kind: "session" }>;
  actor: AdminActor;
  db: any;
};

/**
 * Konteks A1 sesi: API-key (principal non-sesi) DITOLAK 403 — halaman admin
 * hanya untuk sesi SSO admin/HSE. DB admin tidak tersedia → 503 fail-closed.
 */
function adminContext(c: Parameters<typeof apiError>[0]): AdminContext | Response {
  const principal = c.get("principal") as Principal;
  if (principal.kind !== "session") {
    auditReject("admin-org", { reason: "api-key-not-session", status: 403 });
    return apiError(c, 403, "forbidden", "Halaman admin memerlukan sesi SSO admin/HSE.");
  }
  if (!adminDbAvailable()) {
    auditReject("admin-org", { reason: "admin-db-unavailable", status: 503 });
    return apiError(c, 503, "admin_db_unavailable", "Database admin belum dikonfigurasi.");
  }
  return {
    principal,
    actor: { userId: principal.session.userId, name: principal.session.name },
    db: getAdminDb(),
  };
}

function ok(c: Parameters<typeof apiError>[0], principal: Principal, body: unknown, status = 200) {
  apiHeaders(c, principal);
  return c.json(body as never, status as never);
}

function zodIssues(error: z.ZodError): string[] {
  const out: string[] = [];
  for (const issue of error.issues) {
    const keys = (issue as unknown as { keys?: string[] }).keys;
    if (keys?.length) out.push(...keys);
    else out.push(issue.path.join(".") || "(body)");
  }
  return out;
}

function invalidBody(c: Parameters<typeof apiError>[0], issues: string[]) {
  return apiError(c, 400, "invalid_request", "Permintaan tidak valid.", {
    issues: issues.slice(0, 20),
  });
}

function fail(c: Parameters<typeof apiError>[0], err: unknown) {
  if (err instanceof AdminOrgError) {
    return apiError(c, err.status as never, err.code, err.message, err.details);
  }
  auditAdminOrgFailure(err);
  return apiError(c, 500, "internal", "Gagal memproses permintaan.");
}

function paramUuid(c: Parameters<typeof apiError>[0], name: string): string | Response {
  const value = c.req.param(name) ?? "";
  if (!UUID_RE.test(value)) return invalidBody(c, [name]);
  return value;
}

function statusFilter(c: Parameters<typeof apiError>[0]): DerivedStatus | null | Response {
  const raw = c.req.query("status");
  if (!raw) return null;
  if (!(DERIVED_STATUSES as readonly string[]).includes(raw)) {
    return invalidBody(c, ["status"]);
  }
  return raw as DerivedStatus;
}

function queryQ(c: Parameters<typeof apiError>[0]): string {
  return (c.req.query("q") ?? "").trim().slice(0, 200);
}

/* --------------------------------- E1 ----------------------------------- */

/** GET /v1/admin/employees — akun SSO- provisioned + status keanggotaan (read-only). */
adminOrgRoutes.get("/employees", denyNonHseSession, requirePrincipal, async (c) => {
  try {
    const ctx = adminContext(c);
    if (ctx instanceof Response) return ctx;
    const status = statusFilter(c);
    if (status instanceof Response) return status;
    const tenantRaw = c.req.query("tenantId");
    if (tenantRaw && !UUID_RE.test(tenantRaw)) return invalidBody(c, ["tenantId"]);
    const { limit, offset } = clampPagination(c.req.query("limit"), c.req.query("offset"));
    const result = await listEmployees(ctx.db, {
      q: queryQ(c),
      status,
      tenantIdParam: tenantRaw ?? null,
      limit,
      offset,
    });
    return ok(c, ctx.principal, result);
  } catch (err) {
    return fail(c, err);
  }
});

/* --------------------------------- E2–E4 --------------------------------- */

/** GET /v1/admin/tenants — daftar organisasi + hitungan anggota. */
adminOrgRoutes.get("/tenants", denyNonHseSession, requirePrincipal, async (c) => {
  try {
    const ctx = adminContext(c);
    if (ctx instanceof Response) return ctx;
    return ok(c, ctx.principal, await listTenants(ctx.db));
  } catch (err) {
    return fail(c, err);
  }
});

/** POST /v1/admin/tenants — buat organisasi pertama (maks 1, D-ORG-2). */
adminOrgRoutes.post(
  "/tenants",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    try {
      const ctx = adminContext(c);
      if (ctx instanceof Response) return ctx;
      const body = createTenantBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return invalidBody(c, zodIssues(body.error));
      const tenant = await createTenant(ctx.db, ctx.actor, body.data);
      return ok(c, ctx.principal, { data: tenant }, 201);
    } catch (err) {
      return fail(c, err);
    }
  },
);

/** PATCH /v1/admin/tenants/:tenantId — nama/status; slug immutable (D-ORG-3). */
adminOrgRoutes.patch(
  "/tenants/:tenantId",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    try {
      const ctx = adminContext(c);
      if (ctx instanceof Response) return ctx;
      const tenantId = paramUuid(c, "tenantId");
      if (tenantId instanceof Response) return tenantId;
      const body = patchTenantBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return invalidBody(c, zodIssues(body.error));
      const tenant = await patchTenant(ctx.db, ctx.actor, tenantId, body.data);
      return ok(c, ctx.principal, { data: tenant });
    } catch (err) {
      return fail(c, err);
    }
  },
);

/* --------------------------------- E5–E8 --------------------------------- */

/** GET /v1/admin/tenants/:tenantId/members — anggota (join data Karyawan). */
adminOrgRoutes.get(
  "/tenants/:tenantId/members",
  denyNonHseSession,
  requirePrincipal,
  async (c) => {
    try {
      const ctx = adminContext(c);
      if (ctx instanceof Response) return ctx;
      const tenantId = paramUuid(c, "tenantId");
      if (tenantId instanceof Response) return tenantId;
      const status = statusFilter(c);
      if (status instanceof Response) return status;
      const { limit, offset } = clampPagination(c.req.query("limit"), c.req.query("offset"));
      const result = await listMembers(ctx.db, tenantId, {
        q: queryQ(c),
        status,
        limit,
        offset,
      });
      return ok(c, ctx.principal, result);
    } catch (err) {
      return fail(c, err);
    }
  },
);

/** POST /v1/admin/tenants/:tenantId/members — tambah dari Karyawan → `active` (D-ORG-1 A). */
adminOrgRoutes.post(
  "/tenants/:tenantId/members",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    try {
      const ctx = adminContext(c);
      if (ctx instanceof Response) return ctx;
      const tenantId = paramUuid(c, "tenantId");
      if (tenantId instanceof Response) return tenantId;
      const body = addMemberBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return invalidBody(c, zodIssues(body.error));
      const member = await addMember(ctx.db, ctx.actor, tenantId, body.data);
      return ok(c, ctx.principal, { data: member }, 201);
    } catch (err) {
      return fail(c, err);
    }
  },
);

/** PATCH /v1/admin/tenants/:tenantId/members/:memberId — ubah status anggota. */
adminOrgRoutes.patch(
  "/tenants/:tenantId/members/:memberId",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    try {
      const ctx = adminContext(c);
      if (ctx instanceof Response) return ctx;
      const tenantId = paramUuid(c, "tenantId");
      if (tenantId instanceof Response) return tenantId;
      const memberId = paramUuid(c, "memberId");
      if (memberId instanceof Response) return memberId;
      const body = patchMemberBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return invalidBody(c, zodIssues(body.error));
      const member = await patchMember(ctx.db, ctx.actor, tenantId, memberId, body.data);
      return ok(c, ctx.principal, { data: member });
    } catch (err) {
      return fail(c, err);
    }
  },
);

/** DELETE /v1/admin/tenants/:tenantId/members/:memberId — keluarkan (soft remove). */
adminOrgRoutes.delete(
  "/tenants/:tenantId/members/:memberId",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    try {
      const ctx = adminContext(c);
      if (ctx instanceof Response) return ctx;
      const tenantId = paramUuid(c, "tenantId");
      if (tenantId instanceof Response) return tenantId;
      const memberId = paramUuid(c, "memberId");
      if (memberId instanceof Response) return memberId;
      const result = await removeMember(ctx.db, ctx.actor, tenantId, memberId);
      return ok(c, ctx.principal, { data: result });
    } catch (err) {
      return fail(c, err);
    }
  },
);
