/**
 * SA-HSE-0033 P4 — `GET /v1/hazard-assessments/risk-summary`.
 *
 * Guard A1 kanonis: denyNonHseSession (403 jelas) → requirePrincipal (401
 * jujur) → permission `hazid.read.all`. DB = drizzle langsung ke cluster
 * sentral via `withTenantDb(tenantId)` (GUC tenant, bukan input klien).
 *
 * Skor = likelihood × severity dari baris anak `hazid_assessment_hazards`;
 * basis POST (setelah kontrol, D33-10). Cakupan HIRA AKTIF = predikat P3
 * `isHazidActive` (pending + unlocked + unfrozen + non-deleted), dengan
 * `active=0` untuk semua assessment non-deleted. Band dari matriks tenant
 * (`tenants.riskMatrix`) atau threshold bila kosong — logika murni ada di
 * `lib/hazid-risk.ts`. Response kecil, TANPA PII/nama/id orang.
 *
 * NOL migrasi, NOL dependency baru, NOL perubahan enum/guard.
 */
import { Hono } from "hono";
import { eq, sql } from "drizzle-orm";
import { tenants } from "@beaconhs/db/schema";
import { auditReject } from "../../lib/audit";
import { withTenantDb } from "../../lib/db";
import { apiError, apiHeaders } from "../../lib/http";
import { buildRiskSummary, type RiskScoreRow } from "../../lib/hazid-risk";
import {
  hasPermission,
  requirePrincipal,
  tenantIdFor,
  type PrincipalEnv,
} from "../../lib/principal";
import { denyNonHseSession } from "../../middlewares/guard";
import { riskSummaryQuery } from "../../schemas/batch2";

export const hazidRiskRoutes = new Hono<PrincipalEnv>();

// Boundary any: schema @beaconhs/db (drizzle 0.45.2) vs BE (0.45.4).
const tenantsTable: any = tenants;

hazidRiskRoutes.get("/risk-summary", denyNonHseSession, requirePrincipal, async (c) => {
  try {
    const principal = c.get("principal");
    if (!hasPermission(principal, "hazid.read.all")) {
      auditReject("hazid-risk-permission", { reason: "read.all" });
      return apiError(c, 403, "forbidden", "Butuh permission hazid.read.all.");
    }

    const query = riskSummaryQuery.safeParse(c.req.query());
    if (!query.success) {
      return apiError(c, 400, "invalid_request", "Query tidak valid.", {
        issues: query.error.issues.map((i) => i.path.join(".")).slice(0, 20),
      });
    }
    const { basis, active } = query.data;
    const activeOnly = active === "1";

    const tenantId = await tenantIdFor(principal);
    if (!tenantId) {
      return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");
    }

    const summary = await withTenantDb(tenantId, async (tx: any) => {
      const [tenant] = await tx
        .select({ riskMatrix: tenantsTable.riskMatrix })
        .from(tenantsTable)
        .where(eq(tenantsTable.id, tenantId))
        .limit(1);

      // Baris tanpa salah satu input skor masuk `unrated`, BUKAN Rendah (D-N5).
      const scoreExpr =
        basis === "pre"
          ? sql`(case when h.pre_likelihood is null or h.pre_severity is null
                    then null else h.pre_likelihood * h.pre_severity end)`
          : sql`(case when h.post_likelihood is null or h.post_severity is null
                    then null else h.post_likelihood * h.post_severity end)`;
      // Sama persis dengan `isHazidActive` P3; soft-deleted SELALU dikecualikan
      // (D-P3 / D-N4). `active=0` = semua status non-deleted.
      const activeCond = activeOnly
        ? sql`and a.review_status = 'pending' and a.locked = false and a.signing_frozen_at is null`
        : sql``;

      const result = await tx.execute(sql`
        select ${scoreExpr} as score, count(*)::int as n
        from hazid_assessment_hazards h
        join hazid_assessments a
          on a.tenant_id = h.tenant_id and a.id = h.assessment_id
        where a.tenant_id = ${tenantId}
          and a.deleted_at is null
          ${activeCond}
        group by 1
      `);
      const rows: RiskScoreRow[] = ((result as any)?.rows ?? []).map((row: any) => ({
        score: row.score == null ? null : Number(row.score),
        count: Number(row.n ?? row.count ?? 0),
      }));

      return buildRiskSummary({
        basis,
        activeOnly,
        rows,
        matrix: tenant?.riskMatrix ?? null,
      });
    });

    apiHeaders(c, principal);
    c.header("Cache-Control", "private, no-store");
    return c.json(summary);
  } catch (err) {
    auditReject("hazid-risk-summary", {
      reason: err instanceof Error ? err.name : "unknown",
    });
    return apiError(c, 500, "internal", "Gagal memuat sebaran risiko HIRA.");
  }
});
