/**
 * B2-1 — `/v1/:entity` generik (port 1:1 kontrak `app/api/v1/[entity]/*`).
 * Method/body/header/query TETAP; guard default-deny via requirePrincipal;
 * error seragam + audit ringan; NOL secret di log.
 *
 * B2-3 — temuan DevOps §9.4: `denyNonHseSession` dipasang SEBELUM
 * `requirePrincipal` di SEMUA handler generik. Sesi SSO valid non-admin/HSE
 * kini ditolak 403 jelas + audit `sso.login.denied reason=role-scope`
 * (bukan 401 default-deny); tanpa sesi tetap 401 jujur. Jalur API-key
 * tidak tersentuh (middleware hanya memeriksa cookie sesi).
 */
import { Hono } from "hono";
import type { Context } from "hono";
import { auditReject } from "../../lib/audit";
import {
  deleteEntityRow,
  getEntityRow,
  insertEntityRow,
  listEntityRows,
  parseEntityQuery,
  patchEntityRow,
  patchCorrectiveActionRow,
  patchHazardAssessmentRow,
  patchInspectionRow,
  publicApiEntity,
  transitionIncidentRow,
} from "../../lib/entity-registry";
import { capaCreateIssues } from "../../lib/capa-workflow";
import { inspectionCreateIssues } from "../../lib/inspection-workflow";
import { isIncidentStatus } from "../../lib/incident-workflow";
import { attachIncidentReporter } from "../../lib/incident-reporter";
import { ApiWriteError, runIdempotentMutation } from "../../lib/idempotency";
import { apiError, apiHeaders } from "../../lib/http";
import { denyNonHseSession } from "../../middlewares/guard";
import { attachCapaPeople } from "../../lib/capa-people";
import { attachInspectionPeople } from "../../lib/inspection-people";
import { attachDocumentPeople } from "../../lib/document-people";
import { attachEquipmentPeople } from "../../lib/equipment-people";
import { csrfGuard, hasPermission, requirePrincipal, type Principal, type PrincipalEnv } from "../../lib/principal";
import { validateEntityWriteBody } from "../../schemas/batch2";
import {
  entityParam,
  entityRecordParam,
  entityWriteBody,
  idempotencyHeader,
} from "../../schemas/v1";

export const entityRoutes = new Hono<PrincipalEnv>();

type GuardResult = { principal: Principal; error?: undefined } | { principal?: undefined; error: Response };

function fail(c: Context, err: unknown) {
  if (err instanceof ApiWriteError) return apiError(c, err.status, err.code, err.message, err.details);
  auditReject("entity-error", { reason: err instanceof Error ? err.name : "unknown" });
  return apiError(c, 500, "internal", "Internal server error");
}

function guard(c: Context<PrincipalEnv>, required: string | null, label: string): GuardResult {
  const principal = c.get("principal");
  if (!principal || !hasPermission(principal, required)) {
    auditReject("entity-permission", { reason: label });
    return {
      error: apiError(c, 403, "forbidden", `This key cannot ${label} — grant permission ${required}.`),
    };
  }
  return { principal };
}

entityRoutes.get("/:entity", denyNonHseSession, requirePrincipal, async (c) => {
  try {
    const params = entityParam.safeParse(c.req.param());
    if (!params.success) return apiError(c, 404, "not_found", "Unknown entity");
    const entity = publicApiEntity(params.data.entity);
    if (!entity) {
      auditReject("entity-unknown", { reason: "read" });
      return apiError(c, 404, "not_found", `Unknown entity "${params.data.entity}"`);
    }
    const g = guard(c, entity.readPermission, "read");
    if (g.error) return g.error;
    const query = parseEntityQuery(c.req.query() as Record<string, string>);
    const page = await listEntityRows(entity, g.principal, query);
    // SA-HSE-0035 P2b / 0036 B1 — enrichment aditif nama pada list CAPA /
    // Inspeksi (1 query batch per halaman, bukan N+1); entitas lain tak berubah.
    const data =
      params.data.entity === "corrective-actions"
        ? await attachCapaPeople(g.principal, page.data)
        : params.data.entity === "inspections"
          ? await attachInspectionPeople(g.principal, page.data)
          : params.data.entity === "documents"
            ? await attachDocumentPeople(g.principal, page.data)
            : params.data.entity === "equipment"
              ? await attachEquipmentPeople(g.principal, page.data)
              : page.data;
    apiHeaders(c, g.principal);
    return c.json({ entity: params.data.entity, ...page, data });
  } catch (err) {
    return fail(c, err);
  }
});

