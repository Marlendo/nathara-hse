/**
 * SA-HSE-0033 P5/P6/P7/P8 — resource master data HIRA E1 + E2 + E3 + E4:
 *   /v1/hazid-libraries/risk-matrix   GET · PATCH (P8, `tenants.riskMatrix` JSON)
 *   /v1/hazid-libraries/hazard-types  GET/POST · GET/PATCH/DELETE /:id
 *   /v1/hazid-libraries/hazards       GET/POST · GET/PATCH/DELETE /:id
 *   /v1/hazid-libraries/hazard-sets   GET/POST · GET/PATCH/DELETE /:id
 *                                     GET/POST /:id/members · DELETE /:id/members/:hazardId
 *   /v1/hazid-libraries/tasks         GET/POST · GET/PATCH/DELETE /:id
 *                                     GET/POST /:id/members · DELETE /:id/members/:hazardId
 *   /v1/hazid-libraries/assessment-types GET/POST · GET/PATCH/DELETE /:id
 *
 * Guard kanonis A1: `denyNonHseSession` (non-HSE → 403 jelas) →
 * `requirePrincipal` (anon → 401) → `csrfGuard` (mutasi) → permission.
 * Baca = `hazid.read.all`; tulis = `hazid.library.manage` (D33-12 = C,
 * TIDAK memakai `hazid.update` yang adalah permission record HIRA).
 * Pengecualian P8: matriks risiko ditulis admin/HSE memakai permission
 * `admin.settings.manage` yang SUDAH ada (D33-18 = A, NOL permission baru).
 *
 * Semua query di `withTenantDb(tenantId)` dengan tenant dari sesi/prinsipal;
 * id tenant lain → 404. Body strict (server-managed field ditolak 400).
 * Audit DB per mutasi TEPAT SATU baris, tanpa PII (field names only).
 * referensi yang masih dipakai → 409 (D33-13 = A); tugas = soft delete,
 * kumpulan = hard delete (tabel tanpa `deleted_at`). `hazard_ids` jsonb
 * TIDAK punya FK → tiap id wajib divalidasi milik tenant + belum terhapus.
 * NOL migrasi, NOL dependency baru, NOL perubahan enum.
 */
