/**
 * SA-HSE-0036 B1 — enrichment aditif nama/email orang + nama jenis Inspeksi.
 *
 * FIELD ADITIF READ-ONLY untuk response list/detail A1 (`/v1/inspections`):
 * `inspectorName/inspectorEmail`, `supervisorName/supervisorEmail`,
 * `submittedByName`, `closedByName`, `typeName`. Sumber: `tenant_users`
 * (tenant sesi) join `users` (displayName/name/email) dan `inspection_types`
 * (tenant sesi). Hanya nama/email yang diproyeksikan; `supabase_sub`, token,
 * cookie, dan secret TIDAK pernah ikut.
 *
 * Satu query batch per halaman untuk semua id unik (bukan N+1), fail-soft
 * (lookup gagal → `*Name=null` → FE menampilkan fallback). NOL perubahan
 * skema/endpoint/guard/RLS, NOL dependency baru.
 */
import { and, eq, inArray } from "drizzle-orm";
import {
  inspectionTypes as inspectionTypesSchema,
  tenantUsers as tenantUsersSchema,
  users as usersSchema,
} from "@beaconhs/db/schema";
import { withTenantDb } from "./db";
import { tenantIdFor, type Principal } from "./principal";

const tenantUsers = tenantUsersSchema as any;
const users = usersSchema as any;
const inspectionTypes = inspectionTypesSchema as any;

export type InspectionPeopleView = {
  inspectorName: string | null;
  inspectorEmail: string | null;
  supervisorName: string | null;
  supervisorEmail: string | null;
  submittedByName: string | null;
  closedByName: string | null;
  typeName: string | null;
};

const PEOPLE_KEYS = [
  "inspectorTenantUserId",
  "supervisorTenantUserId",
  "submittedByTenantUserId",
  "closedByTenantUserId",
] as const;

function cleaned(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** Satu batch query untuk semua id tenant_users unik pada satu halaman. */
export async function inspectionPeopleMapInTx(
  tx: any,
  tenantId: string,
  rows: readonly Record<string, unknown>[],
): Promise<Map<string, { name: string | null; email: string | null }>> {
  const ids = new Set<string>();
  for (const row of rows) {
    for (const key of PEOPLE_KEYS) {
      const value = row[key];
      if (typeof value === "string" && value !== "") ids.add(value);
    }
  }
  const map = new Map<string, { name: string | null; email: string | null }>();
  if (ids.size === 0) return map;
  try {
    const found = await tx
      .select({
        id: tenantUsers.id,
        displayName: tenantUsers.displayName,
        name: users.name,
        email: users.email,
      })
      .from(tenantUsers)
      .innerJoin(users, eq(users.id, tenantUsers.userId))
      .where(and(eq(tenantUsers.tenantId, tenantId), inArray(tenantUsers.id, [...ids])));
    for (const item of found) {
      map.set(String(item.id), {
        name: cleaned(item.displayName) ?? cleaned(item.name) ?? null,
        email: cleaned(item.email) ?? null,
      });
    }
  } catch {
    // Additive/display-only — jangan menggagalkan endpoint inspeksi karena lookup.
  }
  return map;
}

/** Satu batch query untuk semua id jenis inspeksi unik pada satu halaman. */
export async function inspectionTypeMapInTx(
  tx: any,
  tenantId: string,
  rows: readonly Record<string, unknown>[],
): Promise<Map<string, string>> {
  const ids = new Set<string>();
  for (const row of rows) {
    const value = row.typeId;
    if (typeof value === "string" && value !== "") ids.add(value);
  }
  const map = new Map<string, string>();
  if (ids.size === 0) return map;
  try {
    const found = await tx
      .select({ id: inspectionTypes.id, name: inspectionTypes.name })
      .from(inspectionTypes)
      .where(and(eq(inspectionTypes.tenantId, tenantId), inArray(inspectionTypes.id, [...ids])));
    for (const item of found) {
      const name = cleaned(item.name);
      if (name) map.set(String(item.id), name);
    }
  } catch {
    // Additive/display-only — fail-soft.
  }
  return map;
}

export function withInspectionPeople<T extends Record<string, unknown>>(
  row: T,
  peopleMap: Map<string, { name: string | null; email: string | null }>,
  typeMap: Map<string, string>,
): T & InspectionPeopleView {
  const person = (key: string) =>
    typeof row[key] === "string" ? peopleMap.get(row[key] as string) : undefined;
  const inspector = person("inspectorTenantUserId");
  const supervisor = person("supervisorTenantUserId");
  const submittedBy = person("submittedByTenantUserId");
  const closedBy = person("closedByTenantUserId");
  return {
    ...row,
    inspectorName: inspector?.name ?? null,
    inspectorEmail: inspector?.email ?? null,
    supervisorName: supervisor?.name ?? null,
    supervisorEmail: supervisor?.email ?? null,
    submittedByName: submittedBy?.name ?? null,
    closedByName: closedBy?.name ?? null,
    typeName: typeof row.typeId === "string" ? (typeMap.get(row.typeId) ?? null) : null,
  };
}

/** Jalur G1 (detail/PATCH pemilik): memakai `tx` yang SUDAH ber-GUC tenant. */
export async function attachInspectionPeopleInTx<T extends Record<string, unknown>>(
  tx: any,
  tenantId: string,
  row: T,
): Promise<T & InspectionPeopleView> {
  const [peopleMap, typeMap] = await Promise.all([
    inspectionPeopleMapInTx(tx, tenantId, [row]),
    inspectionTypeMapInTx(tx, tenantId, [row]),
  ]);
  return withInspectionPeople(row, peopleMap, typeMap);
}

/** Jalur A1 (list & detail): tenant dari prinsipal, bukan dari klien. */
export async function attachInspectionPeople<T extends Record<string, unknown>>(
  principal: Principal,
  rows: T[],
): Promise<(T & InspectionPeopleView)[]>;
export async function attachInspectionPeople<T extends Record<string, unknown>>(
  principal: Principal,
  row: T,
): Promise<T & InspectionPeopleView>;
export async function attachInspectionPeople<T extends Record<string, unknown>>(
  principal: Principal,
  input: T | T[],
): Promise<(T & InspectionPeopleView) | (T & InspectionPeopleView)[]> {
  const list = Array.isArray(input) ? input : [input];
  const tenantId = await tenantIdFor(principal);
  let peopleMap = new Map<string, { name: string | null; email: string | null }>();
  let typeMap = new Map<string, string>();
  if (tenantId && list.length > 0) {
    [peopleMap, typeMap] = await withTenantDb(tenantId, async (tx) =>
      Promise.all([
        inspectionPeopleMapInTx(tx, tenantId, list),
        inspectionTypeMapInTx(tx, tenantId, list),
      ]),
    );
  }
  const enriched = list.map((row) => withInspectionPeople(row, peopleMap, typeMap));
  return Array.isArray(input) ? enriched : enriched[0]!;
}