entityRoutes.post("/:entity", denyNonHseSession, requirePrincipal, csrfGuard, async (c) => {
  try {
    const params = entityParam.safeParse(c.req.param());
    if (!params.success) return apiError(c, 404, "not_found", "Unknown entity");
    const entity = publicApiEntity(params.data.entity);
    if (!entity) return apiError(c, 404, "not_found", `Unknown entity "${params.data.entity}"`);
    if (!entity.writePermission) {
      return apiError(c, 405, "method_not_allowed", `"${params.data.entity}" is read-only — POST is not supported.`);
    }
    const g = guard(c, entity.writePermission, "write");
    if (g.error) return g.error;
    const body = entityWriteBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) {
      return apiError(c, 400, "invalid_request", "Content-Type/body tidak valid.", {
        issues: body.error.issues.map((i) => i.path.join(".")).slice(0, 20),
      });
    }
    // B2-2 — edge-zod per entitas (incidents/CAPA/HIRA); entitas lain tetap B2-1.
    const edge = validateEntityWriteBody(params.data.entity, body.data);
    if (!edge.ok) {
      auditReject("entity-validation", { reason: params.data.entity });
      return apiError(c, 400, "invalid_request", "Body entitas tidak valid.", {
        issues: edge.issues,
      });
    }
    // Hasil parse zod (Date dari string ISO) yang dipakai jalur tulis, bukan
    // body mentah klien — mapper timestamptz drizzle butuh `Date` (§54a A1).
    const writeBody = edge.data;
    // SA-HSE-0026 §5 — kontrak create CAPA: title wajib, status hanya
    // `open` (D4), field server-managed ditolak; reference dibuat server
    // di insertEntityRow bila tidak dikirim.
    if (params.data.entity === "corrective-actions") {
      const issues = capaCreateIssues(writeBody);
      if (issues.length > 0) {
        auditReject("entity-validation", { reason: "corrective-actions" });
        return apiError(c, 400, "invalid_request", "Body corrective action tidak valid.", { issues });
      }
    }
    // SA-HSE-0034 §5 — kontrak create inspeksi: typeId + occurredAt wajib,
    // status hanya draft, field server-managed ditolak; `reference` dibuat
    // server di insertEntityRow. Mencegah 500 NOT NULL / FK.
    if (params.data.entity === "inspections") {
      const issues = inspectionCreateIssues(writeBody);
      if (issues.length > 0) {
        auditReject("entity-validation", { reason: "inspections" });
        return apiError(c, 400, "invalid_request", "Body inspeksi tidak valid.", { issues });
      }
    }
    const key = c.req.header("idempotency-key") ?? null;
    if (g.principal.kind === "apiKey") {
      const parsed = idempotencyHeader.safeParse(key);
      if (!parsed.success) {
        return apiError(c, 400, "invalid_request", parsed.error.issues[0]?.message ?? "Idempotency-Key invalid");
      }
    }
    const result = await runIdempotentMutation(
      g.principal,
      { method: c.req.method, path: new URL(c.req.url).pathname, key, body: writeBody },
      async () => ({
        status: 201,
        body: {
          entity: params.data.entity,
          data: await insertEntityRow(entity, g.principal, writeBody),
        },
      }),
    );
    apiHeaders(c, g.principal, { "Idempotency-Replayed": result.header });
    return c.json(result.body, result.status as never);
  } catch (err) {
    return fail(c, err);
  }
});