import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { and, eq, isNull } from "drizzle-orm";
import {
  attachments,
  auditLog,
  hazidAssessments,
  hazidAssessmentTasks,
  hazidAssessmentTypes,
  hazidHazardSets,
  hazidHazards,
  hazidHazardTypes,
  hazidLocationTasks,
  hazidTasks,
  tenants,
} from "@beaconhs/db/schema";
import { auditReject } from "../../lib/audit";
import { withTenantDb } from "../../lib/db";
import { apiError, apiHeaders } from "../../lib/http";
import {
  assessmentTypeInUseMessage,
  auditFields,
  dependencyHits,
  inUseMessage,
  listRows,
  memberIds,
  serializeAssessmentType,
  serializeHazard,
  serializeHazardSet,
  serializeHazardType,
  serializeMember,
  serializeTask,
  setInUseMessage,
  taskInUseMessage,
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
  assessmentTypeCreateBody,
  assessmentTypeListQuery,
  assessmentTypePatchBody,
  hazardCreateBody,
  hazardListQuery,
  hazardPatchBody,
  hazardSetCreateBody,
  hazardSetListQuery,
  hazardSetPatchBody,
  hazardTypeCreateBody,
  hazardTypeListQuery,
  hazardTypePatchBody,
  libraryIdParam,
  memberAddBody,
  memberParam,
  riskMatrixBody,
  taskCreateBody,
  taskListQuery,
  taskPatchBody,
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
const assessmentTypesTable: any = hazidAssessmentTypes;
const assessmentsTable: any = hazidAssessments;
const assessmentTasksTable: any = hazidAssessmentTasks;
const locationTasksTable: any = hazidLocationTasks;
const tenantsTable: any = tenants;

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

const NOT_FOUND_MESSAGE: Record<LibraryKind, string> = {
  "hazard-types": "Jenis bahaya tidak ditemukan.",
  hazards: "Bahaya tidak ditemukan.",
  "hazard-sets": "Kumpulan bahaya tidak ditemukan.",
  tasks: "Tugas tidak ditemukan.",
  "assessment-types": "Jenis penilaian tidak ditemukan.",
};

function notFound(c: C, kind: LibraryKind): Response {
  return apiError(c, 404, "not_found", NOT_FOUND_MESSAGE[kind]);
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

async function findSet(tx: any, tenantId: string, id: string): Promise<LibraryRow | null> {
  const [row] = await tx
    .select()
    .from(setsTable)
    .where(and(eq(setsTable.tenantId, tenantId), eq(setsTable.id, id)))
    .limit(1);
  return row ?? null;
}

async function findTask(tx: any, tenantId: string, id: string): Promise<LibraryRow | null> {
  const [row] = await tx
    .select()
    .from(tasksTable)
    .where(and(eq(tasksTable.tenantId, tenantId), eq(tasksTable.id, id)))
    .limit(1);
  // Soft delete selalu dianggap tidak ada (cross-tenant & terhapus → 404).
  return row && row.deletedAt == null ? row : null;
}

/**
 * `hazard_ids` jsonb tidak punya FK: cek setiap id ke tabel bahaya tenant,
 * termasuk soft delete. Mengembalikan id pertama yang tidak valid (atau null).
 */
async function validateHazardIds(
  tx: any,
  tenantId: string,
  ids: readonly string[],
): Promise<string | null> {
  for (const id of [...new Set(ids)]) {
    const [row] = await tx
      .select({ id: hazardsTable.id })
      .from(hazardsTable)
      .where(
        and(
          eq(hazardsTable.tenantId, tenantId),
          eq(hazardsTable.id, id),
          isNull(hazardsTable.deletedAt),
        ),
      )
      .limit(1);
    if (!row) return id;
  }
  return null;
}

async function validateAttachments(
  tx: any,
  tenantId: string,
  ids: readonly (string | null | undefined)[],
): Promise<string | null> {
  for (const id of [...new Set(ids.filter((value): value is string => Boolean(value)))]) {
    const [row] = await tx
      .select({ id: attachmentsTable.id })
      .from(attachmentsTable)
      .where(and(eq(attachmentsTable.tenantId, tenantId), eq(attachmentsTable.id, id)))
      .limit(1);
    if (!row) return id;
  }
  return null;
}

/** D33-13 = A: kumpulan dipakai jenis penilaian aktif → blok 409. */
async function setUseCount(tx: any, tenantId: string, id: string): Promise<number> {
  const rows = await tx
    .select({ id: assessmentTypesTable.id })
    .from(assessmentTypesTable)
    .where(
      and(
        eq(assessmentTypesTable.tenantId, tenantId),
        eq(assessmentTypesTable.defaultHazardSetId, id),
        isNull(assessmentTypesTable.deletedAt),
      ),
    );
  return rows.length;
}

/** D33-13 = A: tugas dipakai assessment / tugas lokasi → blok 409. */
async function taskUseCount(
  tx: any,
  tenantId: string,
  id: string,
): Promise<{ assessments: number; locations: number }> {
  const assessments = await tx
    .select({ id: assessmentTasksTable.id })
    .from(assessmentTasksTable)
    .where(
      and(eq(assessmentTasksTable.tenantId, tenantId), eq(assessmentTasksTable.taskId, id)),
    );
  const locations = await tx
    .select({ id: locationTasksTable.id })
    .from(locationTasksTable)
    .where(and(eq(locationTasksTable.tenantId, tenantId), eq(locationTasksTable.taskId, id)));
  return { assessments: assessments.length, locations: locations.length };
}

/* ---------------------------- assessment types ----------------------------- */

async function findAssessmentType(
  tx: any,
  tenantId: string,
  id: string,
): Promise<LibraryRow | null> {
  const [row] = await tx
    .select()
    .from(assessmentTypesTable)
    .where(and(eq(assessmentTypesTable.tenantId, tenantId), eq(assessmentTypesTable.id, id)))
    .limit(1);
  // Soft delete selalu dianggap tidak ada (cross-tenant & terhapus → 404).
  return row && row.deletedAt == null ? row : null;
}

/** `default_hazard_set_id` wajib milik tenant (tanpa FK lintas-tenant). */
async function validateAssessmentTypeRefs(
  tx: any,
  tenantId: string,
  body: LibraryRow,
): Promise<string | null> {
  if (body.defaultHazardSetId) {
    const [set] = await tx
      .select({ id: setsTable.id })
      .from(setsTable)
      .where(
        and(eq(setsTable.tenantId, tenantId), eq(setsTable.id, body.defaultHazardSetId)),
      )
      .limit(1);
    if (!set) return "Kumpulan bahaya tidak ditemukan di tenant ini.";
  }
  return null;
}

/** D33-13 = A: jenis penilaian dipakai assessment aktif → blok 409. */
async function assessmentTypeUseCount(
  tx: any,
  tenantId: string,
  id: string,
): Promise<number> {
  const rows = await tx
    .select({ id: assessmentsTable.id })
    .from(assessmentsTable)
    .where(
      and(
        eq(assessmentsTable.tenantId, tenantId),
        eq(assessmentsTable.assessmentTypeId, id),
        isNull(assessmentsTable.deletedAt),
      ),
    );
  return rows.length;
}

type MemberKind = "hazard-sets" | "tasks";

function memberTable(kind: MemberKind): any {
  return kind === "hazard-sets" ? setsTable : tasksTable;
}

function memberEntityType(kind: MemberKind): string {
  return kind === "hazard-sets" ? "hazid_hazard_set" : "hazid_task";
}

async function findMemberResource(
  tx: any,
  tenantId: string,
  id: string,
  kind: MemberKind,
): Promise<LibraryRow | null> {
  return kind === "hazard-sets" ? findSet(tx, tenantId, id) : findTask(tx, tenantId, id);
}

async function memberOptions(
  tx: any,
  tenantId: string,
  ids: readonly string[],
): Promise<LibraryRow[]> {
  const members: LibraryRow[] = [];
  for (const id of [...new Set(ids)]) {
    const [row] = await tx
      .select()
      .from(hazardsTable)
      .where(
        and(
          eq(hazardsTable.tenantId, tenantId),
          eq(hazardsTable.id, id),
          isNull(hazardsTable.deletedAt),
        ),
      )
      .limit(1);
    if (row) members.push(serializeMember(row as LibraryRow));
  }
  return members.sort((a, b) => String(a.name).localeCompare(String(b.name)));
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

/* ------------------------------ hazard sets ------------------------------- */

hazidLibrariesRoutes.get(
  "/hazard-sets",
  denyNonHseSession,
  requirePrincipal,
  async (c) => {
    try {
      const ctx = await context(c);
      if (ctx instanceof Response) return ctx;
      const denied = permissionDenied(c, ctx.principal, "hazid.read.all");
      if (denied) return denied;
      const query = hazardSetListQuery.safeParse(c.req.query());
      if (!query.success) return invalid(c, issuesOf(query.error));

      const result = await withTenantDb(ctx.tenantId, async (tx: any) => {
        const rows = await tx.select().from(setsTable).where(eq(setsTable.tenantId, ctx.tenantId));
        return listRows(rows as LibraryRow[], query.data, "hazard-sets");
      });
      return send(c, ctx.principal, result);
    } catch {
      auditReject("hazid-library-list-sets", { status: 500 });
      return apiError(c, 500, "internal", "Gagal memuat kumpulan bahaya.");
    }
  },
);

hazidLibrariesRoutes.post(
  "/hazard-sets",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    try {
      const ctx = await context(c);
      if (ctx instanceof Response) return ctx;
      const denied = permissionDenied(c, ctx.principal, "hazid.library.manage");
      if (denied) return denied;
      const body = hazardSetCreateBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return invalid(c, issuesOf(body.error));

      const result = await withTenantDb(ctx.tenantId, async (tx: any) => {
        const ids = [...new Set(body.data.hazardIds ?? [])];
        const invalidId = await validateHazardIds(tx, ctx.tenantId, ids);
        if (invalidId) {
          return {
            status: 400 as const,
            body: { error: { code: "invalid_reference", message: "Bahaya tidak ditemukan di tenant ini." } },
          };
        }
        const [row] = await tx
          .insert(setsTable)
          .values({
            id: randomUUID(),
            tenantId: ctx.tenantId,
            name: body.data.name,
            description: body.data.description ?? null,
            hazardIds: ids,
            createdAt: new Date(),
            updatedAt: new Date(),
          })
          .returning();
        await auditMutation(tx, ctx, "hazid_hazard_set", row.id, "create", auditFields(body.data));
        return { status: 201 as const, body: { data: serializeHazardSet(row) } };
      });
      return send(c, ctx.principal, result.body, result.status);
    } catch {
      auditReject("hazid-library-create-set", { status: 500 });
      return apiError(c, 500, "internal", "Gagal membuat kumpulan bahaya.");
    }
  },
);

hazidLibrariesRoutes.get(
  "/hazard-sets/:id",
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
        findSet(tx, ctx.tenantId, param.data.id),
      );
      if (!row) return notFound(c, "hazard-sets");
      return send(c, ctx.principal, { data: serializeHazardSet(row) });
    } catch {
      auditReject("hazid-library-get-set", { status: 500 });
      return apiError(c, 500, "internal", "Gagal memuat kumpulan bahaya.");
    }
  },
);

