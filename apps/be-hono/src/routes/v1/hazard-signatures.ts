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
import { Hono, type Context } from "hono";
import { and, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  attachments,
  auditLog,
  hazidAssessmentSignatures,
  hazidAssessments,
  people,
  tenantUsers,
} from "@beaconhs/db/schema";
import { auditReject } from "../../lib/audit";
import { getDb, withTenantDb } from "../../lib/db";
import { MAX_SIGNING_CREW } from "../../lib/hazid-workflow";
import { apiError, apiHeaders } from "../../lib/http";
import { ApiWriteError, runIdempotentMutation } from "../../lib/idempotency";
import {
  csrfGuard,
  hasPermission,
  requirePrincipal,
  tenantIdFor,
  type Principal,
  type PrincipalEnv,
} from "../../lib/principal";
import { deleteR2Object, putR2Object, r2Configured, r2Key } from "../../lib/r2";
import {
  SignatureInkError,
  decodeSignatureDataUrl,
  type DecodedSignature,
} from "../../lib/signature-ink";
import {
  signatureActionParam,
  signatureCrewBody,
  signatureParam,
  signatureRosterQuery,
  signatureSignBody,
} from "../../schemas/batch2";
import { denyNonHseSession } from "../../middlewares/guard";
import { issueAttachmentCapability } from "./attachments";

export const hazardSignatureRoutes = new Hono<PrincipalEnv>();

const assessmentTable: any = hazidAssessments;
const signatureTable: any = hazidAssessmentSignatures;
const peopleTable: any = people;
const tenantUsersTable: any = tenantUsers;
const attachmentTable: any = attachments;
const auditLogTable: any = auditLog;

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
        // SA-HSE-0025 Step 2 — field aditif (kontrak GET lama tetap).
        frozen: Boolean(parent.signingFrozenAt),
        page: query.data.crewPage,
        perPage: query.data.crewPerPage,
      });
    } catch (err) {
      auditReject("signature-roster", { reason: err instanceof Error ? err.name : "unknown" });
      return apiError(c, 500, "internal", "Gagal memuat daftar tanda tangan.");
    }
  },
);

/* ============================================================================
 * SA-HSE-0025 Step 2 — endpoint tanda tangan A/B/C.
 * Guard TIDAK berubah: denyNonHseSession → requirePrincipal → csrfGuard →
 * permission `hazid.update`. Audit tanpa PII (tanpa nama/email/ink/r2Key).
 * ========================================================================== */

function sessionUserId(principal: Principal): string | null {
  return principal.kind === "session" ? principal.session.userId : null;
}

/** Rantai `cause` drizzle/pg untuk deteksi error trigger DB (P0001). */
function errorChain(err: unknown): any[] {
  const chain: any[] = [];
  let current: any = err;
  for (let depth = 0; current && depth < 8; depth += 1) {
    chain.push(current);
    current = current.cause;
  }
  return chain;
}

function isHazidLockedError(err: unknown): boolean {
  return errorChain(err).some(
    (e) =>
      e?.code === "P0001" &&
      String(e?.message ?? "").toLowerCase().includes("locked"),
  );
}

function failSignature(c: Context, err: unknown) {
  if (err instanceof ApiWriteError) {
    return apiError(c, err.status, err.code, err.message, err.details);
  }
  if (isHazidLockedError(err)) {
    return apiError(c, 409, "locked", "Penilaian terkunci. Buka kunci dulu.");
  }
  auditReject("hazard-signature-error", {
    reason: err instanceof Error ? err.name : "unknown",
  });
  return apiError(c, 500, "internal", "Internal server error");
}

function requireHazidUpdate(c: Context<PrincipalEnv>) {
  const principal = c.get("principal");
  if (!hasPermission(principal, "hazid.update")) {
    auditReject("hazid-permission", { reason: "update" });
    return {
      error: apiError(c, 403, "forbidden", "Butuh permission hazid.update."),
    };
  }
  return { principal };
}

