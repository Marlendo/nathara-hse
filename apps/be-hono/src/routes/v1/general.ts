/**
 * SA-HSE-0016 §5e — endpoint umum G1 (non-HSE 200, HSE 200).
 *
 * Default-deny: G1 = sesi+sub+email (TANPA peran) + permission MINIMAL.
 * SETIAP query dipaksa `milik-sendiri` di BE (tenant + owner), termasuk bila
 * FE tidak mengirim `?scope=mine`. `?scope=all` ditolak 403. Tidak ada
 * mutasi, ekspor, lampiran, atau akses ke entitas tanpa kolom pemilik.
 */
import { Hono } from "hono";
import { and, count, eq } from "drizzle-orm";
import * as schema from "@beaconhs/db/schema";
import { getDb } from "../../lib/db";
import { apiError, apiHeaders } from "../../lib/http";
import { MINE_SPECS, mineWhere, type MineContext, type MineSpec } from "../../lib/general-scope";
import { parseEntityQuery, safeRow } from "../../lib/entity-registry";
import {
  generalTenantUserFor,
  hasPermission,
  requireGeneralPrincipal,
  type GeneralPrincipal,
  type PrincipalEnv,
} from "../../lib/principal";

export const generalRoutes = new Hono<PrincipalEnv>();

const PER_GROUP_LIMIT = 5;
const TABLES = schema as unknown as Record<string, any>;

type GroupType =
  | "incidents"
  | "corrective_actions"
  | "people"
  | "documents"
  | "hazid_assessments"
  | "training";

const SEARCH_GROUPS: ReadonlyArray<{ type: GroupType; entity: string }> = [
  { type: "incidents", entity: "incidents" },
  { type: "corrective_actions", entity: "corrective-actions" },
  { type: "people", entity: "people" },
  { type: "documents", entity: "documents" },
  { type: "hazid_assessments", entity: "hazard-assessments" },
  { type: "training", entity: "training" },
];

function rejectScope(c: Parameters<typeof apiError>[0]) {
  return apiError(c, 403, "forbidden", "Cakupan data hanya milik-sendiri.");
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
  const rows = await (getDb() as any)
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
  const db: any = getDb();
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
      const db: any = getDb();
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
    }),
  );
  apiHeaders(c, principal);
  return c.json({ q, groups });
});
