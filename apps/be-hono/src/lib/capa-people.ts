/**
 * SA-HSE-0035 P2b — nama/email penanggung jawab & pemeriksa CAPA.
 *
 * FIELD ADITIF READ-ONLY untuk response list/detail CAPA jalur A1
 * (`/v1/corrective-actions`) dan verifier pada detail/PATCH jalur G1
 * (`/v1/general/capa/:id`). Sumber: `ownerTenantUserId` /
 * `verifiedByTenantUserId` → `tenant_users` (tenant sesi) → `user`
 * (displayName/name/email). Hanya nama/email yang diproyeksikan;
 * `supabase_sub`, token, cookie, dan secret TIDAK pernah ikut.
 *
 * Satu query batch per halaman untuk semua id unik (bukan N+1), di dalam
 * transaksi yang SUDAH ber-GUC tenant + predikat tenant eksplisit. Fail-soft:
 * lookup gagal → `*Name=null` → FE menampilkan fallback. NOL perubahan
 * skema/endpoint/guard/RLS, NOL dependency baru.
 */
import { and, eq, inArray } from "drizzle-orm";
import { tenantUsers as tenantUsersTable, users as usersTable } from "@beaconhs/db/schema";
import { withTenantDb } from "./db";
import { tenantIdFor, type Principal } from "./principal";

const tenantUsers = tenantUsersTable as any;
const users = usersTable as any;

export type CapaPersonView = { name: string | null; email: string | null };

export type CapaPeopleView = {
  ownerName: string | null;
  ownerEmail: string | null;
  verifiedByName: string | null;
  verifiedByEmail: string | null;
};

function cleaned(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

/** Satu query batch untuk semua id owner/verifier unik pada satu halaman. */
export async function capaPeopleMapInTx(
  tx: any,
  tenantId: string,
  rows: readonly Record<string, unknown>[],
): Promise<Map<string, CapaPersonView>> {
  const ids = new Set<string>();
  for (const row of rows) {
    for (const key of ["ownerTenantUserId", "verifiedByTenantUserId"]) {
      const value = row[key];
      if (typeof value === "string" && value !== "") ids.add(value);
    }
  }
  const map = new Map<string, CapaPersonView>();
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
    // Additive/display-only — jangan menggagalkan endpoint CAPA karena lookup.
  }
  return map;
}

export function withCapaPeople<T extends Record<string, unknown>>(
  row: T,
  map: Map<string, CapaPersonView>,
): T & CapaPeopleView {
  const owner =
    typeof row.ownerTenantUserId === "string" ? map.get(row.ownerTenantUserId) : undefined;
  const verifier =
    typeof row.verifiedByTenantUserId === "string"
      ? map.get(row.verifiedByTenantUserId)
      : undefined;
  return {
    ...row,
    ownerName: owner?.name ?? null,
    ownerEmail: owner?.email ?? null,
    verifiedByName: verifier?.name ?? null,
    verifiedByEmail: verifier?.email ?? null,
  };
}

/** Jalur A1 (list & detail): tenant dari prinsipal, bukan dari klien. */
export async function attachCapaPeople<T extends Record<string, unknown>>(
  principal: Principal,
  rows: T[],
): Promise<(T & CapaPeopleView)[]>;
export async function attachCapaPeople<T extends Record<string, unknown>>(
  principal: Principal,
  row: T,
): Promise<T & CapaPeopleView>;
export async function attachCapaPeople<T extends Record<string, unknown>>(
  principal: Principal,
  input: T | T[],
): Promise<(T & CapaPeopleView) | (T & CapaPeopleView)[]> {
  const list = Array.isArray(input) ? input : [input];
  const tenantId = await tenantIdFor(principal);
  let map = new Map<string, CapaPersonView>();
  if (tenantId && list.length > 0) {
    map = await withTenantDb(tenantId, (tx) => capaPeopleMapInTx(tx, tenantId, list));
  }
  const enriched = list.map((row) => withCapaPeople(row, map));
  return Array.isArray(input) ? enriched : enriched[0]!;
}

/** Jalur G1 (detail/PATCH pemilik): hanya verifier, owner = diri sendiri. */
export async function attachCapaVerifierInTx<T extends Record<string, unknown>>(
  tx: any,
  tenantId: string,
  row: T,
): Promise<T & Pick<CapaPeopleView, "verifiedByName" | "verifiedByEmail">> {
  const map = await capaPeopleMapInTx(tx, tenantId, [row]);
  const verifier =
    typeof row.verifiedByTenantUserId === "string"
      ? map.get(row.verifiedByTenantUserId)
      : undefined;
  return {
    ...row,
    verifiedByName: verifier?.name ?? null,
    verifiedByEmail: verifier?.email ?? null,
  };
}