/** A — tambah roster resmi revisi aktif (roster immutable setelah freeze). */
async function addSigningCrew(
  tenantId: string,
  principal: Principal,
  id: string,
  body: { personIds: string[]; externalNames: string[] },
) {
  const db: any = getDb();
  return db.transaction(async (tx: any) => {
    const [parent] = await tx
      .select()
      .from(assessmentTable)
      .where(
        and(
          eq(assessmentTable.tenantId, tenantId),
          eq(assessmentTable.id, id),
          isNull(assessmentTable.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!parent) throw new ApiWriteError(404, "not_found", "Record tidak ditemukan");
    if (parent.locked) {
      throw new ApiWriteError(409, "locked", "Penilaian terkunci. Buka kunci dulu.");
    }
    if (parent.signingFrozenAt) {
      throw new ApiWriteError(
        409,
        "signing_started",
        "Pengumpulan tanda tangan sudah dimulai; mulai revisi baru untuk mengubah roster.",
      );
    }

    const uniquePersonIds = [...new Set(body.personIds)];
    if (uniquePersonIds.length > 0) {
      const found = await tx
        .select({ id: peopleTable.id })
        .from(peopleTable)
        .where(
          and(
            eq(peopleTable.tenantId, tenantId),
            inArray(peopleTable.id, uniquePersonIds),
            eq(peopleTable.status, "active"),
            isNull(peopleTable.deletedAt),
          ),
        );
      const foundIds = new Set(found.map((r: any) => String(r.id)));
      if (foundIds.size !== uniquePersonIds.length) {
        // Tanpa nama/email/id orang di details — hanya path issue.
        throw new ApiWriteError(400, "invalid_request", "Body tidak valid.", {
          issues: ["personIds contains inactive, deleted, or unknown person"],
        });
      }
    }

    const existing = await tx
      .select({
        personId: signatureTable.personId,
        externalName: signatureTable.externalName,
      })
      .from(signatureTable)
      .where(
        and(
          eq(signatureTable.tenantId, tenantId),
          eq(signatureTable.assessmentId, id),
          eq(signatureTable.revision, parent.signingRevision),
        ),
      );
    const existingPersonIds = new Set(
      existing.map((r: any) => r.personId).filter(Boolean).map(String),
    );
    const existingExternal = new Set(
      existing
        .map((r: any) => r.externalName)
        .filter(Boolean)
        .map((name: string) => name.trim().toLowerCase()),
    );

    const rows: Record<string, unknown>[] = [];
    for (const personId of uniquePersonIds) {
      if (existingPersonIds.has(personId)) continue;
      rows.push({
        tenantId,
        assessmentId: id,
        revision: parent.signingRevision,
        signatureType: "internal",
        personId,
      });
    }
    const seenExternal = new Set(existingExternal);
    for (const rawName of body.externalNames) {
      const name = rawName.trim();
      const key = name.toLowerCase();
      if (!name || seenExternal.has(key)) continue;
      seenExternal.add(key);
      rows.push({
        tenantId,
        assessmentId: id,
        revision: parent.signingRevision,
        signatureType: "external",
        externalName: name,
      });
    }

    if (existing.length + rows.length > MAX_SIGNING_CREW) {
      throw new ApiWriteError(409, "roster_full", "Roster maksimal 250 orang.");
    }
    if (rows.length === 0) {
      throw new ApiWriteError(
        409,
        "roster_unchanged",
        "Semua penandatangan sudah ada di roster revisi ini.",
      );
    }
    await tx.insert(signatureTable).values(rows);
    await tx.insert(auditLogTable).values({
      tenantId,
      actorUserId: sessionUserId(principal),
      entityType: "hazid_assessment",
      entityId: id,
      action: "update",
      summary: `Added ${rows.length} signing crew`,
      metadata: { revision: parent.signingRevision, added: rows.length },
    });
    return {
      status: 201,
      body: {
        entity: "hazard-assessment-signatures",
        data: {
          added: rows.length,
          crewTotal: existing.length + rows.length,
          revision: parent.signingRevision,
        },
      },
    };
  });
}

/**
 * B — mulai pengumpulan tanda tangan (`signingFrozenAt = now()`).
 * Sudah frozen → 200 idempotent `alreadyStarted:true` TANPA audit.
 */
async function startSigning(tenantId: string, principal: Principal, id: string) {
  const db: any = getDb();
  return db.transaction(async (tx: any) => {
    const [parent] = await tx
      .select()
      .from(assessmentTable)
      .where(
        and(
          eq(assessmentTable.tenantId, tenantId),
          eq(assessmentTable.id, id),
          isNull(assessmentTable.deletedAt),
        ),
      )
      .limit(1)
      .for("update");
    if (!parent) throw new ApiWriteError(404, "not_found", "Record tidak ditemukan");
    if (parent.locked) {
      throw new ApiWriteError(409, "locked", "Penilaian terkunci. Buka kunci dulu.");
    }
    if (parent.signingFrozenAt) {
      return {
        status: 200,
        body: {
          entity: "hazard-assessments",
          data: {
            id: String(parent.id),
            signingRevision: parent.signingRevision,
            signingFrozenAt: iso(parent.signingFrozenAt),
            frozen: true,
            alreadyStarted: true,
          },
        },
      };
    }
    const rosterRows = await tx
      .select({ id: signatureTable.id })
      .from(signatureTable)
      .where(
        and(
          eq(signatureTable.tenantId, tenantId),
          eq(signatureTable.assessmentId, id),
          eq(signatureTable.revision, parent.signingRevision),
        ),
      );
    if (rosterRows.length === 0) {
      throw new ApiWriteError(
        409,
        "roster_empty",
        "Roster tanda tangan kosong; tambah penandatangan dulu.",
      );
    }
    const frozenAt = new Date();
    await tx
      .update(assessmentTable)
      // SA-0033 P1: freeze mengubah Draft → Pending. `in_progress` dikecualikan
      // trigger konten, jadi tidak menaikkan `signing_revision`.
      .set({ signingFrozenAt: frozenAt, inProgress: false, updatedAt: frozenAt })
      .where(
        and(
          eq(assessmentTable.tenantId, tenantId),
          eq(assessmentTable.id, id),
        ),
      );
    await tx.insert(auditLogTable).values({
      tenantId,
      actorUserId: sessionUserId(principal),
      entityType: "hazid_assessment",
      entityId: id,
      action: "update",
      summary: `Signing started for revision ${parent.signingRevision}`,
      metadata: { revision: parent.signingRevision },
    });
    return {
      status: 200,
      body: {
        entity: "hazard-assessments",
        data: {
          id: String(parent.id),
          signingRevision: parent.signingRevision,
          signingFrozenAt: iso(frozenAt),
          frozen: true,
          alreadyStarted: false,
        },
      },
    };
  });
}

/**
 * C — catat tanda tangan satu baris roster revisi aktif.
 * Upload R2 di luar transaksi; gagal DB setelah upload → objek dihapus
 * (best effort). CAS `signature_attachment_id IS NULL` menjamin baris
 * signed TIDAK pernah ditimpa di revisi yang sama.
 */
export async function signSignatureRow(
  tenantId: string,
  principal: Principal,
  id: string,
  signatureId: string,
  decoded: DecodedSignature,
  revision: number,
) {
  const key = r2Key("signatures", `signature.${decoded.extension}`);
  const uploaded = await putR2Object(key, decoded.bytes, decoded.contentType);
  if (!uploaded.ok) {
    auditReject("signature-upload", { status: 502 });
    throw new ApiWriteError(502, "bad_gateway", "Gagal menyimpan tanda tangan ke R2.");
  }
  try {
    // §54a P1 — tabel signature/attachment/audit memakai FORCE RLS: GUC
    // `app.tenant_id` dari tenant sesi diset di transaksi yang sama dengan CAS.
    return await withTenantDb(tenantId, async (tx: any) => {
      const [parent] = await tx
        .select()
        .from(assessmentTable)
        .where(
          and(
            eq(assessmentTable.tenantId, tenantId),
            eq(assessmentTable.id, id),
            isNull(assessmentTable.deletedAt),
          ),
        )
        .limit(1)
        .for("update");
      if (!parent) throw new ApiWriteError(404, "not_found", "Record tidak ditemukan");
      if (parent.locked) {
        throw new ApiWriteError(409, "locked", "Penilaian terkunci.");
      }
      if (!parent.signingFrozenAt) {
        throw new ApiWriteError(
          409,
          "signing_not_started",
          "Mulai pengumpulan tanda tangan dulu.",
        );
      }
      if (revision !== parent.signingRevision) {
        throw new ApiWriteError(
          409,
          "revision_mismatch",
          "Revisi tanda tangan sudah berubah; muat ulang.",
          { expected: parent.signingRevision, received: revision },
        );
      }
      const [slot] = await tx
        .select()
        .from(signatureTable)
        .where(
          and(
            eq(signatureTable.tenantId, tenantId),
            eq(signatureTable.assessmentId, id),
            eq(signatureTable.id, signatureId),
            eq(signatureTable.revision, parent.signingRevision),
          ),
        )
        .limit(1)
        .for("update");
      if (!slot) {
        throw new ApiWriteError(
          404,
          "not_found",
          "Signature tidak ditemukan pada revisi aktif.",
        );
      }
      if (slot.signatureAttachmentId || slot.signedAt) {
        throw new ApiWriteError(
          409,
          "already_signed",
          "Penandatangan ini sudah tanda tangan.",
        );
      }
      if (slot.personId) {
        const [person] = await tx
          .select({ id: peopleTable.id })
          .from(peopleTable)
          .where(
            and(
              eq(peopleTable.tenantId, tenantId),
              eq(peopleTable.id, slot.personId),
              eq(peopleTable.status, "active"),
              isNull(peopleTable.deletedAt),
            ),
          )
          .limit(1);
        if (!person) {
          throw new ApiWriteError(
            409,
            "signer_inactive",
            "Penandatangan tidak aktif; keluarkan dari roster.",
          );
        }
      }
      const [attachment] = await tx
        .insert(attachmentTable)
        .values({
          tenantId,
          uploadedBy: sessionUserId(principal),
          kind: "signature",
          r2Key: key,
          contentType: decoded.contentType,
          sizeBytes: decoded.bytes.length,
          filename: `signature.${decoded.extension}`,
        })
        .returning({ id: attachmentTable.id });
      const [row] = await tx
        .update(signatureTable)
        .set({
          signatureAttachmentId: attachment.id,
          signedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(signatureTable.tenantId, tenantId),
            eq(signatureTable.assessmentId, id),
            eq(signatureTable.id, signatureId),
            isNull(signatureTable.signatureAttachmentId),
          ),
        )
        .returning({
          id: signatureTable.id,
          revision: signatureTable.revision,
          signedAt: signatureTable.signedAt,
        });
      if (!row) {
        throw new ApiWriteError(
          409,
          "already_signed",
          "Penandatangan ini sudah tanda tangan.",
        );
      }
      await tx.insert(auditLogTable).values({
        tenantId,
        actorUserId: sessionUserId(principal),
        entityType: "hazid_assessment_signature",
        entityId: signatureId,
        action: "sign",
        summary: `Signed assessment revision ${revision}`,
        metadata: { revision, principal: principal.kind },
      });
      return {
        status: 200,
        body: {
          entity: "hazard-assessment-signatures",
          data: {
            id: String(row.id),
            assessmentId: id,
            revision: row.revision,
            signedAt: iso(row.signedAt),
          },
        },
      };
    });
  } catch (err) {
    await deleteR2Object(key);
    throw err;
  }
}

hazardSignatureRoutes.post(
  "/:id/signatures",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    try {
      const g = requireHazidUpdate(c);
      if (g.error) return g.error;
      const principal = g.principal;
      const params = signatureParam.safeParse(c.req.param());
      if (!params.success) return apiError(c, 404, "not_found", "Not found");
      const body = signatureCrewBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) {
        return apiError(c, 400, "invalid_request", "Body tidak valid.", {
          issues: body.error.issues.map((i) => i.path.join(".")).slice(0, 20),
        });
      }
      const tenantId = await tenantIdFor(principal);
      if (!tenantId) {
        return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");
      }
      const key = c.req.header("idempotency-key") ?? null;
      const result = await runIdempotentMutation(
        principal,
        {
          method: c.req.method,
          path: new URL(c.req.url).pathname,
          key,
          body: body.data,
        },
        async () => addSigningCrew(tenantId, principal, params.data.id, body.data),
      );
      apiHeaders(c, principal, { "Idempotency-Replayed": result.header });
      return c.json(result.body, result.status as never);
    } catch (err) {
      return failSignature(c, err);
    }
  },
);

