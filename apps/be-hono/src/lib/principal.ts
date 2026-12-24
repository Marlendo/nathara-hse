/**
 * B2-1 — prinsipal request untuk endpoint `/v1/*` bisnis.
 *
 * Guard kanonis (SA 0012 §2): sesi SSO `role == 'admin' AND scope == 'HSE'`
 * (exact). Jalur API-key lama (`Authorization: Bearer bhs_live_…`) TETAP
 * diterima dengan kontrak header/permission yang sama, agar klien eksisting
 * tidak putus. Keduanya default-deny: tanpa keduanya → 401 jujur (BUKAN 404).
 *
 * NOL secret/token/key mentah pernah dicetak ke log — hanya nama error.
 */
import { createHash } from "node:crypto";
import { and, eq, isNull, lt, or } from "drizzle-orm";
import { createMiddleware } from "hono/factory";
import { apiKeys, PERMISSION_CATALOGUE, tenantUsers, tenants } from "@beaconhs/db/schema";
import { generalIdentityProblem } from "../middlewares/auth";
import { auditReject } from "./audit";
import { appBase, getSsoConfig, HSE_REQUIRED_ROLE, HSE_REQUIRED_SCOPE } from "./config";
import { getAdminDb } from "./db";
import { errorResponse } from "./errors";
import { readSsoSession, type SsoSession } from "./session";

export type SessionPrincipal = {
  kind: "session";
  session: SsoSession;
  permissions: readonly string[];
  tenantId: null;
  rateLimitHeaders: Record<string, string>;
};

export type ApiKeyPrincipal = {
  kind: "apiKey";
  id: string;
  tenantId: string;
  permissions: string[];
  builderTemplateIds: string[];
  rateLimitHeaders: Record<string, string>;
};

/**
 * SA-HSE-0016 R1 — prinsipal G1. DILARANG memakai `SessionPrincipal` karena
 * `requirePrincipal` memberi `["*"]` + `tenantId:null`. permissions MINIMAL
 * tertutup; filter `milik-sendiri` dipaksa server-side di handler.
 */
export type GeneralPrincipal = {
  kind: "generalSession";
  /** = session.userId — hanya label/audit, BUKAN API-key (G1 read-only). */
  id: string;
  session: SsoSession;
  permissions: readonly string[];
  tenantId: string | null;
  rateLimitHeaders: Record<string, string>;
};

export const GENERAL_PERMISSIONS = [
  "dashboard.read.mine",
  "notification.read.own",
  "search.read.mine",
  "entity.read.mine",
  // SA-HSE-0027 §6.5 — mutasi G1 milik-sendiri (daftar tutup, sesi umum saja;
  // guard A1 admin/HSE TIDAK berubah dan tetap menolak jalur ini di handler).
  "incident.report.own",
  "incident.update.own",
  "hira.read.own",
  "hira.sign.own",
  // SA-HSE-0033 P2 — pengajuan HIRA non-admin (create/edit/submit draft milik sendiri).
  "hira.submit.own",
  "capa.update.own",
  // SA-HSE-0036 B2 — transisi owner inspeksi (draft→in_progress→submitted).
  "inspection.update.own",
] as const;

export type Principal = SessionPrincipal | ApiKeyPrincipal | GeneralPrincipal;

export type PrincipalEnv = {
  Variables: { principal: Principal; session: SsoSession | null };
};

const VALID_PERMISSIONS = new Set<string>(PERMISSION_CATALOGUE as unknown as string[]);
// Boundary any: schema @beaconhs/db (drizzle 0.45.2) vs BE (0.45.4).
const keysTable: any = apiKeys;
const tenantsTable: any = tenants;
const tenantUsersTable: any = tenantUsers;

export function sanitizeApiPermissions(permissions: string[]): string[] {
  return [...new Set(permissions.map((p) => p.trim()).filter((p) => VALID_PERMISSIONS.has(p)))];
}

/** Wildcard `module.*` mengikuti kontrak lama (`keyHasPermission`). */
export function hasPermission(principal: Principal, required: string | null): boolean {
  if (!required) return false;
  const list = principal.permissions as readonly string[];
  if (list.includes("*") || list.includes(required)) return true;
  return list.some((p) => p.endsWith(".*") && required.startsWith(p.slice(0, -1)));
}

export function hasBuilderGrant(principal: Principal, templateId: string): boolean {
  return principal.kind === "apiKey" && principal.builderTemplateIds.includes(templateId);
}

/* ---------------- in-memory rate limit (tanpa dep baru, non-persisten) ---------------- */
type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();

