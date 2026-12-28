/**
 * B2-1 — picker-options (port `app/api/picker-options/route.ts`, 2465 baris).
 * Kontrak: GET `?lookup=&query=&selected=&contextId=` → `{ options, hasMore }`
 * dengan batas 20 + 1. Implementasi inti lookup untuk modul B2-1; lookup
 * khusus modul berikutnya dikembalikan fail-closed (options kosong), BUKAN 500.
 */
import { Hono } from "hono";
import { and, asc, desc, eq, ilike, isNull, sql } from "drizzle-orm";
type PgTable = any;
import {
  departments as departmentsSchema,
  equipmentItems as equipmentItemsSchema,
  incidentClassifications as incidentClassificationsSchema,
  inspectionTypes as inspectionTypesSchema,
  orgUnits as orgUnitsSchema,
  people as peopleSchema,
  ppeTypes as ppeTypesSchema,
  tenantUsers as tenantUsersSchema,
  trainingCourses as trainingCoursesSchema,
  users as usersSchema,
} from "@beaconhs/db/schema";
// Boundary any: schema @beaconhs/db (drizzle 0.45.2) vs BE (0.45.4).
const departments: any = departmentsSchema;
const equipmentItems: any = equipmentItemsSchema;
const incidentClassifications: any = incidentClassificationsSchema;
const inspectionTypes: any = inspectionTypesSchema;
const orgUnits: any = orgUnitsSchema;
const people: any = peopleSchema;
const ppeTypes: any = ppeTypesSchema;
const tenantUsers: any = tenantUsersSchema;
const trainingCourses: any = trainingCoursesSchema;
const users: any = usersSchema;
import { HSE_REQUIRED_ROLE, HSE_REQUIRED_SCOPE } from "../../lib/config";
import { getDb, withTenantDb } from "../../lib/db";
import { apiHeaders } from "../../lib/http";
import { requirePrincipal, tenantIdFor, type PrincipalEnv } from "../../lib/principal";
import { pickerQuery } from "../../schemas/v1";

export const pickerRoutes = new Hono<PrincipalEnv>();

const LIMIT = 20;

type Option = { value: string; label: string; hint?: string; meta?: Record<string, unknown> };

function col(table: PgTable, name: string): any {
  return (table as unknown as Record<string, unknown>)[name];
}

function option(value: string, label: string, hint?: string, meta?: Record<string, unknown>): Option {
  return { value, label, ...(hint ? { hint } : {}), ...(meta ? { meta } : {}) };
}

function bound(rows: Option[]): { options: Option[]; hasMore: boolean } {
  return { options: rows.slice(0, LIMIT), hasMore: rows.length > LIMIT };
}

