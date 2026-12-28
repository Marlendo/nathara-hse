/**
 * SA-HSE-0033 P9 — pembacaan/ekspor audit-log (D33-14 = A).
 *
 * Guard kanonis: A1 admin/HSE (`denyNonHseSession`) → `requirePrincipal` →
 * permission `admin.audit.read` → tenant mapping sesi. Semua query memakai
 * `withTenantDb(tenantId)` DAN predikat `tenant_id` eksplisit.
 *
 * REDAKSI WAJIB: tidak pernah mengembalikan `actorIp`, `actorUserAgent`,
 * `before`, `after`, atau `dedupKey` — proyeksi ada di `lib/audit-export.ts`.
 * NOL migrasi, NOL dependency baru, NOL perubahan enum/guard.
 */
import { and, eq, or } from "drizzle-orm";
import { Hono } from "hono";
import type { Context } from "hono";
import {
  tenantUsers as tenantUsersTable,
  users as usersTable,
} from "@beaconhs/db/schema";

/**
 * Jembatan tipe: `@beaconhs/db` (drizzle-orm 0.45.2) vs BE (0.45.4),
 * sama seperti `lib/provision.ts` — TANPA menaikkan dependency.
 */
const users: any = usersTable;
const tenantUsers: any = tenantUsersTable;
import { auditExport, auditReject } from "../../lib/audit";
import { AUDIT_UNKNOWN_ACTOR, auditActorName } from "../../lib/audit-labels";
import {
  AUDIT_CSV_COLUMNS,
  AUDIT_MAX_PAGE_SIZE,
  AUDIT_MAX_ROWS,
  AUDIT_PAGE_SIZE,
  auditCsvValue,
  fetchAuditExportRows,
  fetchAuditPage,
  parseAuditWindow,
  type AuditActorResolver,
  type AuditFilter,
} from "../../lib/audit-export";
import { withTenantDb } from "../../lib/db";
import {
  csvColumns,
  csvResponse,
  isPrefetch,
  prefetchResponse,
  selectCsvColumns,
  timestamped,
} from "../../lib/export-format";
import { apiError, apiHeaders } from "../../lib/http";
import {
  hasPermission,
  requirePrincipal,
  tenantIdFor,
  type Principal,
  type PrincipalEnv,
} from "../../lib/principal";
import { denyNonHseSession } from "../../middlewares/guard";

type C = Context<PrincipalEnv>;

export const auditLogRoutes = new Hono<PrincipalEnv>();

function failureReason(err: unknown): string {
  return err instanceof Error ? err.name : "unknown";
}

function integerParam(value: string | null, fallback: number, min: number, max: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) return -1;
  return Math.min(max, Math.max(min, parsed));
}

type QueryResult =
  | { ok: true; params: URLSearchParams; filter: AuditFilter; limit: number; offset: number }
  | { ok: false; response: Response };

function readQuery(c: C, withPaging: boolean): QueryResult {
  const params = new URL(c.req.url).searchParams;
  const window = parseAuditWindow(params);
  if (!window.ok) {
    return {
      ok: false,
      response:
        window.reason === "invalid_date"
          ? apiError(c, 400, "invalid_request", "Format tanggal tidak valid. Gunakan YYYY-MM-DD atau ISO datetime.")
          : apiError(c, 400, "invalid_request", "Rentang tanggal tidak valid (from harus ≤ to, maksimal 366 hari)."),
    };
  }
  const entityType = params.get("entityType")?.trim().slice(0, 120) || undefined;
  const action = params.get("action")?.trim().slice(0, 120) || undefined;
  const limit = withPaging
    ? integerParam(params.get("limit"), AUDIT_PAGE_SIZE, 1, AUDIT_MAX_PAGE_SIZE)
    : AUDIT_PAGE_SIZE;
  const offset = withPaging ? integerParam(params.get("offset"), 0, 0, 1_000_000) : 0;
  if (limit < 0 || offset < 0) {
    return { ok: false, response: apiError(c, 400, "invalid_request", "limit/offset tidak valid.") };
  }
  return {
    ok: true,
    params,
    filter: { from: window.from, to: window.to, entityType, action },
    limit,
    offset,
  };
}

/**
 * Resolusi `actorUserId` → nama manusiawi khusus konteks tenant sesi:
 * `tenant_users.displayName` (bila ada) mengalahkan `users.name`; baris tak
 * ditemukan/attribut opak → `"Tidak diketahui"`. UUID aktor tidak pernah
 * dikirim ke FE/CSV.
 */
