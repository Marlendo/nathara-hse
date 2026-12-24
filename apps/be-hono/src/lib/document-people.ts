/**
 * SA-HSE-0036 C — enrichment aditif nama/email pemilik Dokumen.
 *
 * FIELD ADITIF READ-ONLY untuk response list/detail A1 (`/v1/documents`)
 * dan detail G1 (`/v1/general/documents/:id`): `ownerName/ownerEmail`.
 * Sumber: `ownerTenantUserId` → `tenant_users` (tenant sesi) join `users`
 * (displayName/name/email). Satu query batch per halaman (bukan N+1),
 * fail-soft, NOL `supabase_sub`/secret, NOL dep/skema/guard baru.
 */
import { and, eq, inArray } from "drizzle-orm";
import { tenantUsers as tenantUsersSchema, users as usersSchema } from "@beaconhs/db/schema";
import { withTenantDb } from "./db";
import { tenantIdFor, type Principal } from "./principal";

const tenantUsers = tenantUsersSchema as any;
const users = usersSchema as any;

export type DocumentPeopleView = { ownerName: string | null; ownerEmail: string | null };
type PersonView = { name: string | null; email: string | null };

function cleaned(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export async function documentPeopleMapInTx(
  tx: any,
  tenantId: string,
  rows: readonly Record<string, unknown>[],
): Promise<Map<string, PersonView>> {
  const ids = new Set<string>();
  for (const row of rows) {
    const value = row.ownerTenantUserId;
    if (typeof value === "string" && value !== "") ids.add(value);
  }
  const map = new Map<string, PersonView>();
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
    // Additive/display-only — jangan menggagalkan endpoint dokumen karena lookup.
  }
  return map;
}

export function withDocumentPeople<T extends Record<string, unknown>>(
  row: T,
  map: Map<string, PersonView>,
): T & DocumentPeopleView {
  const owner =
    typeof row.ownerTenantUserId === "string" ? map.get(row.ownerTenantUserId) : undefined;
  return {
    ...row,
    ownerName: owner?.name ?? null,
    ownerEmail: owner?.email ?? null,
  };
}

/** Jalur G1 (detail pemilik): memakai `tx` yang SUDAH ber-GUC tenant. */
export async function attachDocumentPeopleInTx<T extends Record<string, unknown>>(
  tx: any,
  tenantId: string,
  row: T,
): Promise<T & DocumentPeopleView> {
  return withDocumentPeople(row, await documentPeopleMapInTx(tx, tenantId, [row]));
}

/** Jalur A1 (list & detail): tenant dari prinsipal, bukan dari klien. */
export async function attachDocumentPeople<T extends Record<string, unknown>>(
  principal: Principal,
  rows: T[],
): Promise<(T & DocumentPeopleView)[]>;
export async function attachDocumentPeople<T extends Record<string, unknown>>(
  principal: Principal,
  row: T,
): Promise<T & DocumentPeopleView>;
export async function attachDocumentPeople<T extends Record<string, unknown>>(
  principal: Principal,
  input: T | T[],
): Promise<(T & DocumentPeopleView) | (T & DocumentPeopleView)[]> {
  const list = Array.isArray(input) ? input : [input];
  const tenantId = await tenantIdFor(principal);
  let map = new Map<string, PersonView>();
  if (tenantId && list.length > 0) {
    map = await withTenantDb(tenantId, (tx) => documentPeopleMapInTx(tx, tenantId, list));
  }
  const enriched = list.map((row) => withDocumentPeople(row, map));
  return Array.isArray(input) ? enriched : enriched[0]!;
}