export function consumeRateLimit(key: string, limit: number, windowSeconds: number) {
  const now = Date.now();
  let bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + windowSeconds * 1000 };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  if (buckets.size > 2000) {
    for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k);
  }
  const remaining = Math.max(0, limit - bucket.count);
  const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
  return {
    allowed: bucket.count <= limit,
    remaining,
    resetAt: new Date(bucket.resetAt),
    retryAfter,
    headers: {
      "RateLimit-Limit": String(limit),
      "RateLimit-Remaining": String(remaining),
      "RateLimit-Reset": String(Math.ceil(bucket.resetAt / 1000)),
    },
  };
}

function parseApiBearer(header: string | null): string | null {
  const match = /^Bearer\s+(bhs_live_[A-Za-z0-9._-]{8,256})$/i.exec(header?.trim() ?? "");
  return match?.[1] ?? null;
}

async function resolveApiKey(token: string): Promise<ApiKeyPrincipal | null> {
  const keyHash = createHash("sha256").update(token).digest("hex");
  const db: any = getAdminDb();
  const [row] = await db
    .select({ key: keysTable, tenantStatus: tenantsTable.status })
    .from(keysTable)
    .innerJoin(tenantsTable, eq(tenantsTable.id, keysTable.tenantId))
    .where(eq(keysTable.keyHash, keyHash))
    .limit(1);
  if (!row) return null;
  if (row.key.revokedAt) return null;
  if (row.key.expiresAt && row.key.expiresAt.getTime() <= Date.now()) return null;
  if (row.tenantStatus !== "active") return null;

  const rate = consumeRateLimit(`public-api:key:${row.key.id}`, 600, 60);
  const headers = { ...rate.headers };
  if (!rate.allowed) {
    auditReject("api-key-rate-limit", { status: 429 });
    return null;
  }
  // Telemetri last_used_at — TIDAK memengaruhi keputusan otorisasi.
  const cutoff = new Date(Date.now() - 5 * 60_000);
  void db
    .update(keysTable)
    .set({ lastUsedAt: new Date() })
    .where(
      and(
        eq(keysTable.id, row.key.id),
        or(isNull(keysTable.lastUsedAt), lt(keysTable.lastUsedAt, cutoff)),
      ),
    )
    .catch(() => undefined);

  return {
    kind: "apiKey",
    id: row.key.id,
    tenantId: row.key.tenantId,
    permissions: sanitizeApiPermissions(row.key.permissions ?? []),
    builderTemplateIds: row.key.builderTemplateIds ?? [],
    rateLimitHeaders: headers,
  };
}

/** Guard SEMUA endpoint B2-1. Session admin/HSE ATAU API-key tenant. */
export const requirePrincipal = createMiddleware<PrincipalEnv>(async (c, next) => {
  const session = readSsoSession(c.req.header("cookie") ?? null);
  if (
    session &&
    session.role === HSE_REQUIRED_ROLE &&
    session.scope === HSE_REQUIRED_SCOPE
  ) {
    const rate = consumeRateLimit(`session:${session.supabaseSub}`, 600, 60);
    c.set("session", session);
    c.set("principal", {
      kind: "session",
      session,
      permissions: ["*"],
      tenantId: null,
      rateLimitHeaders: rate.headers,
    } satisfies SessionPrincipal);
    await next();
    return;
  }

  const token = parseApiBearer(c.req.header("authorization") ?? null);
  if (token) {
    try {
      const principal = await resolveApiKey(token);
      if (principal) {
        c.set("session", null);
        c.set("principal", principal);
        await next();
        return;
      }
    } catch {
      /* jangan bocorkan detail lookup ke log/response */
    }
  }

  auditReject("v1-unauthenticated", { status: 401 });
  return errorResponse(c, 401, "unauthorized", "Sesi atau API key tidak valid.");
});

/**
 * SA-HSE-0016 — prinsipal umum G1: sesi + `sub` + email, TANPA peran, TANPA
 * API-key. Rate-limit sama (600/60), permission daftar tutup minimal,
 * tenant diambil dari mapping lokal sesi (bukan `null` wildcard).
 */
