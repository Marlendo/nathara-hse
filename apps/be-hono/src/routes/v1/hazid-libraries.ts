/**
 * SA-HSE-0033 P5 — resource master data HIRA E1:
 *   /v1/hazid-libraries/hazard-types  GET/POST · GET/PATCH/DELETE /:id
 *   /v1/hazid-libraries/hazards       GET/POST · GET/PATCH/DELETE /:id
 *
 * Guard kanonis A1: `denyNonHseSession` (non-HSE → 403 jelas) →
 * `requirePrincipal` (anon → 401) → `csrfGuard` (mutasi) → permission.
 * Baca = `hazid.read.all`; tulis = `hazid.library.manage` (D33-12 = C,
 * TIDAK memakai `hazid.update` yang adalah permission record HIRA).
 *
 * Semua query di `withTenantDb(tenantId)` dengan tenant dari sesi/prinsipal;
 * id tenant lain → 404. Body strict (server-managed field ditolak 400).
 * Audit DB per mutasi TEPAT SATU baris, tanpa PII (field names only).
 * Bahaya yang masih dipakai kumpulan/tugas → 409 (D33-13 = A); penghapusan
 * bahaya = soft delete. NOL migrasi, NOL dependency baru, NOL perubahan enum.
 */
import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { and, eq, isNull } from "drizzle-orm";
import {
  attachments,
  auditLog,
  hazidHazardSets,
  hazidHazards,
  hazidHazardTypes,
  hazidTasks,
} from "@beaconhs/db/schema";
import { auditReject } from "../../lib/audit";
import { withTenantDb } from "../../lib/db";
import { apiError, apiHeaders } from "../../lib/http";
import {
  auditFields,
  dependencyHits,
  inUseMessage,
  listRows,
  serializeHazard,
  serializeHazardType,
  type LibraryKind,
  type LibraryRow,
} from "../../lib/hazid-libraries";
import {
  hasPermission,
  requirePrincipal,
  tenantIdFor,
  csrfGuard,
  type Principal,
  type PrincipalEnv,
} from "../../lib/principal";
import { denyNonHseSession } from "../../middlewares/guard";
import {
  hazardCreateBody,
  hazardListQuery,
  hazardPatchBody,
  hazardTypeCreateBody,
  hazardTypeListQuery,
  hazardTypePatchBody,
  libraryIdParam,
} from "../../schemas/hazid-libraries";

type Ctx = {
  principal: Principal;
  tenantId: string;
  /** null untuk API-key (tidak ada identitas orang yang diaudit). */
  actorUserId: string | null;
};

type C = Parameters<typeof apiError>[0];
type Action = "create" | "update" | "delete";

// Boundary any: schema @beaconhs/db (drizzle 0.45.2) vs BE (0.45.4).
const typesTable: any = hazidHazardTypes;
const hazardsTable: any = hazidHazards;
const setsTable: any = hazidHazardSets;
const tasksTable: any = hazidTasks;
const attachmentsTable: any = attachments;
const auditTable: any = auditLog;

export const hazidLibrariesRoutes = new Hono<PrincipalEnv>();

/* --------------------------------- bersama -------------------------------- */

async function context(c: C): Promise<Ctx | Response> {
  const principal = c.get("principal") as Principal;
  const tenantId = await tenantIdFor(principal);
  if (!tenantId) {
    auditReject("hazid-library-tenant", { status: 403 });
    return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");
  }
  return {
    principal,
    tenantId,
    actorUserId: principal.kind === "session" ? principal.session.userId : null,
  };
}

function permissionDenied(c: C, principal: Principal, permission: string): Response | null {
  if (hasPermission(principal, permission)) return null;
  auditReject("hazid-library-permission", { status: 403, reason: permission });
  return apiError(c, 403, "forbidden", `Butuh permission ${permission}.`);
}

function invalid(c: C, issues: string[]): Response {
  return apiError(c, 400, "invalid_request", "Permintaan tidak valid.", {
    issues: issues.slice(0, 20),
  });
}

function issuesOf(error: { issues: readonly { path: PropertyKey[] }[] }): string[] {
  return error.issues.map((issue) => issue.path.join(".") || "(body)");
}

