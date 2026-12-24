/**
 * SA-HSE-0016 §5e — endpoint umum G1 (non-HSE 200, HSE 200).
 *
 * Default-deny: G1 = sesi+sub+email (TANPA peran) + permission MINIMAL.
 * SETIAP query dipaksa `milik-sendiri` di BE (tenant + owner), termasuk bila
 * FE tidak mengirim `?scope=mine`. `?scope=all` ditolak 403. Tidak ada
 * ekspor, lampiran, atau akses ke entitas tanpa kolom pemilik.
 *
 * SA-HSE-0027 P1-NA — mutasi/baca detail G1 milik-sendiri di file ini
 * (insiden pelapor, HIRA crew, CAPA owner) dengan kepemilikan di SQL.
 * Guard A1 (`admin`+`HSE`) TIDAK dilonggarkan; sesi admin/HSE DITOLAK di
 * rute non-admin baru ini (D-N12 B). Data orang lain → 404 (D-N6 A);
 * 403 hanya untuk mapping/role. Field server-managed ditolak 400.
 */
import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { and, count, desc, eq, ilike, inArray, isNull, or } from "drizzle-orm";
import { z } from "zod";
import * as schema from "@beaconhs/db/schema";
import { auditReject } from "../../lib/audit";
import { HSE_REQUIRED_ROLE, HSE_REQUIRED_SCOPE } from "../../lib/config";
import { getAdminDb, withTenantDb } from "../../lib/db";
import { apiError, apiHeaders } from "../../lib/http";
import { MINE_SPECS, mineWhere, type MineContext, type MineSpec } from "../../lib/general-scope";
import { parseEntityQuery, safeRow } from "../../lib/entity-registry";
import {
  canEditHazidDraft,
  canSubmitHazidDraft,
  hazidDisplayState,
  hazidStatusFilter,
  isHazidActive,
  isHazidStateFilter,
  withHazidState,
} from "../../lib/hazid-state";
import { hazidReference } from "../../lib/hazid-workflow";
import { incidentReference, isIncidentStatus } from "../../lib/incident-workflow";
import { reporterViewInTx } from "../../lib/incident-reporter";
import { attachCapaVerifierInTx } from "../../lib/capa-people";
import { attachInspectionPeopleInTx } from "../../lib/inspection-people";
import { attachDocumentPeopleInTx } from "../../lib/document-people";
import { attachEquipmentHolderInTx } from "../../lib/equipment-people";
import { ApiWriteError } from "../../lib/idempotency";
import {
  csrfGuard,
  generalTenantUserFor,
  hasPermission,
  requireGeneralPrincipal,
  type GeneralPrincipal,
  type Principal,
  type PrincipalEnv,
} from "../../lib/principal";
import { r2Configured } from "../../lib/r2";
import { SignatureInkError, decodeSignatureDataUrl } from "../../lib/signature-ink";
import {
  CA_STATUSES,
  DOCUMENT_STATUSES,
  EQUIPMENT_STATUSES,
  INCIDENT_SEVERITIES,
  INCIDENT_TYPES,
  INSPECTION_STATUSES,
  signatureSignBody,
} from "../../schemas/batch2";
import { signSignatureRow } from "./hazard-signatures";

export const generalRoutes = new Hono<PrincipalEnv>();

const PER_GROUP_LIMIT = 5;
const TABLES = schema as unknown as Record<string, any>;

type GroupType =
  | "incidents"
  | "corrective_actions"
  | "inspections"
  | "people"
  | "documents"
  | "equipment"
  | "hazid_assessments"
  | "training";

const SEARCH_GROUPS: ReadonlyArray<{ type: GroupType; entity: string }> = [
  { type: "incidents", entity: "incidents" },
  { type: "corrective_actions", entity: "corrective-actions" },
  { type: "inspections", entity: "inspections" },
  { type: "people", entity: "people" },
  { type: "documents", entity: "documents" },
  { type: "equipment", entity: "equipment" },
  { type: "hazid_assessments", entity: "hazard-assessments" },
  { type: "training", entity: "training" },
];

function rejectScope(c: Parameters<typeof apiError>[0]) {
  return apiError(c, 403, "forbidden", "Cakupan data hanya milik-sendiri.");
}

/**
 * SA-HSE §54a P1 — seluruh query data G1 menyentuh tabel FORCE RLS. Buka
 * transaksi dengan `set_config('app.tenant_id', …, true)` dari mapping SESİ
 * (`MyContext`), BUKAN body/query klien. `true` = transaction-local → reset
 * otomatis saat commit/rollback, tidak bocor ke request lain pada pool.
 */
function ctxDb<T>(ctx: { tenantId: string }, fn: (tx: any) => Promise<T>): Promise<T> {
  return withTenantDb(ctx.tenantId, fn);
}

async function mineContext(principal: GeneralPrincipal): Promise<MineContext | null> {
  const tenant = await generalTenantUserFor(principal);
  if (!tenant) return null;
  return {
    tenantId: tenant.tenantId,
    tenantUserId: tenant.tenantUserId,
    userId: principal.session.userId,
  };
}

async function resolvePersonIds(ctx: MineContext): Promise<string[]> {
  const people = TABLES.people;
  if (!people?.userId || !people?.id) return [];
  // SA-HSE-0029 §6.8 — rantai identitas milik-sesi (tenant + user dari sesi,
  // predikat eksplisit): `getAdminDb()` agar terlihat meski `getDb()` FORCE RLS
  // tanpa `app.tenant_id`. Data bisnis lain lewat `ctxDb()` (GUC dari sesi).
  const rows = await (getAdminDb() as any)
    .select({ id: people.id })
    .from(people)
    .where(and(eq(people.tenantId, ctx.tenantId), eq(people.userId, ctx.userId)))
    .limit(200);
  return rows.map((row: any) => String(row.id));
}

async function ctxFor(principal: GeneralPrincipal, spec: MineSpec): Promise<MineContext | null> {
  const ctx = await mineContext(principal);
  if (!ctx) return null;
  if (spec.kind === "person") ctx.personIds = await resolvePersonIds(ctx);
  return ctx;
}

/** GET /v1/general/entities/:entity?scope=mine&limit&offset&q */
generalRoutes.get("/entities/:entity", requireGeneralPrincipal, async (c) => {
  const principal = c.get("principal") as GeneralPrincipal;
  if (!hasPermission(principal, "entity.read.mine")) return rejectScope(c);
  if (c.req.query("scope") && c.req.query("scope") !== "mine") return rejectScope(c);

  const entity = c.req.param("entity");
  const spec = MINE_SPECS[entity];
  const table = spec ? TABLES[spec.table] : null;
  if (!spec || !table?.[spec.ownerColumn]) {
    apiHeaders(c, principal);
    return apiError(c, 404, "not_found", `Entitas "${entity}" tidak tersedia untuk akun ini.`);
  }
  const ctx = await ctxFor(principal, spec);
  if (!ctx) {
    apiHeaders(c, principal);
    return c.json({ entity, data: [], total: 0, limit: 50, offset: 0 });
  }

  const query = parseEntityQuery(c.req.query() as Record<string, string>);
  const where = mineWhere(table, spec, ctx, query.q);
  return ctxDb(ctx, async (db: any) => {
    const [rows, totals] = await Promise.all([
      db.select().from(table).where(where).limit(query.limit).offset(query.offset),
      db.select({ c: count() }).from(table).where(where),
    ]);
    apiHeaders(c, principal);
    return c.json({
      entity,
      data: rows.map(safeRow),
      total: Number(totals[0]?.c ?? 0),
      limit: query.limit,
      offset: query.offset,
    });
  });
});

/** GET /v1/general/search?q=&scope=mine — 6 grup, semua ter-scope pemilik. */
generalRoutes.get("/search", requireGeneralPrincipal, async (c) => {
  const principal = c.get("principal") as GeneralPrincipal;
  if (!hasPermission(principal, "search.read.mine")) return rejectScope(c);
  if (c.req.query("scope") && c.req.query("scope") !== "mine") return rejectScope(c);

  const q = (c.req.query("q") ?? "").trim().slice(0, 200);
  if (q.length < 2) {
    apiHeaders(c, principal);
    return c.json({ q, groups: [] });
  }
  const groups = await Promise.all(
    SEARCH_GROUPS.map(async ({ type, entity }) => {
      const spec = MINE_SPECS[entity];
      const table = spec ? TABLES[spec.table] : null;
      const base = { type, total: 0, items: [] as Array<Record<string, unknown>> };
      if (!spec || !table?.[spec.ownerColumn]) return base;
      const ctx = await ctxFor(principal, spec);
      if (!ctx) return base;
      const where = mineWhere(table, spec, ctx, q);
      return ctxDb(ctx, async (db: any) => {
        const [rows, totals] = await Promise.all([
          db.select().from(table).where(where).limit(PER_GROUP_LIMIT),
          db.select({ c: count() }).from(table).where(where),
        ]);
        const labelCol: string | undefined = spec.search[0];
        const subCol: string | undefined = spec.search[1];
        return {
          type,
          total: Number(totals[0]?.c ?? 0),
          items: rows.map((row: any) => ({
            id: String(row.id),
            label: String(
              (labelCol ? row[labelCol] : undefined) ?? row.title ?? row.reference ?? row.id ?? "",
            ),
            sublabel: subCol && row[subCol] ? String(row[subCol]) : undefined,
            href: spec.href,
          })),
        };
      });
    }),
  );
  apiHeaders(c, principal);
  return c.json({ q, groups });
});

