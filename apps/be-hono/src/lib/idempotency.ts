/**
 * B2-1 — idempotency untuk write `/v1/:entity` (kontrak header TETAP):
 * `Idempotency-Key` wajib untuk API-key, `Idempotency-Replayed` di response.
 * Sesi SSO internal TIDAK dipaksa memakai header (UI lama tidak memakainya).
 * Boundary `any` di schema drizzle (db 0.45.2 vs BE 0.45.4): NOL ubah dep/lock.
 */
import { createHash } from "node:crypto";
import { and, eq, lt } from "drizzle-orm";
import { apiIdempotencyKeys } from "@beaconhs/db/schema";
import { getDb } from "./db";
import type { Principal } from "./principal";
import type { ErrorStatus } from "./errors";

const KEY_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const RETENTION_MS = 24 * 60 * 60 * 1000;
const table: any = apiIdempotencyKeys;

export class ApiWriteError extends Error {
  constructor(
    readonly status: ErrorStatus,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiWriteError";
  }
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, nested]) => [key, canonical(nested)]),
    );
  }
  return value;
}

function digest(method: string, path: string, body: unknown): string {
  return createHash("sha256")
    .update(`${method.toUpperCase()}\n${path}\n${JSON.stringify(canonical(body))}`)
    .digest("hex");
}

export type IdempotentRun = {
  body: Record<string, unknown>;
  status: number;
  replayed: boolean;
  header: string;
};

export async function runIdempotentMutation(
  principal: Principal,
  input: { method: string; path: string; key: string | null; body: unknown },
  execute: () => Promise<{ body: Record<string, unknown>; status: number }>,
): Promise<IdempotentRun> {
  if (principal.kind === "session") {
    const result = await execute();
    return { ...result, replayed: false, header: "false" };
  }
  const key = input.key?.trim() ?? "";
  if (!KEY_RE.test(key)) {
    throw new ApiWriteError(
      400,
      "invalid_request",
      "Idempotency-Key is required for writes and must be 1-128 URL-safe characters",
    );
  }
  const db: any = getDb();
  const requestHash = digest(input.method, input.path, input.body);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + RETENTION_MS);
  const reservation = await db.transaction(async (tx: any) => {
    await tx
      .delete(table)
      .where(
        and(
          eq(table.apiKeyId, principal.id),
          eq(table.idempotencyKey, key),
          eq(table.status, "completed"),
          lt(table.expiresAt, now),
        ),
      );
    const [inserted] = await tx
      .insert(table)
      .values({
        tenantId: principal.tenantId,
        apiKeyId: principal.id,
        idempotencyKey: key,
        requestHash,
        method: input.method.toUpperCase(),
        path: input.path,
        status: "processing",
        expiresAt,
      })
      .onConflictDoNothing()
      .returning({ id: table.id });
    if (inserted) return { id: inserted.id, owner: true as const };
    const [existing] = await tx
      .select()
      .from(table)
      .where(and(eq(table.apiKeyId, principal.id), eq(table.idempotencyKey, key)))
      .limit(1);
    if (!existing) throw new ApiWriteError(409, "conflict", "Idempotency reservation unresolved");
    if (existing.requestHash !== requestHash) {
      throw new ApiWriteError(
        409,
        "conflict",
        "Idempotency-Key was already used for a different request",
      );
    }
    if (existing.status !== "completed" || !existing.responseBody || !existing.responseStatus) {
      throw new ApiWriteError(409, "conflict", "A request with this key is still processing");
    }
    return {
      owner: false as const,
      body: existing.responseBody,
      status: existing.responseStatus,
    };
  });

  if (!reservation.owner) {
    return { body: reservation.body, status: reservation.status, replayed: true, header: "true" };
  }
  try {
    const result = await execute();
    await db
      .update(table)
      .set({ status: "completed", responseStatus: result.status, responseBody: result.body })
      .where(eq(table.id, reservation.id));
    return { ...result, replayed: false, header: "false" };
  } catch (error) {
    if (error instanceof ApiWriteError && error.status < 500) {
      await db.delete(table).where(eq(table.id, reservation.id)).catch(() => undefined);
    }
    throw error;
  }
}
