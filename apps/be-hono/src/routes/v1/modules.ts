/**
 * B2-1 — modul Hono `apps`, `responses`, `briefs`, `docs`, `openapi`.
 * Path/method/body/header/query TETAP vs handler Next lama (urutan param
 * `:templateKey`, `:briefId`, `:runId` identik). Guard admin/HSE atau API-key.
 */
import { Hono } from "hono";
import { and, count, desc, eq, isNull } from "drizzle-orm";
import {
  briefRuns as briefRunsSchema,
  briefs as briefsSchema,
  formResponses as formResponsesSchema,
  formTemplates as formTemplatesSchema,
} from "@beaconhs/db/schema";
// Boundary any: schema @beaconhs/db (drizzle 0.45.2) vs BE (0.45.4).
const formTemplates: any = formTemplatesSchema;
const formResponses: any = formResponsesSchema;
const briefs: any = briefsSchema;
const briefRuns: any = briefRunsSchema;
import { auditReject } from "../../lib/audit";
import { getDb } from "../../lib/db";
import { apiError, apiHeaders } from "../../lib/http";
import { csrfGuard, hasPermission, requirePrincipal, type Principal } from "../../lib/principal";
import { entityDiscovery } from "../../lib/entity-registry";
import { entityWriteBody } from "../../schemas/v1";

export const moduleRoutes = new Hono<{
  Variables: import("../../lib/principal").PrincipalEnv["Variables"];
}>();

const FORMS_READ = "forms.response.read.all";
const FORMS_CREATE = "forms.response.create";
const FORMS_UPDATE = "forms.response.update.own";
const FORMS_DELETE = "forms.response.delete";
const BRIEF_READ = "briefs.read";
const BRIEF_MANAGE = "briefs.manage";

function need(c: any, permission: string): Principal | null {
  const principal = c.get("principal") as Principal;
  if (!hasPermission(principal, permission)) {
    auditReject("module-permission", { reason: permission.replace(/\./g, "_") });
    apiError(c, 403, "forbidden", `This key cannot access this resource — grant permission ${permission}.`);
    return null;
  }
  return principal;
}

function tenantAnd(principal: Principal, column: any) {
  return principal.kind === "apiKey" && column ? eq(column, principal.tenantId) : undefined;
}

function pageOf(params: URLSearchParams) {
  const limit = Math.min(200, Math.max(1, Number(params.get("limit") ?? 50) || 50));
  const offset = Math.min(1_000_000, Math.max(0, Number(params.get("offset") ?? 0) || 0));
  return { limit, offset };
}

/* ------------------------------- /apps ------------------------------- */
moduleRoutes.get("/apps", requirePrincipal, async (c) => {
  const principal = need(c, FORMS_READ);
  if (!principal) return c.body(null, 403) as never;
  const db: any = getDb();
  const rows = await db
    .select({ id: formTemplates.id, key: formTemplates.key, name: formTemplates.name })
    .from(formTemplates)
    .where(and(isNull(formTemplates.deletedAt), tenantAnd(principal, formTemplates.tenantId)))
    .limit(100);
  apiHeaders(c, principal);
  return c.json({ data: rows });
});

async function resolveApp(templateKey: string, principal: Principal) {
  const db: any = getDb();
  const byKey = eq(formTemplates.key, templateKey);
  const [row] = await db
    .select()
    .from(formTemplates)
    .where(and(byKey, isNull(formTemplates.deletedAt), tenantAnd(principal, formTemplates.tenantId)))
    .limit(1);
  return row ?? null;
}

moduleRoutes.get("/apps/:templateKey/responses", requirePrincipal, async (c) => {
  const principal = need(c, FORMS_READ);
  if (!principal) return c.body(null, 403) as never;
  const app = await resolveApp(c.req.param("templateKey"), principal);
  if (!app) return apiError(c, 404, "not_found", "Builder app tidak ditemukan");
  const { limit, offset } = pageOf(new URL(c.req.url).searchParams);
  const db: any = getDb();
  const where = and(
    eq(formResponses.templateId, app.id),
    isNull(formResponses.deletedAt),
    tenantAnd(principal, formResponses.tenantId),
  );
  const [rows, totals] = await Promise.all([
    db.select().from(formResponses).where(where).orderBy(desc(formResponses.createdAt)).limit(limit).offset(offset),
    db.select({ c: count() }).from(formResponses).where(where),
  ]);
  apiHeaders(c, principal);
  return c.json({ app: app.key, data: rows, total: Number(totals[0]?.c ?? 0), limit, offset });
});

