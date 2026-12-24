/**
 * SA-HSE-0036 D — enrichment aditif nama pemegang Peralatan.
 *
 * FIELD ADITIF READ-ONLY untuk response list/detail A1 (`/v1/equipment`)
 * dan detail G1 (`/v1/general/equipment/:id`): `currentHolderName`.
 * Sumber: `currentHolderPersonId` → `people` (tenant sesi), nama
 * `firstName lastName` + `formalName` bila ada. Satu query batch per halaman
 * (bukan N+1), fail-soft, NOL `supabase_sub`/secret, NOL dep/skema/guard baru.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { people as peopleSchema } from "@beaconhs/db/schema";
import { withTenantDb } from "./db";
import { tenantIdFor, type Principal } from "./principal";

const people = peopleSchema as any;

export type EquipmentPeopleView = { currentHolderName: string | null };

function cleaned(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export function holderNameOf(row: Record<string, unknown>): string | null {
  return cleaned(row.formalName) ?? cleaned([row.firstName, row.lastName].filter(Boolean).join(" ").trim());
}

export async function equipmentHolderMapInTx(
  tx: any,
  tenantId: string,
  rows: readonly Record<string, unknown>[],
): Promise<Map<string, string>> {
  const ids = new Set<string>();
  for (const row of rows) {
    const value = row.currentHolderPersonId;
    if (typeof value === "string" && value !== "") ids.add(value);
  }
  const map = new Map<string, string>();
  if (ids.size === 0) return map;
  try {
    const found = await tx
      .select()
      .from(people)
      .where(
        and(
          eq(people.tenantId, tenantId),
          inArray(people.id, [...ids]),
          isNull(people.deletedAt),
        ),
      );
    for (const item of found) {
      const name = holderNameOf(item);
      if (name) map.set(String(item.id), name);
    }
  } catch {
    // Additive/display-only — jangan menggagalkan endpoint peralatan karena lookup.
  }
  return map;
}

export function withEquipmentPeople<T extends Record<string, unknown>>(
  row: T,
  map: Map<string, string>,
): T & EquipmentPeopleView {
  return {
    ...row,
    currentHolderName:
      typeof row.currentHolderPersonId === "string"
        ? (map.get(row.currentHolderPersonId) ?? null)
        : null,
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
  let map = new Map<string, string>();
  if (tenantId && list.length > 0) {
    map = await withTenantDb(tenantId, (tx) => equipmentHolderMapInTx(tx, tenantId, list));
  }
  const enriched = list.map((row) => withEquipmentPeople(row, map));
  return Array.isArray(input) ? enriched : enriched[0]!;
}