hazidLibrariesRoutes.patch(
  "/hazard-sets/:id",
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
      const body = hazardSetPatchBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return invalid(c, issuesOf(body.error));

      const result = await withTenantDb(ctx.tenantId, async (tx: any) => {
        const current = await findSet(tx, ctx.tenantId, param.data.id);
        if (!current) return { status: 404 as const, body: null };
        if (body.data.hazardIds !== undefined) {
          const invalidId = await validateHazardIds(tx, ctx.tenantId, body.data.hazardIds);
          if (invalidId) {
            return {
              status: 400 as const,
              body: { error: { code: "invalid_reference", message: "Bahaya tidak ditemukan di tenant ini." } },
            };
          }
        }
        const fields = auditFields(body.data);
        const [row] = await tx
          .update(setsTable)
          .set({
            ...body.data,
            hazardIds:
              body.data.hazardIds !== undefined
                ? [...new Set(body.data.hazardIds)]
                : memberIds(current),
            updatedAt: new Date(),
          })
          .where(and(eq(setsTable.tenantId, ctx.tenantId), eq(setsTable.id, param.data.id)))
          .returning();
        await auditMutation(tx, ctx, "hazid_hazard_set", param.data.id, "update", fields);
        return { status: 200 as const, body: { data: serializeHazardSet(row) } };
      });
      if (result.status === 404) return notFound(c, "hazard-sets");
      return send(c, ctx.principal, result.body, result.status);
    } catch {
      auditReject("hazid-library-patch-set", { status: 500 });
      return apiError(c, 500, "internal", "Gagal mengubah kumpulan bahaya.");
    }
  },
);