entityRoutes.get("/:entity/:id", denyNonHseSession, requirePrincipal, async (c) => {
  try {
    const params = entityRecordParam.safeParse(c.req.param());
    if (!params.success) return apiError(c, 400, "invalid_request", "Record id must be a uuid");
    const entity = publicApiEntity(params.data.entity);
    if (!entity || !entity.recordable) {
      return apiError(c, 404, "not_found", `No record endpoint for "${params.data.entity}"`);
    }
    const g = guard(c, entity.readPermission, "read");
    if (g.error) return g.error;
    const record = await getEntityRow(entity, g.principal, params.data.id);
    if (!record) return apiError(c, 404, "not_found", `No ${params.data.entity} with id ${params.data.id}`);
    // Field aditif read-only HANYA pada detail insiden (nama/email pelapor).
    // Entity lain, list, POST/PATCH, guard, dan RLS tidak berubah.
    const data =
      params.data.entity === "incidents"
        ? await attachIncidentReporter(g.principal, record)
        : params.data.entity === "corrective-actions"
          ? await attachCapaPeople(g.principal, record)
          : params.data.entity === "inspections"
            ? await attachInspectionPeople(g.principal, record)
            : params.data.entity === "documents"
              ? await attachDocumentPeople(g.principal, record)
              : params.data.entity === "equipment"
                ? await attachEquipmentPeople(g.principal, record)
                : record;
    apiHeaders(c, g.principal);
    return c.json({ entity: params.data.entity, data });
  } catch (err) {
    return fail(c, err);
  }
});

