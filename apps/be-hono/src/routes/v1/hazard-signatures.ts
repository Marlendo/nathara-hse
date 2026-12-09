/**
 * B2-2 — `GET /v1/hazard-assessments/:id/signatures` (1 handler baru).
 *
 * Port 1:1 kontrak `apps/web/src/app/api/hazard-assessments/[id]/signatures/route.ts`
 * + `apps/web/src/lib/hazid-signing-roster.ts`: method GET, query `crewPage` /
 * `crewPerPage` / `crewSort` / `crewDir`, response `{rows,total,crewTotal,
 * signed,revision,locked,page,perPage}`, `Cache-Control: private, no-store`.
 *
 * Guard: denyNonHseSession (403 jelas) → requirePrincipal (401 jujur).
 * DB = drizzle langsung ke cluster sentral; NOL Supabase.from/RLS, NOL migrasi.
 * TIDAK ada token/code/secret/email mentah di log.
 */
import { Hono } from "hono";
import { and, count, desc, eq, isNull, sql } from "drizzle-orm";
import {
  hazidAssessmentSignatures,
  hazidAssessments,
  people,
  tenantUsers,
} from "@beaconhs/db/schema";
import { auditReject } from "../../lib/audit";
import { getDb } from "../../lib/db";
import { apiError, apiHeaders } from "../../lib/http";
import { requirePrincipal, tenantIdFor, type PrincipalEnv } from "../../lib/principal";
import { signatureParam, signatureRosterQuery } from "../../schemas/batch2";
import { denyNonHseSession } from "../../middlewares/guard";
import { issueAttachmentCapability } from "./attachments";

export const hazardSignatureRoutes = new Hono<PrincipalEnv>();

const assessmentTable: any = hazidAssessments;
const signatureTable: any = hazidAssessmentSignatures;
const peopleTable: any = people;
const tenantUsersTable: any = tenantUsers;

/** Nama tampilan identik dengan `loadHazidSigningRoster` (fallback berurutan). */
const displayName = sql<string>`coalesce(
  ${signatureTable.signerName},
  nullif(concat_ws(' ', ${peopleTable.firstName}, ${peopleTable.lastName}), ''),
  ${signatureTable.externalName},
  'Unknown'
)`;

function iso(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Capability attachment memakai HMAC B2-1 — jangan hardcode secret/cap di log. */
function signatureImage(attachmentId: unknown): string | null {
  if (!attachmentId) return null;
  try {
    const cap = issueAttachmentCapability(String(attachmentId));
    return `/v1/attachments/${encodeURIComponent(String(attachmentId))}?cap=${encodeURIComponent(cap)}`;
  } catch {
    auditReject("signature-capability", { status: 503 });
    return null;
  }
}

hazardSignatureRoutes.get(
  "/:id/signatures",
  denyNonHseSession,
  requirePrincipal,
  async (c) => {
    try {
      const params = signatureParam.safeParse(c.req.param());
      if (!params.success) return apiError(c, 404, "not_found", "Not found");
      const query = signatureRosterQuery.safeParse(c.req.query());
      if (!query.success) return apiError(c, 400, "invalid_request", "Query tidak valid");

      const principal = c.get("principal");
      const tenantId = await tenantIdFor(principal);
      if (!tenantId) {
        return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");
      }

      const db: any = getDb();
      const [parent] = await db
        .select()
        .from(assessmentTable)
        .where(
          and(
            eq(assessmentTable.tenantId, tenantId),
            eq(assessmentTable.id, params.data.id),
            isNull(assessmentTable.deletedAt),
          ),
        )
        .limit(1);
      if (!parent) return apiError(c, 404, "not_found", "Not found");

      const base = and(
        eq(signatureTable.tenantId, tenantId),
        eq(signatureTable.assessmentId, parent.id),
        eq(signatureTable.revision, parent.signingRevision),
      );
      const [counts] = await db
        .select({
          crewTotal: count(),
          signed: sql<number>`count(*) filter (where ${signatureTable.signatureAttachmentId} is not null)::int`,
        })
        .from(signatureTable)
        .where(base);
      const [matched] = await db.select({ total: count() }).from(signatureTable).where(base);

      const rows = await db
        .select({
          row: signatureTable,
          name: displayName,
          person: peopleTable,
          userId: tenantUsersTable.userId,
        })
        .from(signatureTable)
        .leftJoin(
          peopleTable,
          and(
            eq(peopleTable.tenantId, signatureTable.tenantId),
            eq(peopleTable.id, signatureTable.personId),
          ),
        )
        .leftJoin(
          tenantUsersTable,
          and(
            eq(tenantUsersTable.tenantId, signatureTable.tenantId),
            eq(tenantUsersTable.userId, peopleTable.userId),
            eq(tenantUsersTable.status, "active"),
            isNull(tenantUsersTable.removedAt),
          ),
        )
        .where(base)
        .orderBy(desc(signatureTable.createdAt), desc(signatureTable.id))
        .limit(query.data.crewPerPage)
        .offset((query.data.crewPage - 1) * query.data.crewPerPage);

      apiHeaders(c, principal);
      c.header("Cache-Control", "private, no-store");
      return c.json({
        rows: rows.map(({ row, name, person, userId }: any) => ({
          id: String(row.id),
          name,
          signedAt: iso(row.signedAt),
          image: signatureImage(row.signatureAttachmentId),
          requestedAt: iso(row.requestedAt),
          expiresAt: iso(row.requestExpiresAt),
          active: !row.personId || (Boolean(person) && person.status === "active" && !person.deletedAt),
          remoteAvailable:
            Boolean(userId) && person?.status === "active" && !person?.deletedAt,
        })),
        total: Number(matched?.total ?? 0),
        crewTotal: Number(counts?.crewTotal ?? 0),
        signed: Number(counts?.signed ?? 0),
        revision: parent.signingRevision,
        locked: Boolean(parent.locked),
        page: query.data.crewPage,
        perPage: query.data.crewPerPage,
      });
    } catch (err) {
      auditReject("signature-roster", { reason: err instanceof Error ? err.name : "unknown" });
      return apiError(c, 500, "internal", "Gagal memuat daftar tanda tangan.");
    }
  },
);