hazidLibrariesRoutes.delete(
  "/hazard-sets/:id",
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
        const current = await findSet(tx, ctx.tenantId, param.data.id);
        if (!current) return { status: 404 as const, body: null };
        // D33-13 = A: tabel tanpa deleted_at → hard delete, tapi blok bila
        // masih dipakai jenis penilaian (FK komposit default_hazard_set_id).
        const used = await setUseCount(tx, ctx.tenantId, param.data.id);
        if (used > 0) {
          return {
            status: 409 as const,
            body: { error: { code: "hazard_set_in_use", message: setInUseMessage(used) } },
          };
        }
        await tx
          .delete(setsTable)
          .where(and(eq(setsTable.tenantId, ctx.tenantId), eq(setsTable.id, param.data.id)))
          .returning();
        await auditMutation(tx, ctx, "hazid_hazard_set", param.data.id, "delete", []);
        return { status: 200 as const, body: { data: { id: param.data.id, deleted: true } } };
      });
      if (result.status === 404) return notFound(c, "hazard-sets");
      return send(c, ctx.principal, result.body, result.status);
    } catch {
      auditReject("hazid-library-delete-set", { status: 500 });
      return apiError(c, 500, "internal", "Gagal menghapus kumpulan bahaya.");
    }
  },
);

/* --------------------------- anggota kumpulan ----------------------------- */

/** Daftar bahaya anggota (hanya nama + id, sesuai urutan nama). */
async function memberList(c: C, ctx: Ctx, id: string, kind: MemberKind): Promise<Response> {
  const denied = permissionDenied(c, ctx.principal, "hazid.read.all");
  if (denied) return denied;
  const options = await withTenantDb(ctx.tenantId, async (tx: any) => {
    const row = await findMemberResource(tx, ctx.tenantId, id, kind);
    if (!row) return null;
    return memberOptions(tx, ctx.tenantId, memberIds(row));
  });
  if (!options) return notFound(c, kind);
  return send(c, ctx.principal, { data: options });
}