/* ============================================================================
 * SA-HSE-0027 §8.2 P1-NA-1..4 — jalur non-admin G1 (`/workspace`).
 * Keputusan PM: D-N1 A/B, D-N2 manual-only SA-HSE-0031 (`tenant_users`
 * hanya dibuat admin secara eksplisit dari Organisasi; login tidak pernah
 * membuat/mengaktifkan `tenant_users`; banner bila belum ada baris/baris
 * nonaktif),
 * D-N3 B, D-N4 A, D-N5 B, D-N6 A, D-N7 A, D-N8 A, D-N11 B, D-N12 B.
 * Kepemilikan ditegakkan di SQL (`WHERE tenant + owner`); body klien tidak
 * pernah dipercaya untuk tenant/owner/reference/status awal.
 * ========================================================================== */

const incidentsTable: any = (schema as any).incidents;
const capaTable: any = (schema as any).correctiveActions;
const inspectionTable: any = (schema as any).inspectionRecords;
const documentsTable: any = (schema as any).documents;
const equipmentTable: any = (schema as any).equipmentItems;
const assessmentTable: any = (schema as any).hazidAssessments;
const assessmentTypesTable: any = (schema as any).hazidAssessmentTypes;
const signatureTable: any = (schema as any).hazidAssessmentSignatures;
const assessmentHazardsTable: any = (schema as any).hazidAssessmentHazards;
const assessmentTasksTable: any = (schema as any).hazidAssessmentTasks;
const assessmentPpeTable: any = (schema as any).hazidAssessmentPPE;
const assessmentQuestionsTable: any = (schema as any).hazidAssessmentQuestions;
const signingRoundsTable: any = (schema as any).hazidSigningRounds;
const peopleTable: any = (schema as any).people;
const tenantUsersTable: any = (schema as any).tenantUsers;
const auditLogTable: any = (schema as any).auditLog;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_PERSON_ID = "00000000-0000-0000-0000-000000000000";

type MyContext = {
  tenantId: string;
  tenantUserId: string;
  userId: string;
  personIds: string[];
};

type MappingResolution =
  | { status: "active"; ctx: MyContext }
  | { status: "inactive" | "unmapped"; ctx: null; personIds: string[] };

/** D-N12 B — sesi admin/HSE tidak memakai rute non-admin (403 jelas). */
function isAdminHseSession(principal: GeneralPrincipal): boolean {
  return (
    principal.session.role === HSE_REQUIRED_ROLE &&
    principal.session.scope === HSE_REQUIRED_SCOPE
  );
}

/**
 * Mapping identitas milik saya: baris `tenant_users` AKTIF yang ditambahkan
 * admin secara manual dari halaman Organisasi (SA-HSE-0031 MANUAL-ONLY;
 * fungsi ini read-only, tidak menulis apa pun — login tidak pernah membuat
 * mapping); rantai crew `people.userId = users.id` (D-N1).
 * Tanpa mapping → fail-closed (banner di FE), TANPA eskalasi role.
 */
async function resolveMyMapping(principal: GeneralPrincipal): Promise<MappingResolution> {
  // SA-HSE-0029 §6.8 — mapping milik-sesi (`tenant_users` by `user_id` sesi +
  // `people` by tenant+user sesi) memakai `getAdminDb()` (BYPASSRLS) dengan
  // predikat eksplisit; `getDb()` (hse_app, FORCE RLS, tanpa `app.tenant_id`)
  // selalu mengembalikan 0 baris sehingga `/workspace` tidak pernah `mapped`.
  // Tanpa input klien apa pun — isolasi tenant tidak dilonggarkan.
  const db: any = getAdminDb();
  const userId = principal.session.userId;
  const rows = await db
    .select()
    .from(tenantUsersTable)
    .where(eq(tenantUsersTable.userId, userId))
    .limit(10);
  const active = (rows as any[]).find(
    (r) => r.status === "active" && !r.removedAt,
  );
  if (!active) {
    return {
      status: rows.length > 0 ? "inactive" : "unmapped",
      ctx: null,
      personIds: [],
    };
  }
  const peopleRows = await db
    .select({ id: peopleTable.id })
    .from(peopleTable)
    .where(
      and(
        eq(peopleTable.tenantId, active.tenantId),
        eq(peopleTable.userId, userId),
        isNull(peopleTable.deletedAt),
      ),
    )
    .limit(200);
  return {
    status: "active",
    ctx: {
      tenantId: String(active.tenantId),
      tenantUserId: String(active.id),
      userId,
      personIds: peopleRows.map((r: any) => String(r.id)),
    },
  };
}

/** Pagar rute non-admin: admin/HSE → 403; permission tutup → 403; mapping → 403. */
async function requireMyContext(
  c: Parameters<typeof apiError>[0],
  principal: GeneralPrincipal,
  permission: string,
): Promise<MyContext | Response> {
  if (isAdminHseSession(principal)) {
    auditReject("general-nonadmin", { reason: "admin-session" });
    return apiError(
      c,
      403,
      "forbidden",
      "Akun admin/HSE menggunakan modul admin, bukan ruang kerja non-admin.",
      { reason: "admin_use_a1" },
    );
  }
  if (!hasPermission(principal, permission)) return rejectScope(c);
  const mapping = await resolveMyMapping(principal);
  if (!mapping.ctx) {
    auditReject("general-nonadmin", { reason: `mapping-${mapping.status}` });
    return apiError(
      c,
      403,
      "forbidden",
      mapping.status === "inactive"
        ? "Keanggotaan Anda di organisasi HSE tidak aktif. Hubungi admin HSE."
        : "Akun Anda belum terhubung ke organisasi HSE. Hubungi admin HSE agar ditambahkan.",
      { reason: mapping.status === "inactive" ? "mapping_inactive" : "mapping_missing" },
    );
  }
  return mapping.ctx;
}

function notFoundMine(c: Parameters<typeof apiError>[0]) {
  return apiError(c, 404, "not_found", "Data tidak ditemukan.");
}

/** Nama field dari issue zod — `unrecognized_keys` (strictObject) di `keys`. */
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
  return apiError(c, 400, "invalid_request", "Body tidak valid.", {
    issues: issues.slice(0, 20),
  });
}

function failMine(c: Parameters<typeof apiError>[0], err: unknown) {
  if (err instanceof ApiWriteError) {
    return apiError(c, err.status, err.code, err.message, err.details);
  }
  auditReject("general-nonadmin-error", {
    reason: err instanceof Error ? err.name : "unknown",
  });
  return apiError(c, 500, "internal", "Gagal memproses permintaan.");
}

/** D-N3 B — investigasi/rootCause insiden hanya tampil setelah `closed`. */
function projectIncident(row: Record<string, unknown>): Record<string, unknown> {
  const out = safeRow(row);
  delete out.flowExecutionKey;
  if (out.status !== "closed") {
    delete out.rootCause;
    delete out.contributingFactors;
    delete out.assignedInvestigatorTenantUserId;
  }
  return out;
}

async function auditMine(
  tx: any,
  ctx: MyContext,
  entityType: string,
  entityId: string,
  action: string,
  summary: string,
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
) {
  await tx.insert(auditLogTable).values({
    tenantId: ctx.tenantId,
    actorUserId: ctx.userId,
    entityType,
    entityId,
    action,
    summary,
    before,
    after,
    metadata: { principal: "generalSession" },
  });
}

/* ---------------- P1-NA-1 — status mapping saya --------------------------- */

/** GET /v1/general/me/mapping — banner FE bila `mapped:false` (SA-HSE-0031 manual-only). Read-only. */
generalRoutes.get("/me/mapping", requireGeneralPrincipal, async (c) => {
  const principal = c.get("principal") as GeneralPrincipal;
  if (isAdminHseSession(principal)) {
    auditReject("general-nonadmin", { reason: "admin-session" });
    return apiError(
      c,
      403,
      "forbidden",
      "Akun admin/HSE menggunakan modul admin, bukan ruang kerja non-admin.",
      { reason: "admin_use_a1" },
    );
  }
  const mapping = await resolveMyMapping(principal);
  apiHeaders(c, principal);
  if (!mapping.ctx) {
    return c.json({
      tenantUserId: null,
      personId: null,
      personIds: [],
      mapped: false,
      status: mapping.status,
    });
  }
  return c.json({
    tenantUserId: mapping.ctx.tenantUserId,
    personId: mapping.ctx.personIds[0] ?? null,
    personIds: mapping.ctx.personIds,
    mapped: true,
    status: "active",
  });
});

/* ---------------- P1-NA-2 — insiden milik pelapor ------------------------- */

const incidentCreateBody = z.strictObject({
  type: z.enum(INCIDENT_TYPES),
  severity: z.enum(INCIDENT_SEVERITIES),
  title: z.string().trim().min(1).max(240),
  occurredAt: z.coerce.date(),
  description: z.string().max(5000).nullish(),
  location: z.string().max(500).nullish(),
});