moduleRoutes.post("/apps/:templateKey/responses", requirePrincipal, csrfGuard, async (c) => {
  const principal = need(c, FORMS_CREATE);
  if (!principal) return c.body(null, 403) as never;
  const app = await resolveApp(c.req.param("templateKey"), principal);
  if (!app) return apiError(c, 404, "not_found", "Builder app tidak ditemukan");
  const body = entityWriteBody.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return apiError(c, 400, "invalid_request", "Body tidak valid");
  const values: Record<string, unknown> = {
    tenantId: principal.kind === "apiKey" ? principal.tenantId : app.tenantId,
    templateId: app.id,
    data: body.data,
  };
  const [row] = await (getDb() as any).insert(formResponses).values(values).returning();
  apiHeaders(c, principal, { "Idempotency-Replayed": "false" });
  return c.json({ app: app.key, data: row }, 201 as never);
});

moduleRoutes.get("/apps/:templateKey/responses/:id", requirePrincipal, async (c) => {
  const principal = need(c, FORMS_READ);
  if (!principal) return c.body(null, 403) as never;
  const app = await resolveApp(c.req.param("templateKey"), principal);
  if (!app) return apiError(c, 404, "not_found", "Builder app tidak ditemukan");
  const id = c.req.param("id");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return apiError(c, 400, "invalid_request", "Response id must be a uuid");
  const [row] = await getDb()
    .select()
    .from(formResponses)
    .where(and(eq(formResponses.id, id), eq(formResponses.templateId, app.id), isNull(formResponses.deletedAt)))
    .limit(1);
  if (!row) return apiError(c, 404, "not_found", `No response with id ${id}`);
  apiHeaders(c, principal);
  return c.json({ app: app.key, data: row });
});

moduleRoutes.patch("/apps/:templateKey/responses/:id", requirePrincipal, csrfGuard, async (c) => {
  const principal = need(c, FORMS_UPDATE);
  if (!principal) return c.body(null, 403) as never;
  const app = await resolveApp(c.req.param("templateKey"), principal);
  if (!app) return apiError(c, 404, "not_found", "Builder app tidak ditemukan");
  const id = c.req.param("id");
  const body = entityWriteBody.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return apiError(c, 400, "invalid_request", "Body tidak valid");
  const [row] = await getDb()
    .update(formResponses)
    .set({ data: body.data, updatedAt: new Date() } as never)
    .where(and(eq(formResponses.id, id), eq(formResponses.templateId, app.id), isNull(formResponses.deletedAt)))
    .returning();
  if (!row) return apiError(c, 404, "not_found", "Response tidak ditemukan");
  apiHeaders(c, principal, { "Idempotency-Replayed": "false" });
  return c.json({ app: app.key, data: row });
});

moduleRoutes.delete("/apps/:templateKey/responses/:id", requirePrincipal, csrfGuard, async (c) => {
  const principal = need(c, FORMS_DELETE);
  if (!principal) return c.body(null, 403) as never;
  const app = await resolveApp(c.req.param("templateKey"), principal);
  if (!app) return apiError(c, 404, "not_found", "Builder app tidak ditemukan");
  const [row] = await getDb()
    .update(formResponses)
    .set({ deletedAt: new Date() } as never)
    .where(
      and(
        eq(formResponses.id, c.req.param("id")),
        eq(formResponses.templateId, app.id),
        isNull(formResponses.deletedAt),
      ),
    )
    .returning({ id: formResponses.id });
  if (!row) return apiError(c, 404, "not_found", "Response tidak ditemukan");
  apiHeaders(c, principal, { "Idempotency-Replayed": "false" });
  return c.json({ app: app.key, data: { id: row.id, deleted: true } });
});