function notFound(c: C, kind: LibraryKind): Response {
  return apiError(c, 404, "not_found", kind === "hazards" ? "Bahaya tidak ditemukan." : "Jenis bahaya tidak ditemukan.");
}

function send(c: C, principal: Principal, body: unknown, status = 200) {
  apiHeaders(c, principal);
  c.header("Cache-Control", "private, no-store");
  return c.json(body as never, status as never);
}

async function auditMutation(
  tx: any,
  ctx: Ctx,
  entityType: string,
  entityId: string,
  action: Action,
  fields: string[],
): Promise<void> {
  await tx.insert(auditTable).values({
    id: randomUUID(),
    tenantId: ctx.tenantId,
    actorUserId: ctx.actorUserId,
    entityType,
    entityId,
    action,
    summary: `${action} ${entityType}`,
    metadata: { fields },
  });
}

async function findType(tx: any, tenantId: string, id: string): Promise<LibraryRow | null> {
  const [row] = await tx
    .select()
    .from(typesTable)
    .where(and(eq(typesTable.tenantId, tenantId), eq(typesTable.id, id)))
    .limit(1);
  return row ?? null;
}

async function findHazard(tx: any, tenantId: string, id: string): Promise<LibraryRow | null> {
  const [row] = await tx
    .select()
    .from(hazardsTable)
    .where(and(eq(hazardsTable.tenantId, tenantId), eq(hazardsTable.id, id)))
    .limit(1);
  // Soft delete selalu dianggap tidak ada (cross-tenant & terhapus → 404).
  return row && row.deletedAt == null ? row : null;
}

async function validateHazardRefs(
  tx: any,
  tenantId: string,
  body: LibraryRow,
): Promise<string | null> {
  if (body.hazardTypeId) {
    const [type] = await tx
      .select({ id: typesTable.id })
      .from(typesTable)
      .where(and(eq(typesTable.tenantId, tenantId), eq(typesTable.id, body.hazardTypeId)))
      .limit(1);
    if (!type) return "Jenis bahaya tidak ditemukan di tenant ini.";
  }
  if (body.photoAttachmentId) {
    const [photo] = await tx
      .select({ id: attachmentsTable.id })
      .from(attachmentsTable)
      .where(
        and(
          eq(attachmentsTable.tenantId, tenantId),
          eq(attachmentsTable.id, body.photoAttachmentId),
        ),
      )
      .limit(1);
    if (!photo) return "Lampiran foto tidak ditemukan di tenant ini.";
  }
  return null;
}

/* ------------------------------ hazard types ------------------------------- */

hazidLibrariesRoutes.get(
  "/hazard-types",
  denyNonHseSession,
  requirePrincipal,
  async (c) => {
    try {
      const ctx = await context(c);
      if (ctx instanceof Response) return ctx;
      const denied = permissionDenied(c, ctx.principal, "hazid.read.all");
      if (denied) return denied;
      const query = hazardTypeListQuery.safeParse(c.req.query());
      if (!query.success) return invalid(c, issuesOf(query.error));

      const result = await withTenantDb(ctx.tenantId, async (tx: any) => {
        const rows = await tx.select().from(typesTable).where(eq(typesTable.tenantId, ctx.tenantId));
        return listRows(rows as LibraryRow[], query.data, "hazard-types");
      });
      return send(c, ctx.principal, result);
    } catch {
      auditReject("hazid-library-list-types", { status: 500 });
      return apiError(c, 500, "internal", "Gagal memuat jenis bahaya.");
    }
  },
);

