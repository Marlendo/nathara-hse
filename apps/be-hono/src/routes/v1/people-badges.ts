/**
 * B2-4 — `GET /v1/people/:id/badge` (READ, NON-PDF).
 *
 * SA-HSE-0012 §6: "skema zod people/training/ppe + `badge` read (non-PDF
 * dulu)". Port data dari handler lama `apps/web/src/app/(app)/people/[id]/
 * badge/route.ts`: uuid person → tenant-aktif → izin `people.manage` → data
 * identitas untuk pratinjau kartu. Render PDF/QR dicetak di B2-6 — modul ini
 * SENGAJA tidak memuat `pdf-lib`/`qrcode` dan TIDAK mengembalikan nilai
 * `badgeToken` (hanya status keberadaannya).
 *
 * Guard: denyNonHseSession (403 jelas + audit `sso.login.denied`) →
 * requirePrincipal (401 jujur) → permission `people.manage` (403 + audit).
 * Jalur API-key tidak tersentuh middleware sesi. DB = drizzle langsung ke
 * cluster sentral; NOL Supabase.from/RLS, NOL migrasi, NOL secret di log.
 */
import { Hono } from "hono";
import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { people } from "@beaconhs/db/schema";
import { auditReject } from "../../lib/audit";
import { getDb } from "../../lib/db";
import { apiError, apiHeaders } from "../../lib/http";
import { hasPermission, requirePrincipal, tenantIdFor, type PrincipalEnv } from "../../lib/principal";
import { denyNonHseSession } from "../../middlewares/guard";

export const peopleBadgeRoutes = new Hono<PrincipalEnv>();

const badgeParam = z.object({ id: z.uuid("Record id must be a uuid") });
const peopleTable: any = people;

peopleBadgeRoutes.get("/:id/badge", denyNonHseSession, requirePrincipal, async (c) => {
  try {
    const params = badgeParam.safeParse(c.req.param());
    if (!params.success) {
      auditReject("people-badge-param", { status: 404 });
      return apiError(c, 404, "not_found", "Person not found.");
    }

    const principal = c.get("principal");
    if (!hasPermission(principal, "people.manage")) {
      auditReject("people-badge-permission", { status: 403 });
      return apiError(c, 403, "forbidden", "Anda tidak memiliki akses membaca badge people.");
    }
    const tenantId = await tenantIdFor(principal);
    if (!tenantId) {
      auditReject("people-badge-tenant", { status: 403 });
      return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");
    }

    const [row] = await (getDb() as any)
      .select({
        id: peopleTable.id,
        employeeNo: peopleTable.employeeNo,
        firstName: peopleTable.firstName,
        lastName: peopleTable.lastName,
        formalName: peopleTable.formalName,
        departmentId: peopleTable.departmentId,
        tradeId: peopleTable.tradeId,
        status: peopleTable.status,
        // Nilai token sengaja TIDAK dipilih keluar dari boundary handler ini.
        hasBadgeToken: peopleTable.badgeToken,
      })
      .from(peopleTable)
      .where(
        and(
          eq(peopleTable.id, params.data.id),
          eq(peopleTable.tenantId, tenantId),
          isNull(peopleTable.deletedAt),
        ),
      )
      .limit(1);

    if (!row) return apiError(c, 404, "not_found", "Person not found.");

    apiHeaders(c, principal, { "Cache-Control": "private, no-store" });
    return c.json({
      id: String(row.id),
      employeeNo: row.employeeNo ?? null,
      firstName: row.firstName,
      lastName: row.lastName,
      formalName: row.formalName ?? null,
      displayName: row.formalName || [row.firstName, row.lastName].filter(Boolean).join(" ").trim(),
      departmentId: row.departmentId ?? null,
      tradeId: row.tradeId ?? null,
      status: row.status,
      hasBadgeToken: Boolean(row.hasBadgeToken),
      // Token dibuat saat cetak pertama (B2-6); jangan kirim nilai token ke FE.
      verifyPathTemplate: "/verify/person/{badgeToken}",
      format: "json",
    });
  } catch (err) {
    auditReject("people-badge", { reason: err instanceof Error ? err.name : "unknown" });
    return apiError(c, 500, "internal", "Gagal memuat badge people.");
  }
});