function actorNameResolver(tx: any, tenantId: string): AuditActorResolver {
  return async (actorIds) => {
    const names = new Map<string, string>();
    for (let i = 0; i < actorIds.length; i += 200) {
      const chunk = actorIds.slice(i, i + 200);
      if (chunk.length === 0) continue;
      const userRows = await (tx as any)
        .select({ id: users.id, name: users.name })
        .from(users)
        .where(or(...chunk.map((id) => eq(users.id, id))));
      for (const row of userRows as any[]) {
        if (!row?.id) continue;
        const name = auditActorName(row.name);
        if (name !== AUDIT_UNKNOWN_ACTOR) names.set(String(row.id), name);
      }
      const memberRows = await (tx as any)
        .select({ userId: tenantUsers.userId, displayName: tenantUsers.displayName })
        .from(tenantUsers)
        .where(
          and(
            eq(tenantUsers.tenantId, tenantId),
            or(...chunk.map((id) => eq(tenantUsers.userId, id))),
          ),
        );
      for (const row of memberRows as any[]) {
        if (!row?.userId) continue;
        const name = auditActorName(row.displayName);
        if (name !== AUDIT_UNKNOWN_ACTOR) names.set(String(row.userId), name);
      }
    }
    return names;
  };
}

type Authorized = { ok: true; principal: Principal; tenantId: string } | { ok: false; response: Response };

async function authorize(c: C): Promise<Authorized> {
  const principal = c.get("principal");
  if (!hasPermission(principal, "admin.audit.read")) {
    auditReject("audit-log-permission", { status: 403 });
    return { ok: false, response: apiError(c, 403, "forbidden", "Tidak memiliki izin membaca log audit.") };
  }
  const tenantId = await tenantIdFor(principal);
  if (!tenantId) {
    auditReject("audit-log-tenant", { status: 403 });
    return { ok: false, response: apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.") };
  }
  return { ok: true, principal, tenantId };
}

/** GET /v1/audit-log — halaman JSON terpaginsi (default 25/366 hari). */
auditLogRoutes.get("/audit-log", denyNonHseSession, requirePrincipal, async (c) => {
  try {
    const access = await authorize(c);
    if (!access.ok) return access.response;
    const query = readQuery(c, true);
    if (!query.ok) return query.response;
    const { rows, total } = await withTenantDb(access.tenantId, (tx) =>
      fetchAuditPage(
        tx,
        access.tenantId,
        query.filter,
        query.limit,
        query.offset,
        actorNameResolver(tx, access.tenantId),
      ),
    );
    apiHeaders(c, access.principal);
    return c.json(
      {
        data: rows,
        total,
        limit: query.limit,
        offset: query.offset,
        from: new Date(query.filter.from).toISOString().slice(0, 10),
        to: new Date(query.filter.to).toISOString().slice(0, 10),
      } as never,
      200 as never,
    );
  } catch (err) {
    auditReject("audit-log-list", { reason: failureReason(err) });
    return apiError(c, 500, "internal", "Gagal membaca log audit.");
  }
});

/** GET /v1/audit-log/export.csv — redaksi D33-14, maks 10.000 baris. */
auditLogRoutes.get("/audit-log/export.csv", denyNonHseSession, requirePrincipal, async (c) => {
  if (isPrefetch(c)) return prefetchResponse();
  try {
    const access = await authorize(c);
    if (!access.ok) return access.response;
    const query = readQuery(c, false);
    if (!query.ok) return query.response;
    const { rows, overflow } = await withTenantDb(access.tenantId, (tx) =>
      fetchAuditExportRows(tx, access.tenantId, query.filter, actorNameResolver(tx, access.tenantId)),
    );
    if (overflow) {
      c.header("X-Nathara-Export-Row-Limit", String(AUDIT_MAX_ROWS));
      return apiError(c, 422, "row_limit", `Ekspor melebihi ${AUDIT_MAX_ROWS} baris. Persempit filter.`);
    }

    const columns = csvColumns(AUDIT_CSV_COLUMNS.map(([label]) => label));
    const selection = selectCsvColumns(query.params, columns);
    auditExport("audit-log", { format: "csv", count: rows.length });
    return csvResponse(
      c,
      access.principal,
      timestamped("audit-log", "csv"),
      selection.headers,
      rows.map((row) => selection.project(AUDIT_CSV_COLUMNS.map(([, field]) => auditCsvValue(row, field)))),
    );
  } catch (err) {
    auditReject("audit-log-export", { reason: failureReason(err) });
    return apiError(c, 500, "internal", "Gagal membuat ekspor log audit.");
  }
});