export const requireGeneralPrincipal = createMiddleware<PrincipalEnv>(async (c, next) => {
  const session = readSsoSession(c.req.header("cookie") ?? null);
  if (!session) {
    auditReject("v1-unauthenticated", { status: 401 });
    return errorResponse(c, 401, "unauthorized", "Sesi SSO diperlukan.");
  }
  const problem = generalIdentityProblem(session);
  if (problem) {
    auditReject("identity", { reason: problem });
    return errorResponse(
      c,
      403,
      "forbidden",
      problem === "email-missing"
        ? "Lengkapi email SSO Anda untuk melanjutkan."
        : "Identitas SSO tidak lengkap.",
      { reason: problem },
    );
  }
  const rate = consumeRateLimit(`general-session:${session.supabaseSub}`, 600, 60);
  // SA-HSE-0029 §6.8 — lookup identitas milik-sesi memakai `getAdminDb()`
  // (BYPASSRLS) dengan predikat `user_id = session.userId` (TANPA input klien):
  // `getDb()` = role `hse_app` FORCE RLS tanpa `app.tenant_id` selalu 0 baris di
  // `tenant_users`, sehingga keanggotaan tidak pernah terlihat. Isolasi tenant
  // TIDAK dilonggarkan: predikat eksplisit milik-sesi adalah satu-satunya jalur.
  const [row] = await (getAdminDb() as any)
    .select({ tenantId: tenantUsersTable.tenantId })
    .from(tenantUsersTable)
    .where(eq(tenantUsersTable.userId, session.userId))
    .limit(1);
  const principal: GeneralPrincipal = {
    kind: "generalSession",
    id: session.userId,
    session,
    permissions: GENERAL_PERMISSIONS,
    tenantId: row?.tenantId ?? null,
    rateLimitHeaders: rate.headers,
  };
  c.set("session", session);
  c.set("principal", principal);
  await next();
});

/**
 * CSRF untuk mutasi: Origin/Referer wajib same-origin bila dikirim browser.
 * curl lokal tanpa keduanya tetap diizinkan (smoketest DEV).
 */
export const csrfGuard = createMiddleware(async (c, next) => {
  if (!["POST", "PATCH", "DELETE", "PUT"].includes(c.req.method)) {
    await next();
    return;
  }
  const expected = new URL(appBase()).origin;
  const origin = c.req.header("origin");
  const referer = c.req.header("referer");
  const supplied = origin ?? referer;
  if (supplied) {
    try {
      if (new URL(supplied).origin !== expected) {
        auditReject("csrf-origin", { status: 403 });
        return errorResponse(c, 403, "forbidden", "Origin tidak diizinkan.");
      }
    } catch {
      auditReject("csrf-origin", { status: 403 });
      return errorResponse(c, 403, "forbidden", "Origin tidak valid.");
    }
  }
  await next();
});

/** Nyaman untuk audit: TANPA email/token/key — hanya kind + id hash ringkas. */
/** Tenant aktif untuk sesi SSO (dari mapping lokal), atau tenant API-key. */
export async function tenantIdFor(principal: Principal): Promise<string | null> {
  if (principal.kind === "apiKey") return principal.tenantId;
  if (principal.kind === "generalSession") return principal.tenantId;
  const [row] = await (getAdminDb() as any)
    .select({ tenantId: tenantUsersTable.tenantId })
    .from(tenantUsersTable)
    .where(eq(tenantUsersTable.userId, principal.session.userId))
    .limit(1);
  return row?.tenantId ?? null;
}

/** Identitas tenant G1 untuk filter milik-sendiri (fail-closed bila tak ada). */
export async function generalTenantUserFor(
  principal: GeneralPrincipal,
): Promise<{ tenantId: string; tenantUserId: string } | null> {
  if (!principal.tenantId) return null;
  // SA-HSE-0029 §6.8 — sama seperti `requireGeneralPrincipal` di atas: jalur
  // identitas milik-sesi via `getAdminDb()` + predikat eksplisit
  // (tenant dari sesi + user dari sesi), bukan `getDb()` FORCE RLS tanpa GUC.
  const [row] = await (getAdminDb() as any)
    .select({ id: tenantUsersTable.id })
    .from(tenantUsersTable)
    .where(
      and(
        eq(tenantUsersTable.tenantId, principal.tenantId),
        eq(tenantUsersTable.userId, principal.session.userId),
      ),
    )
    .limit(1);
  return row?.id ? { tenantId: principal.tenantId, tenantUserId: String(row.id) } : null;
}

export function principalLabel(principal: Principal): string {
  if (principal.kind === "session") return "session";
  return createHash("sha256").update(principal.id).digest("hex").slice(0, 12);
}

export function ssoConfigured(): boolean {
  const config = getSsoConfig();
  return Boolean(config.authorizationUrl && config.tokenUrl && config.anonKey);
}