pickerRoutes.get("/", requirePrincipal, async (c) => {
  const parsed = pickerQuery.safeParse(c.req.query());
  const principal = c.get("principal");
  if (!parsed.success) {
    apiHeaders(c, principal);
    return c.json({ options: [] as Option[], hasMore: false });
  }
  const { lookup, query, selected } = parsed.data;
  const term = `%${query}%`;
  const tenantId = await tenantIdFor(principal);
  // SA-HSE §55a A1 — fail-closed bila tenant sesi tak ter-map; TANPA query
  // `getDb()` polos yang tanpa GUC (FORCE RLS ⇒ 0 baris / hasil bocor).
  if (!tenantId) {
    apiHeaders(c, principal);
    return c.json({ options: [] as Option[], hasMore: false });
  }
  const match = (table: PgTable, names: string[]) => {
    if (!query) return undefined;
    const parts = names.map((name) => col(table, name)).filter(Boolean).map((v) => ilike(v, term));
    if (selected) {
      const idCol = col(table, "id");
      if (idCol) parts.push(eq(idCol, selected));
    }
    return parts.length ? sql`(${sql.join(parts, sql` or `)})` : undefined;
  };
  const orderFirst = (table: PgTable) => (selected ? [desc(sql`${col(table, "id")} = ${selected}`)] : []);

  let result: { options: Option[]; hasMore: boolean } = { options: [], hasMore: false };
  try {
    // SA-HSE §55a A1 — seluruh lookup di transaksi yang SAMA dengan GUC
    // `app.tenant_id` dari sesi (`set_config(..., true)` transaction-local).
    await withTenantDb(tenantId, async (db: any) => {
      if (lookup === "incident-classifications" || lookup === "hazard-classifications") {
        const t = incidentClassifications as unknown as PgTable;
        const where = and(isNull(col(t, "deletedAt")), eq(col(t, "isActive"), 1), match(t, ["name", "code"]));
        const rows = await db.select().from(t).where(where).orderBy(...orderFirst(t), asc(col(t, "name"))).limit(LIMIT + 1);
        result = bound(rows.map((r: any) => option(String(r.id), String(r.name), r.code ? String(r.code) : undefined)));
      } else if (lookup.includes("location") || lookup.includes("sites") || lookup.endsWith("-units")) {
        const t = orgUnits as unknown as PgTable;
        const rows = await db
          .select()
          .from(t)
          .where(and(isNull(col(t, "deletedAt")), match(t, ["name", "code"])))
          .orderBy(...orderFirst(t), asc(col(t, "name")))
          .limit(LIMIT + 1);
        result = bound(rows.map((r: any) => option(String(r.id), String(r.name), r.code ? String(r.code) : undefined)));
      } else if (lookup === "incident-departments" || lookup === "equipment-edit-departments") {
        const t = departments as unknown as PgTable;
        const rows = await db.select().from(t).where(match(t, ["name"])).orderBy(asc(col(t, "name"))).limit(LIMIT + 1);
        result = bound(rows.map((r: any) => option(String(r.id), String(r.name))));
      } else if (lookup === "ppe-types" || lookup === "report-ppe-types") {
        const t = ppeTypes as unknown as PgTable;
        const rows = await db.select().from(t).where(match(t, ["name", "category"])).orderBy(asc(col(t, "name"))).limit(LIMIT + 1);
        result = bound(rows.map((r: any) => option(String(r.id), String(r.name), r.category ? String(r.category) : undefined)));
      } else if (lookup === "training-courses" || lookup === "training-course-options") {
        const t = trainingCourses as unknown as PgTable;
        const rows = await db.select().from(t).where(match(t, ["name", "code"])).orderBy(asc(col(t, "name"))).limit(LIMIT + 1);
        result = bound(rows.map((r: any) => option(String(r.id), String(r.name), r.code ? String(r.code) : undefined)));
      } else if (lookup === "inspection-types") {
        // SA-HSE-0034 Fase B (D6) — picker jenis inspeksi untuk form create.
        // Tenant-scoped eksplisit + `withTenantDb` (GUC aktif); NOL lookup
        // lintas tenant, read-only.
        const t = inspectionTypes as unknown as PgTable;
        const where = and(
          isNull(col(t, "deletedAt")),
          tenantId ? eq(col(t, "tenantId"), tenantId) : undefined,
          match(t, ["name"]),
        );
        const rows = await db
          .select()
          .from(t)
          .where(where)
          .orderBy(...orderFirst(t), asc(col(t, "name")))
          .limit(LIMIT + 1);
        result = bound(rows.map((r: any) => option(String(r.id), String(r.name))));
      } else if (
        lookup === "capa-owners" ||
        lookup === "inspection-inspectors" ||
        lookup === "document-owners" ||
        lookup === "equipment-holders"
      ) {
        // SA-HSE-0035 P2a / 0036 B1+C / 0037 — SATU helper SQL untuk keempat
        // lookup penugasan: gate admin/HSE, anggota aktif tenant sesi, nilai =
        // tenant_users.id (BUKAN people.id). Fail-closed: shape picker tetap
        // `{options:[],hasMore:false}`.
        const session = c.get("session");
        if (
          principal.kind !== "session" ||
          session?.role !== HSE_REQUIRED_ROLE ||
          session?.scope !== HSE_REQUIRED_SCOPE
        ) {
          result = { options: [], hasMore: false };
          return;
        }
        const tu = tenantUsers as unknown as PgTable;
        const u = users as unknown as PgTable;
        const parts = query
          ? [col(tu, "displayName"), col(u, "name"), col(u, "email")]
              .filter(Boolean)
              .map((column) => ilike(column, term))
          : [];
        if (selected) parts.push(eq(col(tu, "id"), selected));
        const rows = await db
          .select({
            id: col(tu, "id"),
            displayName: col(tu, "displayName"),
            name: col(u, "name"),
            email: col(u, "email"),
          })
          .from(tu)
          .innerJoin(u, eq(col(tu, "userId"), col(u, "id")))
          .where(
            and(
              eq(col(tu, "tenantId"), tenantId),
              eq(col(tu, "status"), "active"),
              isNull(col(tu, "removedAt")),
              parts.length ? sql`(${sql.join(parts, sql` or `)})` : undefined,
            ),
          )
          .orderBy(
            ...orderFirst(tu),
            asc(sql`coalesce(${col(tu, "displayName")}, ${col(u, "name")})`),
          )
          .limit(LIMIT + 1);
        result = bound(
          rows.map((r: any) =>
            option(
              String(r.id),
              String(r.displayName ?? r.name ?? ""),
              r.email ? String(r.email) : undefined,
            ),
          ),
        );
      } else if (lookup.includes("people") || lookup.includes("supervisors") || lookup.includes("owners")) {
        const t = people as unknown as PgTable;
        const rows = await db
          .select()
          .from(t)
          .where(and(isNull(col(t, "deletedAt")), tenantId ? eq(col(t, "tenantId"), tenantId) : undefined, match(t, ["firstName", "lastName", "employeeNo", "email"])))
          .orderBy(...orderFirst(t), asc(col(t, "firstName")))
          .limit(LIMIT + 1);
        result = bound(rows.map((r: any) => option(String(r.id), `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim(), r.email ? String(r.email) : undefined)));
      } else if (lookup.includes("equipment")) {
        const t = equipmentItems as unknown as PgTable;
        const rows = await db
          .select()
          .from(t)
          .where(and(isNull(col(t, "deletedAt")), tenantId ? eq(col(t, "tenantId"), tenantId) : undefined, match(t, ["assetTag", "name"])))
          .orderBy(...orderFirst(t), asc(col(t, "assetTag")))
          .limit(LIMIT + 1);
        result = bound(rows.map((r: any) => option(String(r.id), `${r.assetTag ?? ""} · ${r.name ?? ""}`.trim())));
      }
    }, getDb());
  } catch {
    result = { options: [], hasMore: false };
  }
  apiHeaders(c, principal);
  return c.json(result);
});
