/**
 * B2-3 — `GET /v1/equipment/qr/labels` (1 handler baru, READ, NON-PDF).
 *
 * SA-HSE-0012 §6: "qr/labels read (non-PDF dulu; PDF ikut B2-6)". Port query
 * dari `apps/web/src/app/(app)/equipment/qr/labels/route.ts` +
 * `apps/web/src/lib/equipment-bulk-qr.ts`: `token` 11 char `[A-Za-z0-9_-]`,
 * `ids` CSV uuid (1..500, dedup), `Cache-Control: no-store`, 400 request
 * invalid, 409 token/scope expired. Respons = data label JSON (PDF menyusul
 * B2-6, NOL logika PDF/qrcode di BE ini — NOL dep baru).
 *
 * Guard: denyNonHseSession (403 jelas + audit `sso.login.denied`) →
 * requirePrincipal (401 jujur) → permission `equipment.read.site|all` (403).
 * DB = drizzle langsung ke cluster sentral; NOL Supabase.from/RLS, NOL migrasi.
 * TIDAK ada token/secret/email mentah di log atau respons.
 */
import { Hono } from "hono";
import { and, eq, inArray, isNull, max, min } from "drizzle-orm";
import {
  departments,
  equipmentCategories,
  equipmentInspectionSchedules,
  equipmentItems,
  equipmentTypes,
} from "@beaconhs/db/schema";
import { auditReject } from "../../lib/audit";
import { appBase } from "../../lib/config";
import { getDb } from "../../lib/db";
import { apiError, apiHeaders } from "../../lib/http";
import { hasPermission, requirePrincipal, tenantIdFor, type PrincipalEnv } from "../../lib/principal";
import { denyNonHseSession } from "../../middlewares/guard";

export const equipmentLabelRoutes = new Hono<PrincipalEnv>();

const MAX_LABELS = 500;
const BULK_TOKEN_RE = /^[A-Za-z0-9_-]{11}$/;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const itemsTable: any = equipmentItems;
const typesTable: any = equipmentTypes;
const categoriesTable: any = equipmentCategories;
const departmentsTable: any = departments;
const schedulesTable: any = equipmentInspectionSchedules;

type BulkQrRequest = { ids: string[]; token: string };

/** Identik `parseBulkQrRequest` lama (urutan validasi + dedup dipertahankan). */
export function parseBulkQrRequest(url: string): BulkQrRequest | null {
  const params = new URL(url).searchParams;
  const token = params.get("token") ?? "";
  if (!BULK_TOKEN_RE.test(token)) return null;
  const rawIds = (params.get("ids") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  if (rawIds.length === 0 || rawIds.length > MAX_LABELS || rawIds.some((id) => !UUID_RE.test(id))) {
    return null;
  }
  const ids = Array.from(new Set(rawIds));
  return ids.length > 0 ? { ids, token } : null;
}

function iso(value: unknown): string | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

equipmentLabelRoutes.get("/labels", denyNonHseSession, requirePrincipal, async (c) => {
  try {
    const request = parseBulkQrRequest(c.req.url);
    if (!request) {
      return apiError(c, 400, "invalid_request", "Invalid or expired QR sheet request");
    }

    const principal = c.get("principal");
    const allowed =
      hasPermission(principal, "equipment.read.site") ||
      hasPermission(principal, "equipment.read.all");
    if (!allowed) {
      auditReject("equipment-labels-permission", { status: 403 });
      return apiError(c, 403, "forbidden", "Anda tidak memiliki akses membaca label peralatan.");
    }
    const tenantId = await tenantIdFor(principal);
    if (!tenantId) {
      return apiError(c, 403, "forbidden", "Tenant HSE tidak ditemukan untuk sesi ini.");
    }

    const db: any = getDb();
    // `bulkQrToken` = scope token dari sheet ([id]/qr/read-only); baris yang
    // tidak cocok/terhapus/outside tenant gugur → 409 seperti kontrak lama.
    const scope = and(
      inArray(itemsTable.id, request.ids),
      isNull(itemsTable.deletedAt),
      eq(itemsTable.tenantId, tenantId),
      eq(itemsTable.bulkQrToken, request.token),
    );
    const rows = await db
      .select({
        id: itemsTable.id,
        name: itemsTable.name,
        assetTag: itemsTable.assetTag,
        serialNumber: itemsTable.serialNumber,
        qrToken: itemsTable.qrToken,
        typeName: typesTable.name,
        categoryName: categoriesTable.name,
        departmentName: departmentsTable.name,
      })
      .from(itemsTable)
      .leftJoin(typesTable, eq(typesTable.id, itemsTable.typeId))
      .leftJoin(categoriesTable, eq(categoriesTable.id, itemsTable.categoryId))
      .leftJoin(
        departmentsTable,
        and(
          eq(departmentsTable.tenantId, itemsTable.tenantId),
          eq(departmentsTable.id, itemsTable.departmentId),
        ),
      )
      .where(scope)
      .orderBy(itemsTable.assetTag);

    if (rows.length !== request.ids.length) {
      return apiError(c, 409, "conflict", "QR sheet request has expired");
    }

    const inspections = await db
      .select({
        equipmentItemId: schedulesTable.equipmentItemId,
        lastCompletedOn: max(schedulesTable.lastCompletedOn),
        nextDueOn: min(schedulesTable.nextDueOn),
      })
      .from(schedulesTable)
      .where(
        and(
          inArray(schedulesTable.equipmentItemId, request.ids),
          eq(schedulesTable.isActive, true),
        ),
      )
      .groupBy(schedulesTable.equipmentItemId);
    const cadence = new Map(inspections.map((item: any) => [item.equipmentItemId, item]));

    const base = appBase().replace(/\/$/, "");
    apiHeaders(c, principal, { "Cache-Control": "private, no-store" });
    return c.json({
      labels: rows.map((row: any) => {
        const schedule: any = cadence.get(row.id);
        return {
          id: String(row.id),
          equipmentName: row.name,
          equipmentAssetTag: row.assetTag,
          equipmentSerial: row.serialNumber,
          equipmentClass: [row.categoryName, row.typeName].filter(Boolean).join(" • ") || null,
          equipmentDivision: row.departmentName,
          lastInspection: iso(schedule?.lastCompletedOn),
          nextInspectionDue: iso(schedule?.nextDueOn),
          // URL scan identik `equipmentScanUrl` lama. Gambar QR/PDF = B2-6.
          verifyUrl: `${base}/equipment/scan/${row.qrToken}`,
        };
      }),
      total: rows.length,
      format: "json",
    });
  } catch (err) {
    auditReject("equipment-labels", { reason: err instanceof Error ? err.name : "unknown" });
    return apiError(c, 500, "internal", "Gagal memuat label peralatan.");
  }
});