entityRoutes.patch("/:entity/:id", denyNonHseSession, requirePrincipal, csrfGuard, async (c) => {
  try {
    const params = entityRecordParam.safeParse(c.req.param());
    if (!params.success) return apiError(c, 400, "invalid_request", "Record id must be a uuid");
    const entity = publicApiEntity(params.data.entity);
    if (!entity || !entity.recordable || !entity.patchPermission) {
      return apiError(c, 405, "method_not_allowed", `"${params.data.entity}" does not support PATCH updates.`);
    }
    const g = guard(c, entity.patchPermission, "update");
    if (g.error) return g.error;
    const body = entityWriteBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return apiError(c, 400, "invalid_request", "Body tidak valid");
    const edge = validateEntityWriteBody(params.data.entity, body.data);
    if (!edge.ok) {
      auditReject("entity-validation", { reason: params.data.entity });
      return apiError(c, 400, "invalid_request", "Body entitas tidak valid.", {
        issues: edge.issues,
      });
    }
    // Sama seperti POST: pakai hasil parse (Date), bukan string ISO mentah.
    const writeBody = edge.data;
    const key = c.req.header("idempotency-key") ?? null;
    const result = await runIdempotentMutation(
      g.principal,
      { method: c.req.method, path: new URL(c.req.url).pathname, key, body: writeBody },
      async () => {
        // SA-HSE-0024 Step 1 — state machine status insiden. Kontrak PATCH
        // tetap; hanya bila body memuat `status` insiden yang sah secara enum.
        const incoming = writeBody.status;
        if (
          params.data.entity === "incidents" &&
          typeof incoming === "string" &&
          isIncidentStatus(incoming)
        ) {
          const outcome = await transitionIncidentRow(
            entity,
            g.principal,
            params.data.id,
            incoming,
            writeBody,
          );
          if (outcome.kind === "not_found") {
            throw new ApiWriteError(404, "not_found", "Record tidak ditemukan");
          }
          if (outcome.kind === "invalid") {
            auditReject("incident-transition", { status: 409, reason: "invalid-transition" });
            throw new ApiWriteError(
              409,
              "invalid_transition",
              `Transisi status tidak diizinkan: ${outcome.from} -> ${incoming}.`,
              { from: outcome.from, to: incoming, allowed: outcome.allowed },
            );
          }
          return { status: 200, body: { entity: params.data.entity, data: outcome.row } };
        }
        // SA-HSE-0025 Step 2 — matrix reviewStatus HIRA + field terkelola
        // server (400) + konten saat locked (409) + audit lock/unlock.
        // Kontrak PATCH tetap; hanya pengetatan makna field HIRA.
        if (params.data.entity === "hazard-assessments") {
          const outcome = await patchHazardAssessmentRow(
            entity,
            g.principal,
            params.data.id,
            writeBody,
          );
          switch (outcome.kind) {
            case "not_found":
              throw new ApiWriteError(404, "not_found", "Record tidak ditemukan");
            case "invalid_fields":
              throw new ApiWriteError(
                400,
                "invalid_request",
                `Field dikelola server: ${outcome.fields.join(", ")}`,
                { fields: outcome.fields },
              );
            case "locked":
              throw new ApiWriteError(
                409,
                "locked",
                "Penilaian terkunci. Buka kunci dulu untuk mengubah isi.",
              );
            case "invalid_state":
              throw new ApiWriteError(
                409,
                "invalid_state",
                "Draft belum bisa ditinjau. Kirim pengajuan terlebih dahulu.",
                { state: outcome.state },
              );
            case "signatures_incomplete":
              throw new ApiWriteError(
                409,
                "signatures_incomplete",
                "Penilaian belum bisa disetujui: tanda tangan belum lengkap.",
                {
                  reason: outcome.reason,
                  crewTotal: outcome.crewTotal,
                  signed: outcome.signed,
                },
              );
            case "review_conflict":
              throw new ApiWriteError(
                409,
                "invalid_transition",
                `Status tinjauan sudah berubah (sekarang: ${outcome.current}).`,
                { current: outcome.current },
              );
            case "conflict":
              throw new ApiWriteError(
                409,
                "conflict",
                "Data berubah bersamaan; muat ulang dan coba lagi.",
              );
            case "ok":
              return { status: 200, body: { entity: params.data.entity, data: outcome.row } };
          }
        }
        // SA-HSE-0026 Step 3 — state machine status CAPA (matrix 8 edge
        // incl. D1, close wajib ca.verify + verifier ≠ owner saat
        // verificationRequired, field server-managed 400, audit tanpa PII).
        if (params.data.entity === "corrective-actions") {
          const outcome = await patchCorrectiveActionRow(
            entity,
            g.principal,
            params.data.id,
            writeBody,
          );
          switch (outcome.kind) {
            case "not_found":
              throw new ApiWriteError(404, "not_found", "Record tidak ditemukan");
            case "invalid_fields":
              throw new ApiWriteError(
                400,
                "invalid_request",
                `Field tidak valid: ${outcome.fields.join(", ")}`,
                { fields: outcome.fields, issues: outcome.fields },
              );
            case "invalid_transition":
              auditReject("capa-transition", { status: 409, reason: "invalid-transition" });
              throw new ApiWriteError(
                409,
                "invalid_transition",
                `Transisi status tidak diizinkan: ${outcome.from} -> ${String(writeBody.status)}.`,
                { from: outcome.from, to: writeBody.status, allowed: outcome.allowed },
              );
            case "verify_forbidden":
              throw new ApiWriteError(403, "forbidden", "Butuh permission ca.verify untuk menutup CAPA.");
            case "verifier_required":
              throw new ApiWriteError(
                409,
                "verifier_required",
                "Verifikasi CAPA ini wajib dilakukan pengguna lewat sesi, bukan API key.",
                { reason: "session_required" },
              );
            case "verifier_is_owner":
              throw new ApiWriteError(
                409,
                "verifier_is_owner",
                "Pemeriksa tidak boleh sama dengan penanggung jawab (owner) CAPA.",
                { reason: "owner_is_verifier" },
              );
            case "ok":
              return { status: 200, body: { entity: params.data.entity, data: outcome.row } };
          }
        }
        // SA-HSE-0034 §4 — state machine + locked + audit inspeksi.
        // Kontrak PATCH tetap; intercept khusus entity `inspections`.
        if (params.data.entity === "inspections") {
          const outcome = await patchInspectionRow(
            entity,
            g.principal,
            params.data.id,
            writeBody,
          );
          switch (outcome.kind) {
            case "not_found":
              throw new ApiWriteError(404, "not_found", "Record tidak ditemukan");
            case "invalid_fields":
              throw new ApiWriteError(
                400,
                "invalid_request",
                `Field dikelola server: ${outcome.fields.join(", ")}`,
                { fields: outcome.fields },
              );
            case "invalid_transition":
              auditReject("inspection-transition", { status: 409, reason: "invalid-transition" });
              throw new ApiWriteError(
                409,
                "invalid_transition",
                `Transisi status tidak diizinkan: ${outcome.from} -> ${String(writeBody.status)}.`,
                { from: outcome.from, to: writeBody.status, allowed: outcome.allowed },
              );
            case "locked_required":
              throw new ApiWriteError(
                409,
                "locked_required",
                "Inspeksi harus terkunci dulu sebelum ditutup.",
                { reason: "not_locked", locked: false },
              );
            case "locked":
              throw new ApiWriteError(
                409,
                "locked",
                outcome.reason === "closed"
                  ? "Inspeksi closed tidak bisa dibuka kuncinya. Buka lagi (→ in_progress) dulu."
                  : "Inspeksi terkunci. Buka kunci dulu untuk mengubah isi.",
                { reason: outcome.reason },
              );
            case "conflict":
              throw new ApiWriteError(
                409,
                "conflict",
                "Data berubah bersamaan; muat ulang dan coba lagi.",
                outcome.fields ? { fields: outcome.fields } : undefined,
              );
            case "ok":
              return { status: 200, body: { entity: params.data.entity, data: outcome.row } };
          }
        }
        // Selain itu: jalur generik lama (patchEntityRow) TIDAK berubah.
        const data = await patchEntityRow(entity, g.principal, params.data.id, writeBody);
        if (!data) throw new ApiWriteError(404, "not_found", "Record tidak ditemukan");
        return { status: 200, body: { entity: params.data.entity, data } };
      },
    );
    apiHeaders(c, g.principal, { "Idempotency-Replayed": result.header });
    return c.json(result.body, result.status as never);
  } catch (err) {
    return fail(c, err);
  }
});

entityRoutes.delete("/:entity/:id", denyNonHseSession, requirePrincipal, csrfGuard, async (c) => {
  try {
    const params = entityRecordParam.safeParse(c.req.param());
    if (!params.success) return apiError(c, 400, "invalid_request", "Record id must be a uuid");
    const entity = publicApiEntity(params.data.entity);
    if (!entity || !entity.recordable || !entity.deletePermission) {
      return apiError(c, 405, "method_not_allowed", `"${params.data.entity}" does not support DELETE.`);
    }
    const g = guard(c, entity.deletePermission, "delete");
    if (g.error) return g.error;
    const key = c.req.header("idempotency-key") ?? null;
    const result = await runIdempotentMutation(
      g.principal,
      { method: c.req.method, path: new URL(c.req.url).pathname, key, body: null },
      async () => {
        const data = await deleteEntityRow(entity, g.principal, params.data.id);
        if (!data) throw new ApiWriteError(404, "not_found", "Record tidak ditemukan");
        return { status: 200, body: { entity: params.data.entity, data } };
      },
    );
    apiHeaders(c, g.principal, { "Idempotency-Replayed": result.header });
    return c.json(result.body, result.status as never);
  } catch (err) {
    return fail(c, err);
  }
});