/** Tambah/lepas satu anggota; satu baris audit `update` per mutasi. */
function registerMemberRoutes(kind: MemberKind, path: string) {
  hazidLibrariesRoutes.get(
    `${path}/:id/members`,
    denyNonHseSession,
    requirePrincipal,
    async (c) => {
      try {
        const ctx = await context(c);
        if (ctx instanceof Response) return ctx;
        const param = libraryIdParam.safeParse(c.req.param());
        if (!param.success) return invalid(c, issuesOf(param.error));
        return await memberList(c, ctx, param.data.id, kind);
      } catch {
        auditReject("hazid-library-list-members", { status: 500 });
        return apiError(c, 500, "internal", "Gagal memuat anggota.");
      }
    },
  );

  hazidLibrariesRoutes.post(
    `${path}/:id/members`,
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
        const body = memberAddBody.safeParse(await c.req.json().catch(() => null));
        if (!body.success) return invalid(c, issuesOf(body.error));

        const result = await withTenantDb(ctx.tenantId, async (tx: any) => {
          const current = await findMemberResource(tx, ctx.tenantId, param.data.id, kind);
          if (!current) return { status: 404 as const, body: null };
          const invalidId = await validateHazardIds(tx, ctx.tenantId, [body.data.hazardId]);
          if (invalidId) {
            return {
              status: 400 as const,
              body: { error: { code: "invalid_reference", message: "Bahaya tidak ditemukan di tenant ini." } },
            };
          }
          const ids = memberIds(current);
          if (ids.includes(body.data.hazardId)) {
            return {
              status: 409 as const,
              body: { error: { code: "already_member", message: "Bahaya sudah menjadi anggota." } },
            };
          }
          const [row] = await tx
            .update(memberTable(kind))
            .set({ hazardIds: [...ids, body.data.hazardId], updatedAt: new Date() })
            .where(
              and(
                eq(memberTable(kind).tenantId, ctx.tenantId),
                eq(memberTable(kind).id, param.data.id),
              ),
            )
            .returning();
          await auditMutation(tx, ctx, memberEntityType(kind), param.data.id, "update", [
            "hazardIds",
          ]);
          const data = kind === "hazard-sets" ? serializeHazardSet(row) : serializeTask(row);
          return { status: 200 as const, body: { data } };
        });
        if (result.status === 404) return notFound(c, kind);
        return send(c, ctx.principal, result.body, result.status);
      } catch {
        auditReject("hazid-library-add-member", { status: 500 });
        return apiError(c, 500, "internal", "Gagal menambah anggota.");
      }
    },
  );

  hazidLibrariesRoutes.delete(
    `${path}/:id/members/:hazardId`,
    denyNonHseSession,
    requirePrincipal,
    csrfGuard,
    async (c) => {
      try {
        const ctx = await context(c);
        if (ctx instanceof Response) return ctx;
        const denied = permissionDenied(c, ctx.principal, "hazid.library.manage");
        if (denied) return denied;
        const param = memberParam.safeParse(c.req.param());
        if (!param.success) return invalid(c, issuesOf(param.error));

        const result = await withTenantDb(ctx.tenantId, async (tx: any) => {
          const current = await findMemberResource(tx, ctx.tenantId, param.data.id, kind);
          if (!current) return { status: 404 as const, body: null };
          const ids = memberIds(current);
          if (!ids.includes(param.data.hazardId)) {
            return {
              status: 404 as const,
              body: {
                error: { code: "not_found", message: "Anggota tidak ditemukan pada kumpulan ini." },
              },
            };
          }
          const [row] = await tx
            .update(memberTable(kind))
            .set({ hazardIds: ids.filter((id) => id !== param.data.hazardId), updatedAt: new Date() })
            .where(
              and(
                eq(memberTable(kind).tenantId, ctx.tenantId),
                eq(memberTable(kind).id, param.data.id),
              ),
            )
            .returning();
          await auditMutation(tx, ctx, memberEntityType(kind), param.data.id, "update", [
            "hazardIds",
          ]);
          const data = kind === "hazard-sets" ? serializeHazardSet(row) : serializeTask(row);
          return { status: 200 as const, body: { data } };
        });
        if (result.status === 404) {
          return send(c, ctx.principal, result.body, 404);
        }
        return send(c, ctx.principal, result.body, result.status);
      } catch {
        auditReject("hazid-library-remove-member", { status: 500 });
        return apiError(c, 500, "internal", "Gagal melepas anggota.");
      }
    },
  );
}

registerMemberRoutes("hazard-sets", "/hazard-sets");

/* --------------------------------- tasks ---------------------------------- */

hazidLibrariesRoutes.get(
  "/tasks",
  denyNonHseSession,
  requirePrincipal,
  async (c) => {
    try {
      const ctx = await context(c);
      if (ctx instanceof Response) return ctx;
      const denied = permissionDenied(c, ctx.principal, "hazid.read.all");
      if (denied) return denied;
      const query = taskListQuery.safeParse(c.req.query());
      if (!query.success) return invalid(c, issuesOf(query.error));

      const result = await withTenantDb(ctx.tenantId, async (tx: any) => {
        const rows = await tx.select().from(tasksTable).where(eq(tasksTable.tenantId, ctx.tenantId));
        return listRows(rows as LibraryRow[], query.data, "tasks");
      });
      return send(c, ctx.principal, result);
    } catch {
      auditReject("hazid-library-list-tasks", { status: 500 });
      return apiError(c, 500, "internal", "Gagal memuat pustaka tugas.");
    }
  },
);

hazidLibrariesRoutes.post(
  "/tasks",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    try {
      const ctx = await context(c);
      if (ctx instanceof Response) return ctx;
      const denied = permissionDenied(c, ctx.principal, "hazid.library.manage");
      if (denied) return denied;
      const body = taskCreateBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return invalid(c, issuesOf(body.error));

      const result = await withTenantDb(ctx.tenantId, async (tx: any) => {
        const ids = [...new Set(body.data.hazardIds ?? [])];
        const invalidHazard = await validateHazardIds(tx, ctx.tenantId, ids);
        if (invalidHazard) {
          return {
            status: 400 as const,
            body: { error: { code: "invalid_reference", message: "Bahaya tidak ditemukan di tenant ini." } },
          };
        }
        const invalidDoc = await validateAttachments(tx, ctx.tenantId, [
          body.data.swpDocumentId,
          body.data.sjpDocumentId,
        ]);
        if (invalidDoc) {
          return {
            status: 400 as const,
            body: { error: { code: "invalid_reference", message: "Dokumen tidak ditemukan di tenant ini." } },
          };
        }
        const [row] = await tx
          .insert(tasksTable)
          .values({
            id: randomUUID(),
            tenantId: ctx.tenantId,
            name: body.data.name,
            description: body.data.description ?? null,
            hazardIds: ids,
            controls: body.data.controls ?? null,
            swpDocumentId: body.data.swpDocumentId ?? null,
            sjpDocumentId: body.data.sjpDocumentId ?? null,
            preLikelihood: body.data.preLikelihood ?? null,
            preSeverity: body.data.preSeverity ?? null,
            postLikelihood: body.data.postLikelihood ?? null,
            postSeverity: body.data.postSeverity ?? null,
            deletedAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          })
          .returning();
        await auditMutation(tx, ctx, "hazid_task", row.id, "create", auditFields(body.data));
        return { status: 201 as const, body: { data: serializeTask(row) } };
      });
      return send(c, ctx.principal, result.body, result.status);
    } catch {
      auditReject("hazid-library-create-task", { status: 500 });
      return apiError(c, 500, "internal", "Gagal membuat tugas.");
    }
  },
);