/* ------------------------------- /briefs ------------------------------- */
moduleRoutes.get("/briefs", requirePrincipal, async (c) => {
  const principal = need(c, BRIEF_READ);
  if (!principal) return c.body(null, 403) as never;
  const db: any = getDb();
  const rows = await db
    .select()
    .from(briefs)
    .where(and(isNull(briefs.deletedAt), tenantAnd(principal, briefs.tenantId)))
    .limit(100);
  apiHeaders(c, principal);
  return c.json({ data: rows });
});

moduleRoutes.get("/briefs/:briefId", requirePrincipal, async (c) => {
  const principal = need(c, BRIEF_READ);
  if (!principal) return c.body(null, 403) as never;
  const id = c.req.param("briefId");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return apiError(c, 404, "not_found", "Brief not found");
  const [row] = await getDb().select().from(briefs).where(eq(briefs.id, id)).limit(1);
  if (!row) return apiError(c, 404, "not_found", "Brief not found");
  apiHeaders(c, principal);
  return c.json(row);
});

moduleRoutes.get("/briefs/:briefId/runs", requirePrincipal, async (c) => {
  const principal = need(c, BRIEF_READ);
  if (!principal) return c.body(null, 403) as never;
  const { limit, offset } = pageOf(new URL(c.req.url).searchParams);
  const rows = await getDb()
    .select()
    .from(briefRuns)
    .where(eq(briefRuns.briefId, c.req.param("briefId")))
    .orderBy(desc(briefRuns.createdAt))
    .limit(limit)
    .offset(offset);
  apiHeaders(c, principal);
  return c.json({ data: rows, limit, offset });
});

/** AI NON-AKTIF: tanpa AI_API_* → 503 jujur (tidak mengarang konfigurasi). */
moduleRoutes.post("/briefs/:briefId/runs", requirePrincipal, async (c) => {
  const principal = need(c, BRIEF_MANAGE);
  if (!principal) return c.body(null, 403) as never;
  if (!process.env.AI_API_KEY?.trim() && !process.env.AI_API_URL?.trim()) {
    return apiError(c, 503, "unavailable", "Layanan AI brief tidak dikonfigurasi.");
  }
  return apiError(c, 503, "unavailable", "Generasi brief tidak tersedia pada batch ini.");
});

moduleRoutes.get("/briefs/:briefId/runs/:runId", requirePrincipal, async (c) => {
  const principal = need(c, BRIEF_READ);
  if (!principal) return c.body(null, 403) as never;
  const [row] = await getDb()
    .select()
    .from(briefRuns)
    .where(and(eq(briefRuns.briefId, c.req.param("briefId")), eq(briefRuns.id, c.req.param("runId"))))
    .limit(1);
  if (!row) return apiError(c, 404, "not_found", "Run not found");
  apiHeaders(c, principal);
  return c.json(row);
});

/* -------------------------------- /docs -------------------------------- */
const SCALAR_SCRIPT_URL =
  "https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.62.5/dist/browser/standalone.js";
const SCALAR_SCRIPT_INTEGRITY =
  "sha384-qgSpG+a6nhdzdIVlaUPfNI6jwGGnmHPTGC2JXXgWBjPMTSDI4hcdVQzagOL6ZKLm";

moduleRoutes.get("/docs", (c) => {
  const nonce = (c.req.header("x-nonce") ?? "").replace(/[^A-Za-z0-9+/=]/g, "");
  const attr = nonce ? ` nonce="${nonce}"` : "";
  const html = `<!doctype html>
<html><head><title>Nathara HSE API Reference</title><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" /><style>body{margin:0}</style></head>
<body><script${attr} id="api-reference" data-url="/v1/openapi.json"></script>
<script${attr}>var configuration={theme:'default',metaData:{title:'Nathara HSE API Reference'}};document.getElementById('api-reference').dataset.configuration=JSON.stringify(configuration)</script>
<script${attr} src="${SCALAR_SCRIPT_URL}" integrity="${SCALAR_SCRIPT_INTEGRITY}" crossorigin="anonymous" referrerpolicy="no-referrer"></script></body></html>`;
  c.header("Content-Type", "text/html; charset=utf-8");
  c.header("Cache-Control", "no-store");
  return c.body(html);
});

