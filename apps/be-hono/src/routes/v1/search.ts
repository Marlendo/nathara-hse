/**
 * B2-1 — global search (port `app/api/search/route.ts`). GET sahaja,
 * 401 jujur tanpa sesi/API-key, NOL mutasi, hard LIMIT 5 per group.
 */
import { Hono } from "hono";
import { and, count, eq, ilike, or } from "drizzle-orm";
type PgTable = any;
import {
  correctiveActions as correctiveActionsSchema,
  documents as documentsSchema,
  equipmentItems as equipmentItemsSchema,
  hazidAssessments as hazidAssessmentsSchema,
  incidents as incidentsSchema,
  people as peopleSchema,
} from "@beaconhs/db/schema";
// Boundary any: schema @beaconhs/db (drizzle 0.45.2) vs BE (0.45.4).
const correctiveActions: any = correctiveActionsSchema;
const documents: any = documentsSchema;
const equipmentItems: any = equipmentItemsSchema;
const hazidAssessments: any = hazidAssessmentsSchema;
const incidents: any = incidentsSchema;
const people: any = peopleSchema;
import { getDb, withTenantDb } from "../../lib/db";
import { apiError, apiHeaders } from "../../lib/http";
// SA-HSE-0016 — `/v1/search` global TETAP A1 (non-HSE → 403 jelas + audit).
import { denyNonHseSession } from "../../middlewares/guard";
import { requirePrincipal, tenantIdFor, type PrincipalEnv } from "../../lib/principal";
import { searchQuery } from "../../schemas/v1";

export const searchRoutes = new Hono<PrincipalEnv>();

type GroupType = "incidents" | "corrective_actions" | "people" | "equipment" | "documents" | "hazid_assessments";
type Item = { id: string; label: string; sublabel?: string; href: string };
type Group = { type: GroupType; total: number; items: Item[] };

const PER_GROUP_LIMIT = 5;

function col(table: PgTable, name: string): any {
  return (table as unknown as Record<string, unknown>)[name];
}

async function runGroup(
  tx: any,
  tenantId: string,
  table: PgTable,
  fields: string[],
  q: string,
  label: (row: Record<string, unknown>) => string,
  sublabel: (row: Record<string, unknown>) => string | undefined,
  href: (id: string) => string,
): Promise<Group | null> {
  const terms = fields
    .map((name) => col(table, name))
    .filter(Boolean)
    .map((value) => ilike(value, `%${q}%`));
  if (terms.length === 0) return null;
  // Predikat eksplisit tetap (defense-in-depth); GUC di `tx` adalah jalur
  // utama saat role hse_app memakai FORCE RLS (SA-HSE §55a A1).
  const where = and(eq(col(table, "tenantId"), tenantId), or(...terms));
  const [rows, totals] = await Promise.all([
    tx.select().from(table).where(where).limit(PER_GROUP_LIMIT),
    tx.select({ c: count() }).from(table).where(where),
  ]);
  return {
    type: "" as GroupType,
    total: Number(totals[0]?.c ?? 0),
    items: rows.map((row: any) => {
      const safe = row as Record<string, unknown>;
      return { id: String(safe.id), label: label(safe), sublabel: sublabel(safe), href: href(String(safe.id)) };
    }),
  };
}

searchRoutes.get("/", denyNonHseSession, requirePrincipal, async (c) => {
  const parsed = searchQuery.safeParse(c.req.query());
  if (!parsed.success) {
    apiHeaders(c, c.get("principal"));
    return c.json({ q: "", groups: [] as Group[] });
  }
  const principal = c.get("principal");
  const tenantId = await tenantIdFor(principal);
  if (!tenantId) {
    apiHeaders(c, principal);
    return c.json({ q: parsed.data.q, groups: [] as Group[] });
  }
  const q = parsed.data.q;
  try {
    const specs: Array<{
      type: GroupType;
      table: PgTable;
      fields: string[];
      label: (row: Record<string, unknown>) => string;
      sublabel: (row: Record<string, unknown>) => string | undefined;
      href: (id: string) => string;
    }> = [
      {
        type: "incidents",
        table: incidents as unknown as PgTable,
        fields: ["reference", "title", "description"],
        label: (r) => `${r.reference ?? ""} · ${r.title ?? ""}`.trim(),
        sublabel: (r) => (r.status ? String(r.status) : undefined),
        href: (id) => `/incidents/${id}`,
      },
      {
        type: "corrective_actions",
        table: correctiveActions as unknown as PgTable,
        fields: ["reference", "title"],
        label: (r) => `${r.reference ?? ""} · ${r.title ?? ""}`.trim(),
        sublabel: () => undefined,
        href: (id) => `/corrective-actions/${id}`,
      },
      {
        type: "people",
        table: people as unknown as PgTable,
        fields: ["firstName", "lastName", "employeeNo", "email"],
        label: (r) => `${r.firstName ?? ""} ${r.lastName ?? ""}`.trim(),
        sublabel: (r) => (r.email ? String(r.email) : undefined),
        href: (id) => `/people/${id}`,
      },
      {
        type: "equipment",
        table: equipmentItems as unknown as PgTable,
        fields: ["assetTag", "name", "serialNumber"],
        label: (r) => `${r.assetTag ?? ""} · ${r.name ?? ""}`.trim(),
        sublabel: (r) => (r.status ? String(r.status) : undefined),
        href: (id) => `/equipment/${id}`,
      },
      {
        type: "documents",
        table: documents as unknown as PgTable,
        fields: ["title", "key", "description"],
        label: (r) => String(r.title ?? r.key ?? ""),
        sublabel: (r) => (r.key ? String(r.key) : undefined),
        href: (id) => `/documents/${id}`,
      },
      {
        type: "hazid_assessments",
        table: hazidAssessments as unknown as PgTable,
        fields: ["reference", "jobScope"],
        label: (r) => String(r.reference ?? ""),
        sublabel: (r) => (r.jobScope ? String(r.jobScope) : undefined),
        href: (id) => `/hazard-assessments/${id}`,
      },
    ];
    // SA-HSE §55a A1 — semua group search jalan di SATU transaksi dengan
    // `app.tenant_id` dari sesi; fail-closed bila tenant tak ter-resolve.
    const groups = await withTenantDb(
      tenantId,
      (tx: any) =>
        Promise.all(
          specs.map(async (spec) => {
            const group = await runGroup(
              tx,
              tenantId,
              spec.table,
              spec.fields,
              q,
              spec.label,
              spec.sublabel,
              spec.href,
            );
            return group ? { ...group, type: spec.type } : null;
          }),
        ),
      getDb(),
    );
    apiHeaders(c, principal);
    return c.json({ q, groups: groups.filter(Boolean) as Group[] });
  } catch {
    return apiError(c, 500, "internal", "Internal server error");
  }
});