hazidLibrariesRoutes.get(
  "/tasks/:id",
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
        findTask(tx, ctx.tenantId, param.data.id),
      );
      if (!row) return notFound(c, "tasks");
      return send(c, ctx.principal, { data: serializeTask(row) });
    } catch {
      auditReject("hazid-library-get-task", { status: 500 });
      return apiError(c, 500, "internal", "Gagal memuat tugas.");
    }
  },
);

hazidLibrariesRoutes.patch(
  "/tasks/:id",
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
      const body = taskPatchBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return invalid(c, issuesOf(body.error));

      const result = await withTenantDb(ctx.tenantId, async (tx: any) => {
        const current = await findTask(tx, ctx.tenantId, param.data.id);
        if (!current) return { status: 404 as const, body: null };
        if (body.data.hazardIds !== undefined) {
          const invalidHazard = await validateHazardIds(tx, ctx.tenantId, body.data.hazardIds);
          if (invalidHazard) {
            return {
              status: 400 as const,
              body: { error: { code: "invalid_reference", message: "Bahaya tidak ditemukan di tenant ini." } },
            };
          }
        }
        const invalidDoc = await validateAttachments(tx, ctx.tenantId, [
          body.data.swpDocumentId,
          body.data.sjpDocumentId,
        ]);
        if (invalidDoc) {
          return {
            status: 400 as const,
            body: { error: { code: "invalid_reference", message: "Dokumen tidak ditemukan di tenant ini." } },
          };
        }
        const fields = auditFields(body.data);
        const [row] = await tx
          .update(tasksTable)
          .set({
            ...body.data,
            hazardIds:
              body.data.hazardIds !== undefined
                ? [...new Set(body.data.hazardIds)]
                : memberIds(current),
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(tasksTable.tenantId, ctx.tenantId),
              eq(tasksTable.id, param.data.id),
              isNull(tasksTable.deletedAt),
            ),
          )
          .returning();
        await auditMutation(tx, ctx, "hazid_task", param.data.id, "update", fields);
        return { status: 200 as const, body: { data: serializeTask(row) } };
      });
      if (result.status === 404) return notFound(c, "tasks");
      return send(c, ctx.principal, result.body, result.status);
    } catch {
      auditReject("hazid-library-patch-task", { status: 500 });
      return apiError(c, 500, "internal", "Gagal mengubah tugas.");
    }
  },
);

hazidLibrariesRoutes.delete(
  "/tasks/:id",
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
        const current = await findTask(tx, ctx.tenantId, param.data.id);
        if (!current) return { status: 404 as const, body: null };
        // D33-13 = A: pakai assessment / tugas lokasi → blok 409.
        const hits = await taskUseCount(tx, ctx.tenantId, param.data.id);
        if (hits.assessments > 0 || hits.locations > 0) {
          return {
            status: 409 as const,
            body: { error: { code: "task_in_use", message: taskInUseMessage(hits) } },
          };
        }
        await tx
          .update(tasksTable)
          .set({ deletedAt: new Date(), updatedAt: new Date() })
          .where(
            and(
              eq(tasksTable.tenantId, ctx.tenantId),
              eq(tasksTable.id, param.data.id),
              isNull(tasksTable.deletedAt),
            ),
          );
        await auditMutation(tx, ctx, "hazid_task", param.data.id, "delete", []);
        return { status: 200 as const, body: { data: { id: param.data.id, deleted: true } } };
      });
      if (result.status === 404) return notFound(c, "tasks");
      return send(c, ctx.principal, result.body, result.status);
    } catch {
      auditReject("hazid-library-delete-task", { status: 500 });
      return apiError(c, 500, "internal", "Gagal menghapus tugas.");
    }
  },
);

registerMemberRoutes("tasks", "/tasks");

/* ---------------------------- assessment types ----------------------------- */