hazardSignatureRoutes.post(
  "/:id/signing/start",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    try {
      const g = requireHazidUpdate(c);
      if (g.error) return g.error;
      const principal = g.principal;
      const params = signatureParam.safeParse(c.req.param());
      if (!params.success) return apiError(c, 404, "not_found", "Not found");
      const tenantId = await tenantIdFor(principal);
      if (!tenantId) {
        return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");
      }
      const key = c.req.header("idempotency-key") ?? null;
      const result = await runIdempotentMutation(
        principal,
        {
          method: c.req.method,
          path: new URL(c.req.url).pathname,
          key,
          body: null,
        },
        async () => startSigning(tenantId, principal, params.data.id),
      );
      apiHeaders(c, principal, { "Idempotency-Replayed": result.header });
      return c.json(result.body, result.status as never);
    } catch (err) {
      return failSignature(c, err);
    }
  },
);

hazardSignatureRoutes.post(
  "/:id/signatures/:signatureId/sign",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    try {
      const g = requireHazidUpdate(c);
      if (g.error) return g.error;
      const principal = g.principal;
      const params = signatureActionParam.safeParse(c.req.param());
      if (!params.success) return apiError(c, 404, "not_found", "Not found");
      const body = signatureSignBody.safeParse(await c.req.json().catch(() => null));
      if (!body.success) {
        return apiError(c, 400, "invalid_request", "Body tidak valid.", {
          issues: body.error.issues.map((i) => i.path.join(".")).slice(0, 20),
        });
      }
      if (!r2Configured()) {
        return apiError(c, 503, "unavailable", "Penyimpanan R2 belum dikonfigurasi.");
      }
      let decoded: DecodedSignature;
      try {
        decoded = decodeSignatureDataUrl(body.data.ink);
      } catch (err) {
        if (err instanceof SignatureInkError) {
          return apiError(
            c,
            err.code === "ink_too_large" ? 413 : 400,
            err.code,
            err.message,
          );
        }
        throw err;
      }
      const tenantId = await tenantIdFor(principal);
      if (!tenantId) {
        return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");
      }
      const key = c.req.header("idempotency-key") ?? null;
      const result = await runIdempotentMutation(
        principal,
        {
          method: c.req.method,
          path: new URL(c.req.url).pathname,
          key,
          body: body.data,
        },
        async () =>
          signSignatureRow(
            tenantId,
            principal,
            params.data.id,
            params.data.signatureId,
            decoded,
            body.data.revision,
          ),
      );
      apiHeaders(c, principal, { "Idempotency-Replayed": result.header });
      return c.json(result.body, result.status as never);
    } catch (err) {
      return failSignature(c, err);
    }
  },
);
