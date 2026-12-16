/**
 * SA-HSE §54a P1 — inti helper RLS (tanpa `getDb`) supaya bisa diuji murni
 * dengan DB injeksi dan tidak terkena `mock.module("./db")` dari test lain.
 *
 * `set_config(..., true)` = SET LOCAL: berlaku hanya di transaksi ini, otomatis
 * kembali ke nilai semula saat commit/rollback → tidak bocor antar request
 * pada koneksi pool yang dipakai ulang.
 */
import { sql } from "drizzle-orm";

export async function withTenantDbCore<T>(
  tenantId: string,
  fn: (tx: any) => Promise<T>,
  database: any,
): Promise<T> {
  if (!tenantId) throw new Error("[hse-api] tenant context wajib untuk query RLS");
  return database.transaction(async (tx: any) => {
    await tx.execute(sql`select set_config('app.tenant_id', ${tenantId}, true)`);
    return fn(tx);
  });
}