hazidLibrariesRoutes.get(
  "/assessment-types",
  denyNonHseSession,
  requirePrincipal,
  async (c) => {
    try {
      const ctx = await context(c);
      if (ctx instanceof Response) return ctx;
      const denied = permissionDenied(c, ctx.principal, "hazid.read.all");
      if (denied) return denied;
      const query = assessmentTypeListQuery.safeParse(c.req.query());
      if (!query.success) return invalid(c, issuesOf(query.error));

      const result = await withTenantDb(ctx.tenantId, async (tx: any) => {
        const rows = await tx
          .select()
          .from(assessmentTypesTable)
          .where(eq(assessmentTypesTable.tenantId, ctx.tenantId));
        return listRows(rows as LibraryRow[], query.data, "assessment-types");
      });
      return send(c, ctx.principal, result);
    } catch {
      auditReject("hazid-library-list-assessment-types", { status: 500 });
      return apiError(c, 500, "internal", "Gagal memuat jenis penilaian.");
    }
  },
);

hazidLibrariesRoutes.post(
  "/assessment-types",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    try {
      const ctx = await context(c);
      if (ctx instanceof Response) return ctx;
      const denied = permissionDenied(c, ctx.principal, "hazid.library.manage");
      if (denied) return denied;
      const body = assessmentTypeCreateBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return invalid(c, issuesOf(body.error));

      const result = await withTenantDb(ctx.tenantId, async (tx: any) => {
        const refError = await validateAssessmentTypeRefs(tx, ctx.tenantId, body.data);
        if (refError) {
          return {
            status: 400 as const,
            body: { error: { code: "invalid_reference", message: refError } },
          };
        }
        const [duplicate] = await tx
          .select({ id: assessmentTypesTable.id })
          .from(assessmentTypesTable)
          .where(
            and(
              eq(assessmentTypesTable.tenantId, ctx.tenantId),
              eq(assessmentTypesTable.name, body.data.name),
            ),
          )
          .limit(1);
        if (duplicate) {
          return {
            status: 409 as const,
            body: {
              error: {
                code: "duplicate_name",
                message: "Jenis penilaian dengan nama ini sudah ada.",
              },
            },
          };
        }
        const [row] = await tx
          .insert(assessmentTypesTable)
          .values({
            id: randomUUID(),
            tenantId: ctx.tenantId,
            name: body.data.name,
            description: body.data.description ?? null,
            style: body.data.style ?? "task_based",
            hasPPE: body.data.hasPPE ?? true,
            hasQuestions: body.data.hasQuestions ?? true,
            hasRiskRatings: body.data.hasRiskRatings ?? true,
            defaultHazardSetId: body.data.defaultHazardSetId ?? null,
            availableToGroupIds: [],
            deletedAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          })
          .returning();
        await auditMutation(
          tx,
          ctx,
          "hazid_assessment_type",
          row.id,
          "create",
          auditFields(body.data),
        );
        return { status: 201 as const, body: { data: serializeAssessmentType(row) } };
      });
      return send(c, ctx.principal, result.body, result.status);
    } catch {
      auditReject("hazid-library-create-assessment-type", { status: 500 });
      return apiError(c, 500, "internal", "Gagal membuat jenis penilaian.");
    }
  },
);

hazidLibrariesRoutes.get(
  "/assessment-types/:id",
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
        findAssessmentType(tx, ctx.tenantId, param.data.id),
      );
      if (!row) return notFound(c, "assessment-types");
      return send(c, ctx.principal, { data: serializeAssessmentType(row) });
    } catch {
      auditReject("hazid-library-get-assessment-type", { status: 500 });
      return apiError(c, 500, "internal", "Gagal memuat jenis penilaian.");
    }
  },
);

hazidLibrariesRoutes.patch(
  "/assessment-types/:id",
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
      const body = assessmentTypePatchBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return invalid(c, issuesOf(body.error));

      const result = await withTenantDb(ctx.tenantId, async (tx: any) => {
        const current = await findAssessmentType(tx, ctx.tenantId, param.data.id);
        if (!current) return { status: 404 as const, body: null };
        const refError = await validateAssessmentTypeRefs(tx, ctx.tenantId, body.data);
        if (refError) {
          return {
            status: 400 as const,
            body: { error: { code: "invalid_reference", message: refError } },
          };
        }
        if (body.data.name && body.data.name !== current.name) {
          const [duplicate] = await tx
            .select({ id: assessmentTypesTable.id })
            .from(assessmentTypesTable)
            .where(
              and(
                eq(assessmentTypesTable.tenantId, ctx.tenantId),
                eq(assessmentTypesTable.name, body.data.name),
              ),
            )
            .limit(1);
          if (duplicate) {
            return {
              status: 409 as const,
              body: {
                error: {
                  code: "duplicate_name",
                  message: "Jenis penilaian dengan nama ini sudah ada.",
                },
              },
            };
          }
        }
        const fields = auditFields(body.data);
        const [row] = await tx
          .update(assessmentTypesTable)
          .set({ ...body.data, updatedAt: new Date() })
          .where(
            and(
              eq(assessmentTypesTable.tenantId, ctx.tenantId),
              eq(assessmentTypesTable.id, param.data.id),
              isNull(assessmentTypesTable.deletedAt),
            ),
          )
          .returning();
        await auditMutation(
          tx,
          ctx,
          "hazid_assessment_type",
          param.data.id,
          "update",
          fields,
        );
        return { status: 200 as const, body: { data: serializeAssessmentType(row) } };
      });
      if (result.status === 404) return notFound(c, "assessment-types");
      return send(c, ctx.principal, result.body, result.status);
    } catch {
      auditReject("hazid-library-patch-assessment-type", { status: 500 });
      return apiError(c, 500, "internal", "Gagal mengubah jenis penilaian.");
    }
  },
);