const incidentPatchBody = z
  .strictObject({
    type: z.enum(INCIDENT_TYPES).optional(),
    severity: z.enum(INCIDENT_SEVERITIES).optional(),
    title: z.string().trim().min(1).max(240).optional(),
    occurredAt: z.coerce.date().optional(),
    description: z.string().max(5000).nullish(),
    location: z.string().max(500).nullish(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Body kosong" });

function ownIncidentWhere(ctx: MyContext, id?: string, status?: string) {
  const filters: any[] = [
    eq(incidentsTable.tenantId, ctx.tenantId),
    eq(incidentsTable.reportedByTenantUserId, ctx.tenantUserId),
    isNull(incidentsTable.deletedAt),
  ];
  if (id) filters.push(eq(incidentsTable.id, id));
  if (status) filters.push(eq(incidentsTable.status, status));
  return and(...filters);
}

/** POST /v1/general/incidents — owner + reference + status oleh server (D-N7 A). */
generalRoutes.post(
  "/incidents",
  requireGeneralPrincipal,
  csrfGuard,
  async (c) => {
    try {
      const principal = c.get("principal") as GeneralPrincipal;
      const checked = await requireMyContext(c, principal, "incident.report.own");
      if (checked instanceof Response) return checked;
      const ctx = checked;
      const body = incidentCreateBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) {
        return invalidBody(
          c,
          zodIssues(body.error),
        );
      }
      const now = new Date();
      // GUC app.tenant_id diset di transaksi yang SAMA dengan INSERT (§54a P1).
      const row = await ctxDb(ctx, async (tx: any) => {
        const [created] = await tx
          .insert(incidentsTable)
          .values({
            tenantId: ctx.tenantId,
            reference: incidentReference(now, randomUUID()),
            type: body.data.type,
            severity: body.data.severity,
            status: "reported",
            title: body.data.title,
            description: body.data.description ?? null,
            occurredAt: body.data.occurredAt,
            reportedAt: now,
            location: body.data.location ?? null,
            reportedByTenantUserId: ctx.tenantUserId,
          })
          .returning();
        await auditMine(tx, ctx, "incident", String(created.id), "create", "Incident reported", null, {
          status: "reported",
        });
        return created;
      });
      apiHeaders(c, principal);
      return c.json({ entity: "incidents", data: projectIncident(row) }, 201);
    } catch (err) {
      return failMine(c, err);
    }
  },
);

/** GET /v1/general/incidents — hanya milik saya (+ filter `status` server). */
generalRoutes.get("/incidents", requireGeneralPrincipal, async (c) => {
  try {
    const principal = c.get("principal") as GeneralPrincipal;
    const checked = await requireMyContext(c, principal, "entity.read.mine");
    if (checked instanceof Response) return checked;
    const ctx = checked;
    const status = c.req.query("status");
    if (status && !isIncidentStatus(status)) {
      return invalidBody(c, ["status"]);
    }
    const query = parseEntityQuery(c.req.query() as Record<string, string>);
    const filters: any[] = [ownIncidentWhere(ctx, undefined, status ?? undefined)];
    if (query.q) {
      filters.push(
        or(
          ilike(incidentsTable.reference, `%${query.q}%`),
          ilike(incidentsTable.title, `%${query.q}%`),
        ),
      );
    }
    const where = and(...filters);
    return ctxDb(ctx, async (db: any) => {
      const [rows, totals] = await Promise.all([
        db
          .select()
          .from(incidentsTable)
          .where(where)
          .orderBy(desc(incidentsTable.createdAt))
          .limit(query.limit)
          .offset(query.offset),
        db.select({ c: count() }).from(incidentsTable).where(where),
      ]);
      apiHeaders(c, principal);
      return c.json({
        entity: "incidents",
        data: rows.map(projectIncident),
        total: Number(totals[0]?.c ?? 0),
        limit: query.limit,
        offset: query.offset,
      });
    });
  } catch (err) {
    return failMine(c, err);
  }
});

/** GET /v1/general/incidents/:id — milik orang lain → 404 (D-N6 A). */
generalRoutes.get("/incidents/:id", requireGeneralPrincipal, async (c) => {
  try {
    const principal = c.get("principal") as GeneralPrincipal;
    const checked = await requireMyContext(c, principal, "entity.read.mine");
    if (checked instanceof Response) return checked;
    const ctx = checked;
    const id = c.req.param("id");
    if (!UUID_RE.test(id)) return notFoundMine(c);
    return ctxDb(ctx, async (db: any) => {
      const [row] = await db
        .select()
        .from(incidentsTable)
        .where(ownIncidentWhere(ctx, id))
        .limit(1);
      if (!row) return notFoundMine(c);
      const projected = projectIncident(row);
      // Field aditif read-only: nama/email pelapor di-resolve di tx yang SAMA
      // (GUC tenant dari mapping sesi). Tidak menambah endpoint/perubahan RLS.
      const reporter = await reporterViewInTx(db, ctx.tenantId, projected.reportedByTenantUserId);
      apiHeaders(c, principal);
      return c.json({ entity: "incidents", data: { ...projected, ...reporter } });
    });
  } catch (err) {
    return failMine(c, err);
  }
});

/** PATCH /v1/general/incidents/:id — edit terbatas selama `reported` (D-N8 A). */
generalRoutes.patch(
  "/incidents/:id",
  requireGeneralPrincipal,
  csrfGuard,
  async (c) => {
    try {
      const principal = c.get("principal") as GeneralPrincipal;
      const checked = await requireMyContext(c, principal, "incident.update.own");
      if (checked instanceof Response) return checked;
      const ctx = checked;
      const id = c.req.param("id");
      if (!UUID_RE.test(id)) return notFoundMine(c);
      const body = incidentPatchBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) {
        return invalidBody(
          c,
          zodIssues(body.error),
        );
      }
      const where = ownIncidentWhere(ctx, id);
      const row = await ctxDb(ctx, async (tx: any) => {
        const [current] = await tx
          .select()
          .from(incidentsTable)
          .where(where)
          .limit(1)
          .for("update");
        if (!current) return null;
        if (String(current.status) !== "reported") {
          throw new ApiWriteError(
            409,
            "invalid_transition",
            "Laporan hanya bisa diubah selama berstatus dilaporkan (reported).",
            { from: String(current.status), allowed: ["reported"] },
          );
        }
        const values: Record<string, unknown> = { updatedAt: new Date() };
        for (const [key, value] of Object.entries(body.data)) {
          if (value !== undefined) values[key] = value;
        }
        const [updated] = await tx
          .update(incidentsTable)
          .set(values)
          .where(where)
          .returning();
        if (!updated) return null;
        await auditMine(tx, ctx, "incident", id, "update", "Incident updated by reporter", null, null);
        return updated;
      });
      if (!row) return notFoundMine(c);
      apiHeaders(c, principal);
      return c.json({ entity: "incidents", data: projectIncident(row) });
    } catch (err) {
      return failMine(c, err);
    }
  },
);

/** DELETE /v1/general/incidents/:id — batalkan laporan sendiri selama `reported` (D-N8 A). */
generalRoutes.delete(
  "/incidents/:id",
  requireGeneralPrincipal,
  csrfGuard,
  async (c) => {
    try {
      const principal = c.get("principal") as GeneralPrincipal;
      const checked = await requireMyContext(c, principal, "incident.update.own");
      if (checked instanceof Response) return checked;
      const ctx = checked;
      const id = c.req.param("id");
      if (!UUID_RE.test(id)) return notFoundMine(c);
      const where = ownIncidentWhere(ctx, id);
      const row = await ctxDb(ctx, async (tx: any) => {
        const [current] = await tx
          .select()
          .from(incidentsTable)
          .where(where)
          .limit(1)
          .for("update");
        if (!current) return null;
        if (String(current.status) !== "reported") {
          throw new ApiWriteError(
            409,
            "invalid_transition",
            "Laporan hanya bisa dibatalkan selama berstatus dilaporkan (reported).",
            { from: String(current.status), allowed: ["reported"] },
          );
        }
        const [updated] = await tx
          .update(incidentsTable)
          .set({ deletedAt: new Date(), updatedAt: new Date() })
          .where(where)
          .returning({ id: incidentsTable.id });
        if (!updated) return null;
        await auditMine(tx, ctx, "incident", id, "delete", "Incident cancelled by reporter", null, null);
        return updated;
      });
      if (!row) return notFoundMine(c);
      apiHeaders(c, principal);
      return c.json({ entity: "incidents", data: { id, deleted: true } });
    } catch (err) {
      return failMine(c, err);
    }
  },
);

/* ---------------- P1-NA-3 — HIRA crew penandatangan ----------------------- */

const NO_PEOPLE = [NO_PERSON_ID];

function ownSignatureIds(ctx: MyContext): string[] {
  return ctx.personIds.length ? ctx.personIds : NO_PEOPLE;
}

/** Baris signature revisi aktif yang memuat `personId` saya (rantai D-N1). */
async function mySignaturesFor(ctx: MyContext, assessmentId?: string) {
  const filters: any[] = [
    eq(signatureTable.tenantId, ctx.tenantId),
    inArray(signatureTable.personId, ownSignatureIds(ctx)),
  ];
  if (assessmentId) filters.push(eq(signatureTable.assessmentId, assessmentId));
  return ctxDb(ctx, async (db: any) =>
    db.select().from(signatureTable).where(and(...filters)).limit(200),
  );
}

function hiraListItem(
  assessment: Record<string, unknown>,
  mine: Record<string, unknown> | null,
  roster: Array<Record<string, unknown>>,
  isSubmitter = false,
) {
  const revision = Number(assessment.signingRevision ?? mine?.revision ?? 1);
  const active = roster.filter((r) => Number(r.revision) === revision);
  return {
    id: String(assessment.id),
    reference: assessment.reference ?? null,
    jobScope: assessment.jobScope ?? null,
    occurredAt: assessment.occurredAt ?? null,
    locationOnSite: assessment.locationOnSite ?? null,
    reviewStatus: assessment.reviewStatus ?? null,
    // SA-0033 P2: hubungan saya dengan pengajuan (D33-3 A — submitter tanpa
    // `people` tetap bisa mengajukan & melihat pengajuannya sendiri).
    role: isSubmitter ? (mine ? "both" : "submitter") : "signer",
    isSubmitter,
    // SA-0033 P1: state turunan tunggal (draft/pending/approved/rejected)
    // + penanda Draft aslinya untuk FE non-admin.
    state: hazidDisplayState(assessment),
    // SA-0033 P3: penanda "aktif" = definisi tunggal helper hazid-state
    // (pending + unlocked + unfrozen + non-deleted, D33-8=A).
    active: isHazidActive(assessment),
    inProgress: Boolean(assessment.inProgress),
    signingRevision: revision,
    signingFrozenAt: assessment.signingFrozenAt ?? null,
    locked: Boolean(assessment.locked),
    mySignature: mine
      ? {
          id: String(mine.id),
          signedAt: mine.signedAt ?? null,
          revision: Number(mine.revision ?? revision),
        }
      : null,
    crewTotal: active.length,
    signed: active.filter((r) => r.signatureAttachmentId).length,
  };
}

/**
 * GET /v1/general/hira — assessment yang roster-nya memuat signature saya.
 * Filter `status` aditif (opsional) = `reviewStatus` HIRA; pagination aditif
 * `limit`/`offset` (default 200 = perilaku lama). Tanpa param keduanya,
 * respons tidak berubah. Tenant + kepemilikan roster TIDAK berubah.
 */
generalRoutes.get("/hira", requireGeneralPrincipal, async (c) => {
  try {
    const principal = c.get("principal") as GeneralPrincipal;
    const checked = await requireMyContext(c, principal, "hira.read.own");
    if (checked instanceof Response) return checked;
    const ctx = checked;
    const status = c.req.query("status");
    // SA-0033 P1: `draft` adalah state filter (bukan enum review_status).
    if (status && !isHazidStateFilter(status)) {
      return invalidBody(c, ["status"]);
    }
    // Default 200 mempertahankan kontrak lama; hanya request dengan `limit`
    // eksplisit yang dipaginasi (FE /workspace memakai 25 per halaman).
    const query = parseEntityQuery(c.req.query() as Record<string, string>);
    const limit = c.req.query("limit") ? query.limit : 200;
    const offset = query.offset;
    const mine = await mySignaturesFor(ctx);
    const byAssessment = new Map<string, Record<string, unknown>>();
    for (const row of mine as Array<Record<string, unknown>>) {
      const key = String(row.assessmentId);
      const prev = byAssessment.get(key);
      // Utamakan baris belum ditandatangani agar tombol tanda tangan tampil.
      if (!prev || (prev.signatureAttachmentId && !row.signatureAttachmentId)) {
        byAssessment.set(key, row);
      }
    }
    const assessmentIds = [...byAssessment.keys()];
    return ctxDb(ctx, async (db: any) => {
      // SA-0033 P2: kumpulan = pengajuan saya (owner) ATAU assessment yang
      // roster-nya memuat signature saya. Dua-duanya tetap tenant-scoped.
      const ownership: any[] = [eq(assessmentTable.reportedByTenantUserId, ctx.tenantUserId)];
      if (assessmentIds.length) ownership.push(inArray(assessmentTable.id, assessmentIds));
      const assessmentFilters: any[] = [
        eq(assessmentTable.tenantId, ctx.tenantId),
        or(...ownership),
        isNull(assessmentTable.deletedAt),
      ];
      if (status) {
        const stateFilter = hazidStatusFilter(status, {
          reviewStatus: assessmentTable.reviewStatus,
          inProgress: assessmentTable.inProgress,
          signingFrozenAt: assessmentTable.signingFrozenAt,
          locked: assessmentTable.locked,
          deletedAt: assessmentTable.deletedAt,
        });
        if (stateFilter) assessmentFilters.push(stateFilter);
      }
      const assessments = await db
        .select()
        .from(assessmentTable)
        .where(and(...assessmentFilters))
        .orderBy(desc(assessmentTable.occurredAt), desc(assessmentTable.id))
        .limit(200);
      const data: unknown[] = [];
      for (const assessment of assessments as Array<Record<string, unknown>>) {
        const roster = await db
          .select()
          .from(signatureTable)
          .where(
            and(
              eq(signatureTable.tenantId, ctx.tenantId),
              eq(signatureTable.assessmentId, assessment.id),
            ),
          )
          .limit(300);
        data.push(
          hiraListItem(
            assessment,
            byAssessment.get(String(assessment.id)) ?? null,
            roster as Array<Record<string, unknown>>,
            String(assessment.reportedByTenantUserId ?? "") === ctx.tenantUserId,
          ),
        );
      }
      apiHeaders(c, principal);
      return c.json({
        entity: "hazard-assessments",
        data: data.slice(offset, offset + limit),
        total: data.length,
        limit,
        offset,
      });
    });
  } catch (err) {
    return failMine(c, err);
  }
});

/** Nama roster minimal (tanpa email/ink/capability orang lain). */
function rosterName(row: Record<string, unknown>, peopleById: Map<string, any>): string {
  if (typeof row.signerName === "string" && row.signerName.trim()) return row.signerName;
  const person = row.personId ? peopleById.get(String(row.personId)) : undefined;
  const full = person
    ? [person.firstName, person.lastName].filter(Boolean).join(" ").trim()
    : "";
  if (full) return full;
  if (typeof row.externalName === "string" && row.externalName.trim()) return row.externalName;
  return "Penandatangan";
}

/**
 * SA-HSE-0033 P7/P2b — daftar ringkas jenis penilaian untuk form pengajuan
 * non-admin. Read-only, tenant-scoped, TANPA permission master data
 * (`hazid.read.all` tidak dipakai). Tetap lewat guard G1 + mapping aktif.
 */
generalRoutes.get("/hira/types", requireGeneralPrincipal, async (c) => {
  try {
    const principal = c.get("principal") as GeneralPrincipal;
    const checked = await requireMyContext(c, principal, "hira.submit.own");
    if (checked instanceof Response) return checked;
    const ctx = checked;
    const rows = (await ctxDb(ctx, (tx: any) =>
      tx
        .select({ id: assessmentTypesTable.id, name: assessmentTypesTable.name })
        .from(assessmentTypesTable)
        .where(
          and(
            eq(assessmentTypesTable.tenantId, ctx.tenantId),
            isNull(assessmentTypesTable.deletedAt),
          ),
        ),
    )) as Array<{ id: string; name: string }>;
    rows.sort((a, b) => String(a.name).localeCompare(String(b.name)));
    apiHeaders(c, principal);
    return c.json({ data: rows.slice(0, 200) });
  } catch {
    auditReject("general-hira-types", { status: 500 });
    return apiError(c, 500, "internal", "Gagal memuat jenis penilaian.");
  }
});

/**
 * GET /v1/general/hira/:assessmentId — header + konten revisi read-only
 * (D-N5 B) + roster minimal. Boleh submitter ATAU crew; selain itu 404.
 * SA-0033 P2 (D33-3 A): submitter tanpa `people` tetap bisa melihat
 * pengajuannya sendiri (`mySignature: null`, tanpa tombol tanda tangan).
 */
generalRoutes.get("/hira/:assessmentId", requireGeneralPrincipal, async (c) => {
  try {
    const principal = c.get("principal") as GeneralPrincipal;
    const checked = await requireMyContext(c, principal, "hira.read.own");
    if (checked instanceof Response) return checked;
    const ctx = checked;
    const assessmentId = c.req.param("assessmentId");
    if (!UUID_RE.test(assessmentId)) return notFoundMine(c);
    const mine = (await mySignaturesFor(ctx, assessmentId)) as Array<
      Record<string, unknown>
    >;
    return ctxDb(ctx, async (db: any) => {
      const [assessment] = await db
        .select()
        .from(assessmentTable)
        .where(
          and(
            eq(assessmentTable.tenantId, ctx.tenantId),
            eq(assessmentTable.id, assessmentId),
            isNull(assessmentTable.deletedAt),
          ),
        )
        .limit(1);
      if (!assessment) return notFoundMine(c);
      const isSubmitter = String(assessment.reportedByTenantUserId ?? "") === ctx.tenantUserId;
      if (!isSubmitter && !mine.length) return notFoundMine(c);
      const revision = Number(assessment.signingRevision ?? 1);
      const activeMine =
        mine.find((r) => Number(r.revision) === revision) ?? mine[0] ?? null;
      const roster = (await db
        .select()
        .from(signatureTable)
        .where(
          and(
            eq(signatureTable.tenantId, ctx.tenantId),
            eq(signatureTable.assessmentId, assessmentId),
            eq(signatureTable.revision, revision),
          ),
        )
        .limit(300)) as Array<Record<string, unknown>>;
      const peopleRows = (await db
        .select()
        .from(peopleTable)
        .where(
          and(
            eq(peopleTable.tenantId, ctx.tenantId),
            inArray(
              peopleTable.id,
              roster
                .map((r) => r.personId)
                .filter(Boolean)
                .map(String),
            ),
          ),
        )
        .limit(300)) as Array<Record<string, unknown>>;
      const peopleById = new Map(peopleRows.map((p) => [String(p.id), p]));
      const byAssessment = (table: any) =>
        db
          .select()
          .from(table)
          .where(
            and(
              eq(table.tenantId, ctx.tenantId),
              eq(table.assessmentId, assessmentId),
            ),
          )
          .limit(300);
      const [hazards, tasks, ppe, questions] = await Promise.all([
        byAssessment(assessmentHazardsTable),
        byAssessment(assessmentTasksTable),
        byAssessment(assessmentPpeTable),
        byAssessment(assessmentQuestionsTable),
      ]);
      const [round] = await db
        .select()
        .from(signingRoundsTable)
        .where(
          and(
            eq(signingRoundsTable.tenantId, ctx.tenantId),
            eq(signingRoundsTable.assessmentId, assessmentId),
            eq(signingRoundsTable.revision, revision),
          ),
        )
        .limit(1);
      apiHeaders(c, principal);
      return c.json({
        entity: "hazard-assessments",
        data: {
          assessment: withHazidState(safeRow(assessment)),
          state: hazidDisplayState(assessment),
          role: isSubmitter ? (activeMine ? "both" : "submitter") : "signer",
          isSubmitter,
          signingRevision: revision,
          frozen: Boolean(assessment.signingFrozenAt),
          snapshot: round?.snapshot ?? null,
          hazards: (hazards as Array<Record<string, unknown>>).map(safeRow),
          tasks: (tasks as Array<Record<string, unknown>>).map(safeRow),
          ppe: (ppe as Array<Record<string, unknown>>).map(safeRow),
          questions: (questions as Array<Record<string, unknown>>).map(safeRow),
          roster: roster.map((r) => ({
            id: String(r.id),
            name: rosterName(r, peopleById),
            signedAt: r.signedAt ?? null,
            isMine: activeMine ? String(r.id) === String(activeMine.id) : false,
          })),
          mySignature: activeMine
            ? {
                id: String(activeMine.id),
                revision: Number(activeMine.revision ?? revision),
                signedAt: activeMine.signedAt ?? null,
              }
            : null,
          crewTotal: roster.length,
          signed: roster.filter((r) => r.signatureAttachmentId).length,
        },
      });
    });
  } catch (err) {
    return failMine(c, err);
  }
});

/* ---------------------------------------------------------------------------
 * SA-HSE-0033 P2 — pengajuan HIRA non-admin (D33-3..D33-7 A).
 * Semua mutasi: `hira.submit.own`, mapping aktif, owner di SQL, FOR UPDATE.
 * `reference`/`tenantId`/owner/state awal SELALU server; body klien strict.
 * ------------------------------------------------------------------------- */

const hiraCreateBody = z.strictObject({
  jobScope: z.string().trim().min(1).max(5000),
  occurredAt: z.coerce.date(),
  locationOnSite: z.string().max(500).nullish(),
  assessmentTypeId: z.string().uuid().nullish(),
});

const hiraPatchBody = z
  .strictObject({
    jobScope: z.string().trim().min(1).max(5000).optional(),
    occurredAt: z.coerce.date().optional(),
    locationOnSite: z.string().max(500).nullish(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Body kosong" });

/** Draft milik saya: tenant + owner + soft-delete; dipakai PATCH/submit/delete. */
function ownHiraWhere(ctx: MyContext, id: string) {
  return and(
    eq(assessmentTable.tenantId, ctx.tenantId),
    eq(assessmentTable.id, id),
    eq(assessmentTable.reportedByTenantUserId, ctx.tenantUserId),
    isNull(assessmentTable.deletedAt),
  );
}

function invalidHiraState(c: Parameters<typeof apiError>[0], row: Record<string, unknown>) {
  return apiError(c, 409, "invalid_state", "Penilaian HIRA tidak lagi berstatus draft.", {
    state: hazidDisplayState(row),
  });
}

/**
 * POST /v1/general/hira — draft milik submitter. Server mengisi referensi,
 * tenant, owner, state awal; submitter otomatis masuk roster bila punya
 * `people` (D33-5 A). Audit tanpa PII.
 */
generalRoutes.post("/hira", requireGeneralPrincipal, csrfGuard, async (c) => {
  try {
    const principal = c.get("principal") as GeneralPrincipal;
    const checked = await requireMyContext(c, principal, "hira.submit.own");
    if (checked instanceof Response) return checked;
    const ctx = checked;
    const body = hiraCreateBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return invalidBody(c, zodIssues(body.error));
    const now = new Date();
    const result = await ctxDb(ctx, async (tx: any) => {
      if (body.data.assessmentTypeId) {
        const [type] = await tx
          .select({ id: assessmentTypesTable.id })
          .from(assessmentTypesTable)
          .where(
            and(
              eq(assessmentTypesTable.tenantId, ctx.tenantId),
              eq(assessmentTypesTable.id, body.data.assessmentTypeId),
            ),
          )
          .limit(1);
        if (!type) return invalidBody(c, ["assessmentTypeId"]);
      }
      const [created] = await tx
        .insert(assessmentTable)
        .values({
          tenantId: ctx.tenantId,
          reference: hazidReference(now, randomUUID()),
          occurredAt: body.data.occurredAt,
          jobScope: body.data.jobScope,
          locationOnSite: body.data.locationOnSite ?? null,
          assessmentTypeId: body.data.assessmentTypeId ?? null,
          reportedByTenantUserId: ctx.tenantUserId,
          reviewStatus: "pending",
          inProgress: true,
          signingRevision: 1,
          locked: false,
        })
        .returning();
      const rosterInserted = ctx.personIds.length
        ? await tx
            .insert(signatureTable)
            .values(
              ctx.personIds.map((personId) => ({
                tenantId: ctx.tenantId,
                assessmentId: String(created.id),
                revision: 1,
                signatureType: "internal",
                personId,
              })),
            )
            .returning()
        : [];
      await auditMine(
        tx,
        ctx,
        "hazid_assessment",
        String(created.id),
        "create",
        "HIRA draft created",
        null,
        { state: "draft", crew: rosterInserted.length },
      );
      return hiraListItem(
        created as Record<string, unknown>,
        (rosterInserted[0] as Record<string, unknown>) ?? null,
        rosterInserted as Array<Record<string, unknown>>,
        true,
      );
    });
    if (result instanceof Response) return result;
    apiHeaders(c, principal);
    return c.json({ entity: "hazard-assessments", data: result }, 201);
  } catch (err) {
    return failMine(c, err);
  }
});

/**
 * PATCH /v1/general/hira/:id — submitter mengubah DRAFT miliknya (D33-6 A).
 * Field server-managed (state/referensi/owner/roster) tidak pernah diterima.
 */
generalRoutes.patch("/hira/:id", requireGeneralPrincipal, csrfGuard, async (c) => {
  try {
    const principal = c.get("principal") as GeneralPrincipal;
    const checked = await requireMyContext(c, principal, "hira.submit.own");
    if (checked instanceof Response) return checked;
    const ctx = checked;
    const id = c.req.param("id");
    if (!UUID_RE.test(id)) return notFoundMine(c);
    const body = hiraPatchBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return invalidBody(c, zodIssues(body.error));
    const result = await ctxDb(ctx, async (tx: any) => {
      const [row] = await tx
        .select()
        .from(assessmentTable)
        .where(ownHiraWhere(ctx, id))
        .for("update")
        .limit(1);
      if (!row) return notFoundMine(c);
      if (!canEditHazidDraft(row)) return invalidHiraState(c, row as Record<string, unknown>);
      const [updated] = await tx
        .update(assessmentTable)
        .set({ ...body.data, updatedAt: new Date() })
        .where(ownHiraWhere(ctx, id))
        .returning();
      await auditMine(
        tx,
        ctx,
        "hazid_assessment",
        id,
        "update",
        "HIRA draft updated",
        null,
        { fields: Object.keys(body.data) },
      );
      return withHazidState(safeRow(updated as Record<string, unknown>));
    });
    if (result instanceof Response) return result;
    apiHeaders(c, principal);
    return c.json({ entity: "hazard-assessments", data: result });
  } catch (err) {
    return failMine(c, err);
  }
});

/**
 * POST /v1/general/hira/:id/submit — draft → pending (inProgress=false).
 * Idempoten: submit ulang → 200 `alreadySubmitted:true` TANPA audit baru.
 * Rejected bersifat final untuk submitter; admin membuka lagi lewat A1 (D33-7 A).
 */
generalRoutes.post("/hira/:id/submit", requireGeneralPrincipal, csrfGuard, async (c) => {
  try {
    const principal = c.get("principal") as GeneralPrincipal;
    const checked = await requireMyContext(c, principal, "hira.submit.own");
    if (checked instanceof Response) return checked;
    const ctx = checked;
    const id = c.req.param("id");
    if (!UUID_RE.test(id)) return notFoundMine(c);
    const result = await ctxDb(ctx, async (tx: any) => {
      const [row] = await tx
        .select()
        .from(assessmentTable)
        .where(ownHiraWhere(ctx, id))
        .for("update")
        .limit(1);
      if (!row) return notFoundMine(c);
      if (row.locked === true) return invalidHiraState(c, row as Record<string, unknown>);
      if (canSubmitHazidDraft(row)) {
        const [updated] = await tx
          .update(assessmentTable)
          .set({ inProgress: false, updatedAt: new Date() })
          .where(ownHiraWhere(ctx, id))
          .returning();
        await auditMine(
          tx,
          ctx,
          "hazid_assessment",
          id,
          "submit",
          "HIRA submitted for review",
          { state: "draft" },
          { state: "pending" },
        );
        return { row: safeRow(updated as Record<string, unknown>), alreadySubmitted: false };
      }
      if (String(row.reviewStatus) === "pending" && row.inProgress === false) {
        // Idempoten: sudah dikirim sebelumnya, tanpa audit tambahan.
        return { row: safeRow(row as Record<string, unknown>), alreadySubmitted: true };
      }
      return invalidHiraState(c, row as Record<string, unknown>);
    });
    if (result instanceof Response) return result;
    apiHeaders(c, principal);
    return c.json({
      entity: "hazard-assessments",
      data: withHazidState(result.row),
      alreadySubmitted: result.alreadySubmitted,
    });
  } catch (err) {
    return failMine(c, err);
  }
});

/**
 * DELETE /v1/general/hira/:id — opsional (D33-6 A): soft-delete draft milik
 * sendiri. Draft yang sudah disubmit tidak bisa dibatalkan submitter.
 */
generalRoutes.delete("/hira/:id", requireGeneralPrincipal, csrfGuard, async (c) => {
  try {
    const principal = c.get("principal") as GeneralPrincipal;
    const checked = await requireMyContext(c, principal, "hira.submit.own");
    if (checked instanceof Response) return checked;
    const ctx = checked;
    const id = c.req.param("id");
    if (!UUID_RE.test(id)) return notFoundMine(c);
    const result = await ctxDb(ctx, async (tx: any) => {
      const [row] = await tx
        .select()
        .from(assessmentTable)
        .where(ownHiraWhere(ctx, id))
        .for("update")
        .limit(1);
      if (!row) return notFoundMine(c);
      if (!canEditHazidDraft(row)) return invalidHiraState(c, row as Record<string, unknown>);
      const [updated] = await tx
        .update(assessmentTable)
        .set({ deletedAt: new Date(), updatedAt: new Date() })
        .where(ownHiraWhere(ctx, id))
        .returning({ id: assessmentTable.id });
      if (!updated) return null;
      await auditMine(
        tx,
        ctx,
        "hazid_assessment",
        id,
        "delete",
        "HIRA draft cancelled",
        { state: "draft" },
        null,
      );
      return { id: String(updated.id), deleted: true };
    });
    if (result instanceof Response) return result;
    if (!result) return notFoundMine(c);
    apiHeaders(c, principal);
    return c.json({ entity: "hazard-assessments", data: result });
  } catch (err) {
    return failMine(c, err);
  }
});

/**
 * POST /v1/general/hira/signatures/:signatureId/sign — hanya signature saya
 * (kepemilikan di SQL, orang lain → 404). Eksekusi tanda tangan memakai
 * `signSignatureRow` A1 yang sama (R2 + CAS + audit) tanpa permission A1.
 */
generalRoutes.post(
  "/hira/signatures/:signatureId/sign",
  requireGeneralPrincipal,
  csrfGuard,
  async (c) => {
    try {
      const principal = c.get("principal") as GeneralPrincipal;
      const checked = await requireMyContext(c, principal, "hira.sign.own");
      if (checked instanceof Response) return checked;
      const ctx = checked;
      const signatureId = c.req.param("signatureId");
      if (!UUID_RE.test(signatureId) || !ctx.personIds.length) return notFoundMine(c);
      const body = signatureSignBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) {
        return invalidBody(
          c,
          zodIssues(body.error),
        );
      }
      const [slot] = await ctxDb(ctx, async (db: any) =>
        db
          .select()
          .from(signatureTable)
          .where(
            and(
              eq(signatureTable.tenantId, ctx.tenantId),
              eq(signatureTable.id, signatureId),
              inArray(signatureTable.personId, ownSignatureIds(ctx)),
            ),
          )
          .limit(1),
      );
      if (!slot) return notFoundMine(c);
      if (slot.requestExpiresAt && new Date(slot.requestExpiresAt).getTime() <= Date.now()) {
        return apiError(c, 409, "request_expired", "Permintaan tanda tangan sudah kedaluwarsa.");
      }
      if (!r2Configured()) {
        return apiError(c, 503, "unavailable", "Penyimpanan R2 belum dikonfigurasi.");
      }
      let decoded;
      try {
        decoded = decodeSignatureDataUrl(body.data.ink);
      } catch (err) {
        if (err instanceof SignatureInkError) {
          return apiError(c, err.code === "ink_too_large" ? 413 : 400, err.code, err.message);
        }
        throw err;
      }
      const sessionPrincipal: Principal = {
        kind: "session",
        session: principal.session,
        permissions: ["*"],
        tenantId: null,
        rateLimitHeaders: principal.rateLimitHeaders,
      };
      const result = await signSignatureRow(
        ctx.tenantId,
        sessionPrincipal,
        String(slot.assessmentId),
        signatureId,
        decoded,
        body.data.revision,
      );
      apiHeaders(c, principal);
      return c.json(result.body, result.status as never);
    } catch (err) {
      return failMine(c, err);
    }
  },
);

/* ---------------- P1-NA-4 — CAPA milik owner ------------------------------ */

/** Subset transisi owner non-admin (D-N4 A: verify/close tetap admin/HSE). */
const OWNER_CAPA_TRANSITIONS: Record<string, readonly string[]> = {
  open: ["in_progress"],
  in_progress: ["pending_verification"],
};

const capaPatchBody = z
  .strictObject({
    status: z.enum(CA_STATUSES).optional(),
    actionTaken: z.string().max(5000).nullish(),
    verificationNotes: z.string().max(5000).nullish(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Body kosong" });

function ownCapaWhere(ctx: MyContext, id?: string, status?: string) {
  const filters: any[] = [
    eq(capaTable.tenantId, ctx.tenantId),
    eq(capaTable.ownerTenantUserId, ctx.tenantUserId),
    isNull(capaTable.deletedAt),
  ];
  if (id) filters.push(eq(capaTable.id, id));
  if (status) filters.push(eq(capaTable.status, status));
  return and(...filters);
}

/**
 * GET /v1/general/capa — CAPA milik saya sebagai owner.
 * Filter `status` aditif (opsional); tanpa param perilaku lama tidak berubah.
 * Predikat tenant + owner tetap di `ownCapaWhere` (satu tempat, tidak dilonggarkan).
 */
generalRoutes.get("/capa", requireGeneralPrincipal, async (c) => {
  try {
    const principal = c.get("principal") as GeneralPrincipal;
    const checked = await requireMyContext(c, principal, "entity.read.mine");
    if (checked instanceof Response) return checked;
    const ctx = checked;
    const status = c.req.query("status");
    if (status && !(CA_STATUSES as readonly string[]).includes(status)) {
      return invalidBody(c, ["status"]);
    }
    const query = parseEntityQuery(c.req.query() as Record<string, string>);
    const filters: any[] = [ownCapaWhere(ctx, undefined, status ?? undefined)];
    if (query.q) {
      filters.push(
        or(
          ilike(capaTable.reference, `%${query.q}%`),
          ilike(capaTable.title, `%${query.q}%`),
        ),
      );
    }
    const where = and(...filters);
    return ctxDb(ctx, async (db: any) => {
      const [rows, totals] = await Promise.all([
        db
          .select()
          .from(capaTable)
          .where(where)
          .orderBy(desc(capaTable.createdAt))
          .limit(query.limit)
          .offset(query.offset),
        db.select({ c: count() }).from(capaTable).where(where),
      ]);
      apiHeaders(c, principal);
      return c.json({
        entity: "corrective-actions",
        data: rows.map(safeRow),
        total: Number(totals[0]?.c ?? 0),
        limit: query.limit,
        offset: query.offset,
      });
    });
  } catch (err) {
    return failMine(c, err);
  }
});

/** GET /v1/general/capa/:id — milik orang lain → 404 (D-N6 A). */
generalRoutes.get("/capa/:id", requireGeneralPrincipal, async (c) => {
  try {
    const principal = c.get("principal") as GeneralPrincipal;
    const checked = await requireMyContext(c, principal, "entity.read.mine");
    if (checked instanceof Response) return checked;
    const ctx = checked;
    const id = c.req.param("id");
    if (!UUID_RE.test(id)) return notFoundMine(c);
    return ctxDb(ctx, async (db: any) => {
      const [row] = await db
        .select()
        .from(capaTable)
        .where(ownCapaWhere(ctx, id))
        .limit(1);
      if (!row) return notFoundMine(c);
      // SA-HSE-0035 P2b — pemilik melihat nama pemeriksa (owner = diri sendiri).
      const data = await attachCapaVerifierInTx(db, ctx.tenantId, safeRow(row));
      apiHeaders(c, principal);
      return c.json({ entity: "corrective-actions", data });
    });
  } catch (err) {
    return failMine(c, err);
  }
});

/**
 * PATCH /v1/general/capa/:id — progres owner saja:
 * `open→in_progress`, `in_progress→pending_verification` (+ catatan),
 * `actionTaken` tanpa ubah status. `closed`/`cancelled`/reopen → 403.
 */
generalRoutes.patch(
  "/capa/:id",
  requireGeneralPrincipal,
  csrfGuard,
  async (c) => {
    try {
      const principal = c.get("principal") as GeneralPrincipal;
      const checked = await requireMyContext(c, principal, "capa.update.own");
      if (checked instanceof Response) return checked;
      const ctx = checked;
      const id = c.req.param("id");
      if (!UUID_RE.test(id)) return notFoundMine(c);
      const body = capaPatchBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) {
        return invalidBody(
          c,
          zodIssues(body.error),
        );
      }
      const to = body.data.status;
      if (to === "closed" || to === "cancelled") {
        return apiError(
          c,
          403,
          "forbidden",
          "Penutupan dan pembatalan CAPA dilakukan admin/HSE.",
          { reason: "admin_only_status" },
        );
      }
      const where = ownCapaWhere(ctx, id);
      const row = await ctxDb(ctx, async (tx: any) => {
        const [current] = await tx
          .select()
          .from(capaTable)
          .where(where)
          .limit(1)
          .for("update");
        if (!current) return null;
        const from = String(current.status);
        const values: Record<string, unknown> = { updatedAt: new Date() };
        if (body.data.actionTaken !== undefined) values.actionTaken = body.data.actionTaken;
        if (body.data.verificationNotes !== undefined) {
          values.verificationNotes = body.data.verificationNotes;
        }
        if (to === undefined || to === from) {
          // Update progres tanpa transisi: hanya saat masih dikerjakan owner.
          if (from !== "open" && from !== "in_progress") {
            throw new ApiWriteError(
              409,
              "invalid_transition",
              "CAPA tidak bisa diperbarui pada status ini.",
              { from, allowed: OWNER_CAPA_TRANSITIONS[from] ?? [] },
            );
          }
          if (to === undefined && body.data.verificationNotes !== undefined && from === "open") {
            // Catatan verifikasi hanya masuk saat kirim verifikasi.
            throw new ApiWriteError(
              400,
              "invalid_request",
              "Catatan verifikasi hanya bisa diisi saat mengirim verifikasi.",
              { issues: ["verificationNotes"] },
            );
          }
        } else {
          const allowed = OWNER_CAPA_TRANSITIONS[from] ?? [];
          if (to === "open") {
            throw new ApiWriteError(
              403,
              "forbidden",
              "Pembukaan kembali CAPA dilakukan admin/HSE.",
              { reason: "admin_only_status" },
            );
          }
          if (!allowed.includes(to)) {
            throw new ApiWriteError(
              409,
              "invalid_transition",
              `Transisi status tidak diizinkan: ${from} -> ${to}.`,
              { from, to, allowed },
            );
          }
          values.status = to;
        }
        const casWhere =
          values.status !== undefined
            ? and(where, eq(capaTable.status, from))
            : where;
        const [updated] = await tx
          .update(capaTable)
          .set(values)
          .where(casWhere)
          .returning();
        if (!updated) {
          const [latest] = await tx
            .select()
            .from(capaTable)
            .where(where)
            .limit(1);
          if (!latest) return null;
          const actual = String(latest.status);
          if (values.status !== undefined && actual === values.status) return latest;
          throw new ApiWriteError(
            409,
            "invalid_transition",
            "Status CAPA sudah berubah; muat ulang.",
            { from: actual, allowed: OWNER_CAPA_TRANSITIONS[actual] ?? [] },
          );
        }
        await auditMine(
          tx,
          ctx,
          "corrective_action",
          id,
          values.status !== undefined ? "status_change" : "update",
          values.status !== undefined
            ? `corrective action status: ${from} -> ${String(values.status)}`
            : "corrective action progress updated",
          values.status !== undefined ? { status: from } : null,
          values.status !== undefined ? { status: String(values.status) } : null,
        );
        return updated;
      });
      if (!row) return notFoundMine(c);
      // SA-HSE-0035 P2b — response PATCH juga memuat nama pemeriksa bila sudah ada.
      const data = await ctxDb(ctx, (db: any) =>
        attachCapaVerifierInTx(db, ctx.tenantId, safeRow(row)),
      );
      apiHeaders(c, principal);
      return c.json({ entity: "corrective-actions", data });
    } catch (err) {
      return failMine(c, err);
    }
  },
);

/* --------------- SA-HSE-0036 B2 — Inspeksi milik pemeriksa ----------------- */

/** Subset transisi owner (D36-4=A: lock/close/buka-lagi tetap admin/HSE). */
const OWNER_INSPECTION_TRANSITIONS: Record<string, readonly string[]> = {
  draft: ["in_progress"],
  in_progress: ["submitted"],
};

const inspectionPatchBody = z
  .strictObject({
    status: z.enum(INSPECTION_STATUSES).optional(),
    notes: z.string().max(5000).nullish(),
    locationOnSite: z.string().max(500).nullish(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Body kosong" });

function ownInspectionWhere(ctx: MyContext, id?: string, status?: string) {
  const filters: any[] = [
    eq(inspectionTable.tenantId, ctx.tenantId),
    eq(inspectionTable.inspectorTenantUserId, ctx.tenantUserId),
    isNull(inspectionTable.deletedAt),
  ];
  if (id) filters.push(eq(inspectionTable.id, id));
  if (status) filters.push(eq(inspectionTable.status, status));
  return and(...filters);
}

/** GET /v1/general/inspections — daftar inspeksi yang ditugaskan kepada saya. */
generalRoutes.get("/inspections", requireGeneralPrincipal, async (c) => {
  try {
    const principal = c.get("principal") as GeneralPrincipal;
    const checked = await requireMyContext(c, principal, "entity.read.mine");
    if (checked instanceof Response) return checked;
    const ctx = checked;
    const status = c.req.query("status");
    if (status && !(INSPECTION_STATUSES as readonly string[]).includes(status)) {
      return invalidBody(c, ["status"]);
    }
    const query = parseEntityQuery(c.req.query() as Record<string, string>);
    const filters: any[] = [ownInspectionWhere(ctx, undefined, status ?? undefined)];
    if (query.q) filters.push(ilike(inspectionTable.reference, `%${query.q}%`));
    const where = and(...filters);
    return ctxDb(ctx, async (db: any) => {
      const [rows, totals] = await Promise.all([
        db
          .select()
          .from(inspectionTable)
          .where(where)
          .orderBy(
            desc(inspectionTable.occurredAt),
            desc(inspectionTable.createdAt),
            desc(inspectionTable.id),
          )
          .limit(query.limit)
          .offset(query.offset),
        db.select({ c: count() }).from(inspectionTable).where(where),
      ]);
      apiHeaders(c, principal);
      return c.json({
        entity: "inspections",
        data: rows.map(safeRow),
        total: Number(totals[0]?.c ?? 0),
        limit: query.limit,
        offset: query.offset,
      });
    });
  } catch (err) {
    return failMine(c, err);
  }
});

/** GET /v1/general/inspections/:id — bukan pemeriksa → 404. */
generalRoutes.get("/inspections/:id", requireGeneralPrincipal, async (c) => {
  try {
    const principal = c.get("principal") as GeneralPrincipal;
    const checked = await requireMyContext(c, principal, "entity.read.mine");
    if (checked instanceof Response) return checked;
    const ctx = checked;
    const id = c.req.param("id");
    if (!UUID_RE.test(id)) return notFoundMine(c);
    return ctxDb(ctx, async (db: any) => {
      const [row] = await db
        .select()
        .from(inspectionTable)
        .where(ownInspectionWhere(ctx, id))
        .limit(1);
      if (!row) return notFoundMine(c);
      const data = await attachInspectionPeopleInTx(db, ctx.tenantId, safeRow(row));
      apiHeaders(c, principal);
      return c.json({ entity: "inspections", data });
    });
  } catch (err) {
    return failMine(c, err);
  }
});

/**
 * PATCH /v1/general/inspections/:id — progres pemeriksa:
 * `draft→in_progress→submitted` + catatan/lokasi saat draft|in_progress.
 * `→closed` / reopen / locked / server-managed → 403 / 400 / 409.
 */
generalRoutes.patch(
  "/inspections/:id",
  requireGeneralPrincipal,
  csrfGuard,
  async (c) => {
    try {
      const principal = c.get("principal") as GeneralPrincipal;
      const checked = await requireMyContext(c, principal, "inspection.update.own");
      if (checked instanceof Response) return checked;
      const ctx = checked;
      const id = c.req.param("id");
      if (!UUID_RE.test(id)) return notFoundMine(c);
      const body = inspectionPatchBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return invalidBody(c, zodIssues(body.error));
      const to = body.data.status;
      const outcome = await ctxDb(ctx, async (tx: any) => {
        const where = ownInspectionWhere(ctx, id);
        const [current] = await tx.select().from(inspectionTable).where(where).limit(1).for("update");
        if (!current) return notFoundMine(c);
        const from = String(current.status);
        const statusChange = to !== undefined && to !== from;
        if (to === "closed" || (from === "closed" && statusChange)) {
          return new ApiWriteError(
            403,
            "forbidden",
            "Penutupan dan pembukaan kembali inspeksi dilakukan admin/HSE.",
            { reason: "admin_only_status" },
          );
        }
        const allowed = OWNER_INSPECTION_TRANSITIONS[from] ?? [];
        if (statusChange && !allowed.includes(to)) {
          return new ApiWriteError(409, "invalid_transition", `Transisi status tidak diizinkan: ${from} -> ${to}.`, {
            from,
            to,
            allowed,
          });
        }
        const contentKeys = Object.keys(body.data).filter((k) => k !== "status");
        const hasContent = contentKeys.length > 0;
        if (current.locked && (hasContent || statusChange)) {
          return new ApiWriteError(409, "locked", "Inspeksi terkunci. Hubungi admin/HSE untuk membuka kuncinya.", {
            reason: "locked_content",
          });
        }
        if (hasContent && from !== "draft" && from !== "in_progress") {
          return new ApiWriteError(409, "invalid_transition", "Isi inspeksi hanya dapat diubah saat draft atau sedang dikerjakan.", {
            from,
            allowed,
          });
        }
        const values: Record<string, unknown> = { updatedAt: new Date() };
        if (body.data.notes !== undefined) values.notes = body.data.notes;
        if (body.data.locationOnSite !== undefined) values.locationOnSite = body.data.locationOnSite;
        if (statusChange) values.status = to;
        if (to === "submitted") {
          values.submittedAt = new Date();
          values.submittedByTenantUserId = ctx.tenantUserId;
        }
        const casWhere = statusChange ? and(where, eq(inspectionTable.status, from)) : where;
        const [updated] = await tx
          .update(inspectionTable)
          .set(values)
          .where(casWhere)
          .returning();
        if (!updated) {
          const [latest] = await tx.select().from(inspectionTable).where(where).limit(1);
          if (!latest) return notFoundMine(c);
          const actual = String(latest.status);
          if (statusChange && actual === to) {
            return await attachInspectionPeopleInTx(tx, ctx.tenantId, safeRow(latest));
          }
          return new ApiWriteError(409, "invalid_transition", "Status inspeksi sudah berubah; muat ulang.", {
            from: actual,
            allowed: OWNER_INSPECTION_TRANSITIONS[actual] ?? [],
          });
        }
        await auditMine(
          tx,
          ctx,
          "inspection_record",
          id,
          statusChange ? "status_change" : "update",
          statusChange
            ? `inspection status: ${from} -> ${String(to)}`
            : "inspection progress updated",
          statusChange ? { status: from } : null,
          statusChange ? { status: String(to) } : null,
        );
        return await attachInspectionPeopleInTx(tx, ctx.tenantId, safeRow(updated));
      });
      if (outcome instanceof ApiWriteError) throw outcome;
      if (outcome instanceof Response) return outcome;
      apiHeaders(c, principal);
      return c.json({ entity: "inspections", data: outcome });
    } catch (err) {
      return failMine(c, err);
    }
  },
);

/* -------------- SA-HSE-0036 C — Dokumen milik pemilik (baca) --------------- */
// D36-6 ditunda (Fase E): TANPA unduh versi/ack; D36-8=A: baca-saja,
// TANPA POST/PATCH G1. Master DOCX tetap admin-only (document-downloads.ts).

function ownDocumentWhere(ctx: MyContext, id?: string, status?: string) {
  const filters: any[] = [
    eq(documentsTable.tenantId, ctx.tenantId),
    eq(documentsTable.ownerTenantUserId, ctx.tenantUserId),
    isNull(documentsTable.deletedAt),
  ];
  if (id) filters.push(eq(documentsTable.id, id));
  if (status) filters.push(eq(documentsTable.status, status));
  return and(...filters);
}

/** GET /v1/general/documents — daftar dokumen milik saya. */
generalRoutes.get("/documents", requireGeneralPrincipal, async (c) => {
  try {
    const principal = c.get("principal") as GeneralPrincipal;
    const checked = await requireMyContext(c, principal, "entity.read.mine");
    if (checked instanceof Response) return checked;
    const ctx = checked;
    const status = c.req.query("status");
    if (status && !(DOCUMENT_STATUSES as readonly string[]).includes(status)) {
      return invalidBody(c, ["status"]);
    }
    const query = parseEntityQuery(c.req.query() as Record<string, string>);
    const filters: any[] = [ownDocumentWhere(ctx, undefined, status ?? undefined)];
    if (query.q) {
      filters.push(
        or(
          ilike(documentsTable.title, `%${query.q}%`),
          ilike(documentsTable.key, `%${query.q}%`),
          ilike(documentsTable.description, `%${query.q}%`),
        ),
      );
    }
    const where = and(...filters);
    return ctxDb(ctx, async (db: any) => {
      const [rows, totals] = await Promise.all([
        db
          .select()
          .from(documentsTable)
          .where(where)
          .orderBy(desc(documentsTable.createdAt), desc(documentsTable.id))
          .limit(query.limit)
          .offset(query.offset),
        db.select({ c: count() }).from(documentsTable).where(where),
      ]);
      apiHeaders(c, principal);
      return c.json({
        entity: "documents",
        data: rows.map(safeRow),
        total: Number(totals[0]?.c ?? 0),
        limit: query.limit,
        offset: query.offset,
      });
    });
  } catch (err) {
    return failMine(c, err);
  }
});

/** GET /v1/general/documents/:id — bukan pemilik → 404; baca-saja. */
generalRoutes.get("/documents/:id", requireGeneralPrincipal, async (c) => {
  try {
    const principal = c.get("principal") as GeneralPrincipal;
    const checked = await requireMyContext(c, principal, "entity.read.mine");
    if (checked instanceof Response) return checked;
    const ctx = checked;
    const id = c.req.param("id");
    if (!UUID_RE.test(id)) return notFoundMine(c);
    return ctxDb(ctx, async (db: any) => {
      const [row] = await db
        .select()
        .from(documentsTable)
        .where(ownDocumentWhere(ctx, id))
        .limit(1);
      if (!row) return notFoundMine(c);
      const data = await attachDocumentPeopleInTx(db, ctx.tenantId, safeRow(row));
      apiHeaders(c, principal);
      return c.json({ entity: "documents", data });
    });
  } catch (err) {
    return failMine(c, err);
  }
});

/* ------------- SA-HSE-0036 D — Peralatan yang dipegang saya ---------------- */
// D36-9 ditunda (tidak ada lapor hilang di Fase D); D36-11 ditunda ke Fase G:
// TANPA POST/PATCH G1, checkout, atau work order.

function ownEquipmentWhere(ctx: MyContext, id?: string, status?: string) {
  const personIds = ctx.personIds?.length ? ctx.personIds : [NO_PERSON_SENTINEL];
  const filters: any[] = [
    eq(equipmentTable.tenantId, ctx.tenantId),
    inArray(equipmentTable.currentHolderPersonId, personIds),
    isNull(equipmentTable.deletedAt),
  ];
  if (id) filters.push(eq(equipmentTable.id, id));
  if (status) filters.push(eq(equipmentTable.status, status));
  return and(...filters);
}

const NO_PERSON_SENTINEL = "00000000-0000-0000-0000-000000000000";

/** GET /v1/general/equipment — hanya peralatan di tangan `people` milik sesi. */
generalRoutes.get("/equipment", requireGeneralPrincipal, async (c) => {
  try {
    const principal = c.get("principal") as GeneralPrincipal;
    const checked = await requireMyContext(c, principal, "entity.read.mine");
    if (checked instanceof Response) return checked;
    const ctx = checked;
    ctx.personIds = await resolvePersonIds(ctx); // fail-closed: tanpa people → []
    const status = c.req.query("status");
    if (status && !(EQUIPMENT_STATUSES as readonly string[]).includes(status)) {
      return invalidBody(c, ["status"]);
    }
    const query = parseEntityQuery(c.req.query() as Record<string, string>);
    const filters: any[] = [ownEquipmentWhere(ctx, undefined, status ?? undefined)];
    if (query.q) {
      filters.push(
        or(
          ilike(equipmentTable.assetTag, `%${query.q}%`),
          ilike(equipmentTable.name, `%${query.q}%`),
          ilike(equipmentTable.serialNumber, `%${query.q}%`),
        ),
      );
    }
    const where = and(...filters);
    return ctxDb(ctx, async (db: any) => {
      const [rows, totals] = await Promise.all([
        db
          .select()
          .from(equipmentTable)
          .where(where)
          .orderBy(desc(equipmentTable.createdAt), desc(equipmentTable.id))
          .limit(query.limit)
          .offset(query.offset),
        db.select({ c: count() }).from(equipmentTable).where(where),
      ]);
      apiHeaders(c, principal);
      return c.json({
        entity: "equipment",
        data: rows.map(safeRow),
        total: Number(totals[0]?.c ?? 0),
        limit: query.limit,
        offset: query.offset,
      });
    });
  } catch (err) {
    return failMine(c, err);
  }
});

/** GET /v1/general/equipment/:id — bukan pemegang → 404; baca-saja. */
generalRoutes.get("/equipment/:id", requireGeneralPrincipal, async (c) => {
  try {
    const principal = c.get("principal") as GeneralPrincipal;
    const checked = await requireMyContext(c, principal, "entity.read.mine");
    if (checked instanceof Response) return checked;
    const ctx = checked;
    ctx.personIds = await resolvePersonIds(ctx);
    const id = c.req.param("id");
    if (!UUID_RE.test(id)) return notFoundMine(c);
    return ctxDb(ctx, async (db: any) => {
      const [row] = await db
        .select()
        .from(equipmentTable)
        .where(ownEquipmentWhere(ctx, id))
        .limit(1);
      if (!row) return notFoundMine(c);
      const data = await attachEquipmentHolderInTx(db, ctx.tenantId, safeRow(row));
      apiHeaders(c, principal);
      return c.json({ entity: "equipment", data });
    });
  } catch (err) {
    return failMine(c, err);
  }
});
