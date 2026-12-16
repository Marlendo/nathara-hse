/**
 * Drizzle langsung ke cluster sentral `staging-postgres-18` via driver `pg`
 * (SA-HSE-0011 §12: pg 8.23.1). Schema DI-REUSE dari `@beaconhs/db/schema`
 * (users.supabase_sub unique + index, TANPA password — migrasi 0106/0107).
 * NOL Supabase.from / RLS. NOL container db per-app.
 *
 * Kredensial HANYA via env file VPS 600; TIDAK ada default di production.
 */
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "@beaconhs/db/schema";
import { withTenantDbCore } from "./tenant-db";

function requireUrl(name: "DATABASE_URL" | "SUPERADMIN_DATABASE_URL"): string {
  const value = process.env[name]?.trim();
  if (value) return value;
  if (process.env.NODE_ENV !== "production") {
    // DEV lokal SAJA; produksi fail-closed.
    return "postgresql://beaconhs:beaconhs@localhost:5432/beaconhs";
  }
  throw new Error(`[hse-api] ${name} wajib via file VPS`);
}

let dbPool: Pool | null = null;
let adminPool: Pool | null = null;

export function getDb() {
  if (!dbPool) {
    dbPool = new Pool({ connectionString: requireUrl("DATABASE_URL"), max: 10 });
  }
  return drizzle(dbPool, { schema });
}

/**
 * Akses data tenant-scoped: SET LOCAL GUC `app.tenant_id` di awal transaksi,
 * lalu jalankan query di tx yang SAMA. `set_config(..., true)` = local scope →
 * otomatis kembali ke nilai sebelumnya saat commit/rollback, sehingga tidak
 * bocor antar request pada koneksi pool yang dipakai ulang.
 *
 * tenantId WAJIB berasal dari sesi/prinsipal (bukan body/query klien).
 * Parameter `database` hanya untuk injeksi fake DB di test.
 */
export async function withTenantDb<T>(
  tenantId: string,
  fn: (tx: any) => Promise<T>,
  database: any = getDb(),
): Promise<T> {
  return withTenantDbCore(tenantId, fn, database);
}

/** Tulis provisioning memakai role superadmin bila tersedia (PGRST/RLS sentral). */
export function getAdminDb() {
  if (!process.env.SUPERADMIN_DATABASE_URL?.trim()) return getDb();
  if (!adminPool) {
    adminPool = new Pool({ connectionString: requireUrl("SUPERADMIN_DATABASE_URL"), max: 5 });
  }
  return drizzle(adminPool, { schema });
}

/** Probe READ-ONLY (`select 1`) — TANPA tulis/migrasi/destructive query. */
export async function checkCentralDb(): Promise<{ ok: boolean; reason?: string }> {
  try {
    await getDb().execute(sql`select 1`);
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.name : "unknown" };
  }
}
