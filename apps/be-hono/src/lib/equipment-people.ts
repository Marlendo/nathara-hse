/**
 * SA-HSE-0037 §6.1 — enrichment aditif nama/email pemegang Peralatan.
 *
 * FIELD ADITIF READ-ONLY untuk response list/detail A1 (`/v1/equipment`)
 * dan detail G1 (`/v1/general/equipment/:id`): `currentHolderName` +
 * `currentHolderEmail`. Sumber: `currentHolderTenantUserId` → `tenant_users`
 * (tenant sesi) → `users` (displayName/name/email), pola `capa-people.ts`.
 * Satu query batch per halaman (bukan N+1), fail-soft, NOL `supabase_sub`/
 * secret, NOL dep/skema/guard baru. Permukaan ekspor dipertahankan.
 */
import { and, eq, inArray } from "drizzle-orm";
import { tenantUsers as tenantUsersTable, users as usersTable } from "@beaconhs/db/schema";
import { withTenantDb } from "./db";
import { tenantIdFor, type Principal } from "./principal";

const tenantUsers = tenantUsersTable as any;
const users = usersTable as any;

export type EquipmentHolderInfo = { name: string | null; email: string | null };
export type EquipmentPeopleView = { currentHolderName: string | null; currentHolderEmail: string | null };

function cleaned(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export async function equipmentHolderMapInTx(
  tx: any,
  tenantId: string,
  rows: readonly Record<string, unknown>[],
): Promise<Map<string, EquipmentHolderInfo>> {
  const ids = new Set<string>();
  for (const row of rows) {
    const value = row.currentHolderTenantUserId;
    if (typeof value === "string" && value !== "") ids.add(value);
  }
  const map = new Map<string, EquipmentHolderInfo>();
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
    // Additive/display-only — jangan menggagalkan endpoint peralatan karena lookup.
  }
  return map;
}

export function withEquipmentPeople<T extends Record<string, unknown>>(
  row: T,
  map: Map<string, EquipmentHolderInfo>,
): T & EquipmentPeopleView {
  const holder =
    typeof row.currentHolderTenantUserId === "string"
      ? map.get(row.currentHolderTenantUserId)
      : undefined;
  return {
    ...row,
    currentHolderName: holder?.name ?? null,
    currentHolderEmail: holder?.email ?? null,
  };
}

/** Jalur G1 (detail pemegang): memakai `tx` yang SUDAH ber-GUC tenant. */
export async function attachEquipmentHolderInTx<T extends Record<string, unknown>>(
  tx: any,
  tenantId: string,
  row: T,
): Promise<T & EquipmentPeopleView> {
  return withEquipmentPeople(row, await equipmentHolderMapInTx(tx, tenantId, [row]));
}

/** Jalur A1 (list & detail): tenant dari prinsipal, bukan dari klien. */
export async function attachEquipmentPeople<T extends Record<string, unknown>>(
  principal: Principal,
  rows: T[],
): Promise<(T & EquipmentPeopleView)[]>;
export async function attachEquipmentPeople<T extends Record<string, unknown>>(
  principal: Principal,
  row: T,
): Promise<T & EquipmentPeopleView>;
export async function attachEquipmentPeople<T extends Record<string, unknown>>(
  principal: Principal,
  input: T | T[],
): Promise<(T & EquipmentPeopleView) | (T & EquipmentPeopleView)[]> {
  const list = Array.isArray(input) ? input : [input];
  const tenantId = await tenantIdFor(principal);
  let map = new Map<string, EquipmentHolderInfo>();
  if (tenantId && list.length > 0) {
    map = await withTenantDb(tenantId, (tx) => equipmentHolderMapInTx(tx, tenantId, list));
  }
  const enriched = list.map((row) => withEquipmentPeople(row, map));
  return Array.isArray(input) ? enriched : enriched[0]!;
}
