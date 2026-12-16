/**
 * SA-HSE §54a P1 — regresi GUC RLS untuk koneksi `hse_app`.
 * `withTenantDb` WAJIB men-set `app.tenant_id` (transaction-local) di dalam
 * transaksi yang sama dengan query, sebelum callback dijalankan.
 * Jalankan: `bun test apps/be-hono/src/lib/tenant-db.test.ts`
 */
import { describe, expect, test } from "bun:test";
import { PgDialect } from "drizzle-orm/pg-core";
// Import inti (bukan `./db`) — `./db` di-mock global oleh test integrasi lain.
import { withTenantDbCore } from "./tenant-db";

const TENANT = "22222222-2222-4222-8222-222222222222";

describe("withTenantDb — RLS app.tenant_id", () => {
  test("set_config transaction-local sebelum callback; parameter tenant dari sesi", async () => {
    const calls: string[] = [];
    let rendered: { sql: string; params: unknown[] } | null = null;
    const tx = {
      execute: async (query: unknown) => {
        rendered = new PgDialect().sqlToQuery(query as never);
        calls.push("set_config");
        return [];
      },
    };
    const database = {
      transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
        calls.push("begin");
        const out = await fn(tx);
        calls.push("commit");
        return out;
      },
    };

    const value = await withTenantDbCore(
      TENANT,
      async (receivedTx) => {
        calls.push(receivedTx === tx ? "callback" : "callback-tx-salah");
        return "selesai";
      },
      database,
    );

    expect(value).toBe("selesai");
    // Urutan: transaksi → set GUC → query caller → commit (GUC local ikut reset).
    expect(calls).toEqual(["begin", "set_config", "callback", "commit"]);
    expect(rendered!.sql).toContain("set_config('app.tenant_id'");
    expect(rendered!.sql).toContain("true"); // SET LOCAL → tidak bocor ke request lain
    expect(rendered!.params).toEqual([TENANT]);
  });

  test("tenant kosong → fail-closed, transaksi tidak dibuka", async () => {
    let opened = false;
    const database = {
      transaction: async () => {
        opened = true;
        return null;
      },
    };
    let rejected = false;
    try {
      await withTenantDbCore("", async () => "ok", database);
    } catch {
      rejected = true;
    }
    expect(rejected).toBe(true);
    expect(opened).toBe(false);
  });
});