hazidLibrariesRoutes.post(
  "/hazard-types",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    try {
      const ctx = await context(c);
      if (ctx instanceof Response) return ctx;
      const denied = permissionDenied(c, ctx.principal, "hazid.library.manage");
      if (denied) return denied;
      const body = hazardTypeCreateBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return invalid(c, issuesOf(body.error));

      const result = await withTenantDb(ctx.tenantId, async (tx: any) => {
        const [duplicate] = await tx
          .select({ id: typesTable.id })
          .from(typesTable)
          .where(and(eq(typesTable.tenantId, ctx.tenantId), eq(typesTable.name, body.data.name)))
          .limit(1);
        if (duplicate) {
          return {
            status: 409 as const,
            body: {
              error: {
                code: "duplicate_name",
                message: "Jenis bahaya dengan nama ini sudah ada.",
              },
            },
          };
        }
        const [row] = await tx
          .insert(typesTable)
          .values({
            id: randomUUID(),
            tenantId: ctx.tenantId,
            name: body.data.name,
            description: body.data.description ?? null,
            color: body.data.color ?? "#64748b",
            iconKey: body.data.iconKey ?? null,
            createdAt: new Date(),
            updatedAt: new Date(),
          })
          .returning();
        await auditMutation(tx, ctx, "hazid_hazard_type", row.id, "create", auditFields(body.data));
        return { status: 201 as const, body: { data: serializeHazardType(row) } };
      });
      return send(c, ctx.principal, result.body, result.status);
    } catch {
      auditReject("hazid-library-create-type", { status: 500 });
      return apiError(c, 500, "internal", "Gagal membuat jenis bahaya.");
    }
  },
);

hazidLibrariesRoutes.get(
  "/hazard-types/:id",
  denyNonHseSession,
  requirePrincipal,
  async (c) => {
    try {
      const ctx = await context(c);
      if (ctx instanceof Response) return ctx;
      const denied = permissionDenied(c, ctx.principal, "hazid.read.all");
      if (denied) return denied;
      const param = libraryIdParam.safeParse(c.req.param());
      if (!param.success) return invalid(c, issuesOf(param.error));

      const row = await withTenantDb(ctx.tenantId, (tx: any) =>
        findType(tx, ctx.tenantId, param.data.id),
      );
      if (!row) return notFound(c, "hazard-types");
      return send(c, ctx.principal, { data: serializeHazardType(row) });
    } catch {
      auditReject("hazid-library-get-type", { status: 500 });
      return apiError(c, 500, "internal", "Gagal memuat jenis bahaya.");
    }
  },
);

hazidLibrariesRoutes.patch(
  "/hazard-types/:id",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    try {
      const ctx = await context(c);
      if (ctx instanceof Response) return ctx;
      const denied = permissionDenied(c, ctx.principal, "hazid.library.manage");
      if (denied) return denied;
      const param = libraryIdParam.safeParse(c.req.param());
      if (!param.success) return invalid(c, issuesOf(param.error));
      const body = hazardTypePatchBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return invalid(c, issuesOf(body.error));

      const result = await withTenantDb(ctx.tenantId, async (tx: any) => {
        const current = await findType(tx, ctx.tenantId, param.data.id);
        if (!current) return { status: 404 as const, body: null };
        if (body.data.name && body.data.name !== current.name) {
          const [duplicate] = await tx
            .select({ id: typesTable.id })
            .from(typesTable)
            .where(and(eq(typesTable.tenantId, ctx.tenantId), eq(typesTable.name, body.data.name)))
            .limit(1);
          if (duplicate) {
            return {
              status: 409 as const,
              body: {
                error: {
                  code: "duplicate_name",
                  message: "Jenis bahaya dengan nama ini sudah ada.",
                },
              },
            };
          }
        }
        const fields = auditFields(body.data);
        const [row] = await tx
          .update(typesTable)
          .set({ ...body.data, updatedAt: new Date() })
          .where(and(eq(typesTable.tenantId, ctx.tenantId), eq(typesTable.id, param.data.id)))
          .returning();
        await auditMutation(tx, ctx, "hazid_hazard_type", param.data.id, "update", fields);
        return { status: 200 as const, body: { data: serializeHazardType(row) } };
      });
      if (result.status === 404) return notFound(c, "hazard-types");
      return send(c, ctx.principal, result.body, result.status);
    } catch {
      auditReject("hazid-library-patch-type", { status: 500 });
      return apiError(c, 500, "internal", "Gagal mengubah jenis bahaya.");
    }
  },
);