/** GET /v1/openapi.json — OpenAPI 3.1 (publik, tanpa secret). */
moduleRoutes.get("/openapi.json", (c) => {
  const origin = new URL(process.env.APP_URL ?? "http://localhost:4000").origin;
  const paths: Record<string, unknown> = {
    "/v1": { get: { summary: "API discovery", responses: { 200: { description: "OK" } } } },
    "/v1/openapi.json": { get: { summary: "OpenAPI document", responses: { 200: { description: "OK" } } } },
    "/v1/health": { get: { summary: "Health probe", responses: { 200: { description: "OK" } } } },
    "/v1/health/ready": { get: { summary: "Readiness (DB + Redis)", responses: { 200: { description: "Ready" }, 503: { description: "Unavailable" } } } },
    "/v1/auth/me": { get: { summary: "Current SSO session", responses: { 200: { description: "OK" }, 401: { description: "Unauthorized" } } } },
    "/v1/search": { get: { summary: "Global search", parameters: [{ name: "q", in: "query", required: true, schema: { type: "string" } }], responses: { 200: { description: "OK" }, 401: { description: "Unauthorized" } } } },
    "/v1/picker-options": { get: { summary: "Picker options", responses: { 200: { description: "OK" } } } },
    "/v1/attachments": { post: { summary: "Upload attachment to R2", responses: { 201: { description: "Created" } } } },
    "/v1/attachments/{id}": { get: { summary: "Get attachment capability redirect", responses: { 307: { description: "Redirect" } } } },
    "/v1/records/sync": { post: { summary: "Batch record edits", responses: { 200: { description: "OK" } } } },
    "/v1/diagnostics": { post: { summary: "Browser diagnostics (strict schema)", responses: { 204: { description: "Accepted" } } } },
    "/v1/app-version": { get: { summary: "Current app version", responses: { 200: { description: "OK" } } } },
  };
  for (const entity of entityDiscovery()) {
    paths[entity.endpoint] = {
      get: { summary: `List ${entity.label}`, parameters: [
        { name: "limit", in: "query", schema: { type: "integer", default: 50 } },
        { name: "offset", in: "query", schema: { type: "integer", default: 0 } },
        { name: "q", in: "query", schema: { type: "string" } },
      ], responses: { 200: { description: "OK" }, 401: { description: "Unauthorized" } } },
      ...(entity.create ? { post: { summary: `Create ${entity.label}`, parameters: [
        { name: "Idempotency-Key", in: "header", required: true, schema: { type: "string" } },
      ], responses: { 201: { description: "Created" } } } } : {}),
    };
    if (entity.record) {
      paths[`${entity.endpoint}/{id}`] = {
        get: { summary: `Get ${entity.label}`, responses: { 200: { description: "OK" } } },
        ...(entity.update ? { patch: { summary: `Update ${entity.label}`, responses: { 200: { description: "OK" } } } } : {}),
        ...(entity.delete ? { delete: { summary: `Delete ${entity.label}`, responses: { 200: { description: "OK" } } } } : {}),
      };
    }
  }
  c.header("Cache-Control", "public, max-age=300");
  return c.json({
    openapi: "3.1.0",
    info: { title: "Nathara HSE Public API", version: "1.0.0" },
    servers: [{ url: origin }],
    paths,
    components: {
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer", description: "bhs_live_… API key" },
        sessionAuth: { type: "apiKey", in: "cookie", name: "hse-session" },
      },
      schemas: {
        ApiError: {
          type: "object",
          properties: {
            error: {
              type: "object",
              properties: { code: { type: "string" }, message: { type: "string" }, details: { type: "object" } },
              required: ["code", "message"],
            },
          },
        },
      },
    },
  });
});