hazidLibrariesRoutes.delete(
  "/assessment-types/:id",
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
        const current = await findAssessmentType(tx, ctx.tenantId, param.data.id);
        if (!current) return { status: 404 as const, body: null };
        // D33-13 = A: blok 409 bila masih dipakai assessment aktif.
        const used = await assessmentTypeUseCount(tx, ctx.tenantId, param.data.id);
        if (used > 0) {
          return {
            status: 409 as const,
            body: {
              error: {
                code: "assessment_type_in_use",
                message: assessmentTypeInUseMessage(used),
              },
            },
          };
        }
        await tx
          .update(assessmentTypesTable)
          .set({ deletedAt: new Date(), updatedAt: new Date() })
          .where(
            and(
              eq(assessmentTypesTable.tenantId, ctx.tenantId),
              eq(assessmentTypesTable.id, param.data.id),
              isNull(assessmentTypesTable.deletedAt),
            ),
          );
        await auditMutation(tx, ctx, "hazid_assessment_type", param.data.id, "delete", []);
        return { status: 200 as const, body: { data: { id: param.data.id, deleted: true } } };
      });
      if (result.status === 404) return notFound(c, "assessment-types");
      return send(c, ctx.principal, result.body, result.status);
    } catch {
      auditReject("hazid-library-delete-assessment-type", { status: 500 });
      return apiError(c, 500, "internal", "Gagal menghapus jenis penilaian.");
    }
  },
);

/* ------------------------------- risk matrix (P8) -------------------------- */

/**
 * E4 — matriks risiko = `tenants.riskMatrix` JSON per tenant, BUKAN tabel.
 * Baca `hazid.read.all`; tulis `admin.settings.manage` (D33-18 = A).
 * Satu baris audit per PATCH, field names only (tanpa PII/isi matriks).
 * Tidak ada cache: P4 risk-summary membaca kolom yang sama tiap request.
 */
hazidLibrariesRoutes.get(
  "/risk-matrix",
  denyNonHseSession,
  requirePrincipal,
  async (c) => {
    try {
      const ctx = await context(c);
      if (ctx instanceof Response) return ctx;
      const denied = permissionDenied(c, ctx.principal, "hazid.read.all");
      if (denied) return denied;

      const data = await withTenantDb(ctx.tenantId, async (tx: any) => {
        const [row] = await tx
          .select({ riskMatrix: tenantsTable.riskMatrix })
          .from(tenantsTable)
          .where(eq(tenantsTable.id, ctx.tenantId))
          .limit(1);
        return row?.riskMatrix ?? null;
      });
      return send(c, ctx.principal, { data, configured: data != null });
    } catch {
      auditReject("hazid-library-get-risk-matrix", { status: 500 });
      return apiError(c, 500, "internal", "Gagal memuat matriks risiko.");
    }
  },
);

hazidLibrariesRoutes.patch(
  "/risk-matrix",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    try {
      const ctx = await context(c);
      if (ctx instanceof Response) return ctx;
      // D33-18 = A: permission SUDAH ada di katalog, tidak ada permission baru.
      const denied = permissionDenied(c, ctx.principal, "admin.settings.manage");
      if (denied) return denied;
      const body = riskMatrixBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return invalid(c, issuesOf(body.error));

      const updated = await withTenantDb(ctx.tenantId, async (tx: any) => {
        const [row] = await tx
          .update(tenantsTable)
          .set({ riskMatrix: body.data, updatedAt: new Date() })
          .where(eq(tenantsTable.id, ctx.tenantId))
          .returning({ riskMatrix: tenantsTable.riskMatrix });
        await auditMutation(tx, ctx, "tenant_risk_matrix", ctx.tenantId, "update", [
          "axes",
          "cells",
        ]);
        return row?.riskMatrix ?? body.data;
      });
      return send(c, ctx.principal, { data: updated, configured: true, updated: true });
    } catch {
      auditReject("hazid-library-patch-risk-matrix", { status: 500 });
      return apiError(c, 500, "internal", "Gagal menyimpan matriks risiko.");
    }
  },
);