hazidLibrariesRoutes.delete(
  "/hazard-types/:id",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    try {
      const ctx = await context(c);
      if (ctx instanceof Response) return ctx;
      const denied = permissionDenied(c, ctx.principal, "hazid.library.manage");
      if (denied) return denied;
      const param = libraryIdParam.safeParse(c.req.param());
      if (!param.success) return invalid(c, issuesOf(param.error));

      const result = await withTenantDb(ctx.tenantId, async (tx: any) => {
        const current = await findType(tx, ctx.tenantId, param.data.id);
        if (!current) return false;
        // FK komposit hazard.hazard_type_id = SET NULL → aman, tidak ada
        // referensi yang menggantung setelah tipe dihapus.
        await tx
          .delete(typesTable)
          .where(and(eq(typesTable.tenantId, ctx.tenantId), eq(typesTable.id, param.data.id)))
          .returning();
        await auditMutation(tx, ctx, "hazid_hazard_type", param.data.id, "delete", []);
        return true;
      });
      if (!result) return notFound(c, "hazard-types");
      return send(c, ctx.principal, { data: { id: param.data.id, deleted: true } });
    } catch {
      auditReject("hazid-library-delete-type", { status: 500 });
      return apiError(c, 500, "internal", "Gagal menghapus jenis bahaya.");
    }
  },
);

/* --------------------------------- hazards -------------------------------- */

hazidLibrariesRoutes.get(
  "/hazards",
  denyNonHseSession,
  requirePrincipal,
  async (c) => {
    try {
      const ctx = await context(c);
      if (ctx instanceof Response) return ctx;
      const denied = permissionDenied(c, ctx.principal, "hazid.read.all");
      if (denied) return denied;
      const query = hazardListQuery.safeParse(c.req.query());
      if (!query.success) return invalid(c, issuesOf(query.error));

      const result = await withTenantDb(ctx.tenantId, async (tx: any) => {
        const rows = await tx.select().from(hazardsTable).where(eq(hazardsTable.tenantId, ctx.tenantId));
        return listRows(rows as LibraryRow[], query.data, "hazards");
      });
      return send(c, ctx.principal, result);
    } catch {
      auditReject("hazid-library-list-hazards", { status: 500 });
      return apiError(c, 500, "internal", "Gagal memuat pustaka bahaya.");
    }
  },
);

hazidLibrariesRoutes.post(
  "/hazards",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    try {
      const ctx = await context(c);
      if (ctx instanceof Response) return ctx;
      const denied = permissionDenied(c, ctx.principal, "hazid.library.manage");
      if (denied) return denied;
      const body = hazardCreateBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return invalid(c, issuesOf(body.error));

      const result = await withTenantDb(ctx.tenantId, async (tx: any) => {
        const refError = await validateHazardRefs(tx, ctx.tenantId, body.data);
        if (refError) {
          return { status: 400 as const, body: { error: { code: "invalid_reference", message: refError } } };
        }
        const [row] = await tx
          .insert(hazardsTable)
          .values({
            id: randomUUID(),
            tenantId: ctx.tenantId,
            name: body.data.name,
            description: body.data.description ?? null,
            hazardTypeId: body.data.hazardTypeId ?? null,
            standardControls: body.data.standardControls ?? null,
            risks: body.data.risks ?? null,
            photoAttachmentId: body.data.photoAttachmentId ?? null,
            deletedAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          })
          .returning();
        await auditMutation(tx, ctx, "hazid_hazard", row.id, "create", auditFields(body.data));
        return { status: 201 as const, body: { data: serializeHazard(row) } };
      });
      return send(c, ctx.principal, result.body, result.status);
    } catch {
      auditReject("hazid-library-create-hazard", { status: 500 });
      return apiError(c, 500, "internal", "Gagal membuat bahaya.");
    }
  },
);

hazidLibrariesRoutes.get(
  "/hazards/:id",
  denyNonHseSession,
  requirePrincipal,
  async (c) => {
    try {
      const ctx = await context(c);
      if (ctx instanceof Response) return ctx;
      const denied = permissionDenied(c, ctx.principal, "hazid.read.all");
      if (denied) return denied;
      const param = libraryIdParam.safeParse(c.req.param());
      if (!param.success) return invalid(c, issuesOf(param.error));

      const row = await withTenantDb(ctx.tenantId, (tx: any) =>
        findHazard(tx, ctx.tenantId, param.data.id),
      );
      if (!row) return notFound(c, "hazards");
      return send(c, ctx.principal, { data: serializeHazard(row) });
    } catch {
      auditReject("hazid-library-get-hazard", { status: 500 });
      return apiError(c, 500, "internal", "Gagal memuat bahaya.");
    }
  },
);

hazidLibrariesRoutes.patch(
  "/hazards/:id",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    try {
      const ctx = await context(c);
      if (ctx instanceof Response) return ctx;
      const denied = permissionDenied(c, ctx.principal, "hazid.library.manage");
      if (denied) return denied;
      const param = libraryIdParam.safeParse(c.req.param());
      if (!param.success) return invalid(c, issuesOf(param.error));
      const body = hazardPatchBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return invalid(c, issuesOf(body.error));

      const result = await withTenantDb(ctx.tenantId, async (tx: any) => {
        const current = await findHazard(tx, ctx.tenantId, param.data.id);
        if (!current) return { status: 404 as const, body: null };
        const refError = await validateHazardRefs(tx, ctx.tenantId, body.data);
        if (refError) {
          return { status: 400 as const, body: { error: { code: "invalid_reference", message: refError } } };
        }
        const fields = auditFields(body.data);
        const [row] = await tx
          .update(hazardsTable)
          .set({ ...body.data, updatedAt: new Date() })
          .where(
            and(
              eq(hazardsTable.tenantId, ctx.tenantId),
              eq(hazardsTable.id, param.data.id),
              isNull(hazardsTable.deletedAt),
            ),
          )
          .returning();
        await auditMutation(tx, ctx, "hazid_hazard", param.data.id, "update", fields);
        return { status: 200 as const, body: { data: serializeHazard(row) } };
      });
      if (result.status === 404) return notFound(c, "hazards");
      return send(c, ctx.principal, result.body, result.status);
    } catch {
      auditReject("hazid-library-patch-hazard", { status: 500 });
      return apiError(c, 500, "internal", "Gagal mengubah bahaya.");
    }
  },
);

hazidLibrariesRoutes.delete(
  "/hazards/:id",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    try {
      const ctx = await context(c);
      if (ctx instanceof Response) return ctx;
      const denied = permissionDenied(c, ctx.principal, "hazid.library.manage");
      if (denied) return denied;
      const param = libraryIdParam.safeParse(c.req.param());
      if (!param.success) return invalid(c, issuesOf(param.error));

      const result = await withTenantDb(ctx.tenantId, async (tx: any) => {
        const current = await findHazard(tx, ctx.tenantId, param.data.id);
        if (!current) return { status: 404 as const, body: null };
        // D33-13 = A: blok 409 bila masih direferensikan kumpulan/tugas
        // (hazardIds jsonb TIDAK punya FK, jadi dicek eksplisit di sini).
        const sets = await tx
          .select({ hazardIds: setsTable.hazardIds })
          .from(setsTable)
          .where(eq(setsTable.tenantId, ctx.tenantId));
        const tasks = await tx
          .select({ hazardIds: tasksTable.hazardIds })
          .from(tasksTable)
          .where(eq(tasksTable.tenantId, ctx.tenantId));
        const hits = dependencyHits(param.data.id, sets as LibraryRow[], tasks as LibraryRow[]);
        if (hits.sets > 0 || hits.tasks > 0) {
          return {
            status: 409 as const,
            body: { error: { code: "hazard_in_use", message: inUseMessage(hits) } },
          };
        }
        await tx
          .update(hazardsTable)
          .set({ deletedAt: new Date(), updatedAt: new Date() })
          .where(
            and(
              eq(hazardsTable.tenantId, ctx.tenantId),
              eq(hazardsTable.id, param.data.id),
              isNull(hazardsTable.deletedAt),
            ),
          );
        await auditMutation(tx, ctx, "hazid_hazard", param.data.id, "delete", []);
        return { status: 200 as const, body: { data: { id: param.data.id, deleted: true } } };
      });
      if (result.status === 404) return notFound(c, "hazards");
      return send(c, ctx.principal, result.body, result.status);
    } catch {
      auditReject("hazid-library-delete-hazard", { status: 500 });
      return apiError(c, 500, "internal", "Gagal menghapus bahaya.");
    }
  },
);
