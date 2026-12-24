/**
 * SA-HSE-0035 P2a/P2b — uji HTTP mock (tanpa DB sungguhan) untuk:
 *  - picker `capa-owners` (tenant-scoped, aktif, nilai `tenant_users.id`, gate)
 *  - validasi `ownerTenantUserId` pada POST/PATCH CAPA → 400 issues (bukan 500)
 *  - enrichment nama owner/verifier (fail-soft, 1 batch query)
 * Guard A1/G1, fail() global, matrix transisi SA-0026 TIDAK diubah.
 */
import { beforeEach, describe, expect, mock, test } from "bun:test";
import { apiIdempotencyKeys, auditLog, correctiveActions, tenantUsers, users } from "@beaconhs/db/schema";
import { createSsoSessionCookie } from "./session";

process.env.APP_URL = "http://localhost:4000";
process.env.HSE_APP_SECRET = `test-${"x".repeat(48)}`;
process.env.SSO_AUTHORIZATION_URL = "https://sso.example.test/authorize";
process.env.SSO_TOKEN_URL = "https://sso.example.test/token";
process.env.SUPABASE_ANON_KEY = "test-anon-key-bukan-asli";

const TENANT_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_TENANT_ID = "55555555-5555-4555-8555-555555555555";
const ADMIN_USER_ID = "user-admin-uji";
const OWNER_ID = "33333333-3333-4333-8333-333333333333";
const SUSPENDED_ID = "44444444-4444-4444-8444-444444444444";
const REMOVED_ID = "66666666-6666-4666-8666-666666666666";
const OTHER_ID = "77777777-7777-4777-8777-777777777777";
const CAPA_ID = "11111111-1111-4111-8111-111111111111";

type Row = Record<string, any>;
const members: Row[] = [
  { id: OWNER_ID, tenantId: TENANT_ID, userId: "u-owner", displayName: "Budi Santoso", status: "active", removedAt: null },
  { id: SUSPENDED_ID, tenantId: TENANT_ID, userId: "u-suspended", displayName: "Siti Nonaktif", status: "suspended", removedAt: null },
  { id: REMOVED_ID, tenantId: TENANT_ID, userId: "u-removed", displayName: "Rudi Keluar", status: "active", removedAt: new Date("2026-01-01T00:00:00Z") },
  { id: OTHER_ID, tenantId: OTHER_TENANT_ID, userId: "u-other", displayName: "Andi Lintas", status: "active", removedAt: null },
];
const userRows: Row[] = [
  { id: "u-owner", name: "Budi", email: "budi@example.test" },
  { id: "u-suspended", name: "Siti", email: "siti@example.test" },
  { id: "u-removed", name: "Rudi", email: "rudi@example.test" },
  { id: "u-other", name: "Andi", email: "andi@example.test" },
  { id: "u-admin", name: "Admin", email: "admin@example.test" },
];

const state: { capa: Row[]; audits: Row[]; idem: Row[] } = { capa: [], audits: [], idem: [] };

/** Ekstrak semua nilai literal dari kondisi drizzle (chunk `.value`). */
function paramsOf(cond: unknown): unknown[] {
  const out: unknown[] = [];
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if ("value" in node && !("queryChunks" in node)) {
      if (Array.isArray(node.value)) out.push(...node.value);
      else out.push(node.value);
      return;
    }
    if (Array.isArray(node.queryChunks)) node.queryChunks.forEach(walk);
  };
  walk(cond);
  return out;
}

function matchedMembers(where: unknown, joined: boolean): Row[] {
  const params = paramsOf(where);
  // tenantIdFor(principal) / resolveActorTenantUserId: filter by session userId.
  if (params.includes(ADMIN_USER_ID)) {
    return [{ id: OWNER_ID, tenantId: TENANT_ID, userId: ADMIN_USER_ID }];
  }
  const terms = params.filter((p): p is string => typeof p === "string" && p.startsWith("%") && p.endsWith("%"));
  const candidateIds = params.filter(
    (p): p is string =>
      typeof p === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p) &&
      p !== TENANT_ID &&
      p !== OTHER_TENANT_ID,
  );
  return members
    .filter((m) => params.includes(m.tenantId))
    .filter((m) => candidateIds.length === 0 || candidateIds.includes(m.id))
    .filter((m) => !params.includes("active") && !params.includes("suspended") || params.includes(m.status))
    .filter((m) => candidateIds.length > 1 || !m.removedAt)
    .filter((m) => terms.every((term) => {
      const needle = term.slice(1, -1).toLowerCase();
      const user = userRows.find((u) => u.id === m.userId);
      return [m.displayName, user?.name, user?.email]
        .filter((v): v is string => typeof v === "string")
        .some((v) => v.toLowerCase().includes(needle));
    }))
    .map((m) => {
      const user = userRows.find((u) => u.id === m.userId);
      return joined
        ? { id: m.id, displayName: m.displayName, name: user?.name ?? null, email: user?.email ?? null }
        : { ...m };
    });
}

function makeQuery() {
  let table: unknown;
  let joined = false;
  let where: unknown;
  const run = (): Row[] => {
    if (table === tenantUsers) return matchedMembers(where, joined);
    if (table === correctiveActions) {
      return state.capa.filter((r) => !r.deletedAt && paramsOf(where).every(
        (p) => typeof p !== "string" || p === r.id || p === TENANT_ID || p === r.ownerTenantUserId,
      ));
    }
    return [];
  };
  const q: any = {
    from: (t: unknown) => { table = t; return q; },
    innerJoin: () => { joined = true; return q; },
    where: (w: unknown) => { where = w; return q; },
    orderBy: () => q,
    limit: async (n?: number) => run().slice(0, n ?? 50),
    offset: () => q,
    for: () => q,
    then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
    catch: (rej: any) => Promise.resolve(run()).catch(rej),
  };
  return q;
}

function makeInsert(table: unknown) {
  const ins: any = {
    values: (v: Row | Row[]) => {
      const list = Array.isArray(v) ? v : [v];
      const returned: Row[] = [];
      for (const row of list) {
        if (table === apiIdempotencyKeys) {
          returned.push({ id: `idem-${state.idem.length + 1}`, ...row });
        } else if (table === auditLog) {
          state.audits.push({ ...row, occurredAt: new Date() });
          returned.push({ ...row });
        } else if (table === correctiveActions) {
          const full: Row = {
            id: CAPA_ID, tenantId: TENANT_ID, status: "open", reference: "CA-TEST-1",
            ownerTenantUserId: null, verifiedByTenantUserId: null, deletedAt: null,
            ...row,
          };
          state.capa.push(full);
          returned.push({ ...full });
        }
      }
      const p: any = Promise.resolve(returned);
      p.returning = async () => returned;
      p.onConflictDoNothing = () => p;
      return p;
    },
  };
  return ins;
}

const fakeDb: any = {
  select: () => makeQuery(),
  insert: (t: unknown) => makeInsert(t),
  update: (table: unknown) => ({
    set: (values: Row) => ({
      where: () => {
        const run = () => {
          if (table !== correctiveActions) return [];
          const target = state.capa.find((r) => r.id === CAPA_ID);
          if (!target) return [];
          Object.assign(target, values);
          return [{ ...target }];
        };
        return {
          returning: async () => run(),
          then: (res: any, rej: any) => Promise.resolve(run()).then(res, rej),
          catch: (rej: any) => Promise.resolve(run()).catch(rej),
        };
      },
    }),
  }),
  transaction: async (fn: (tx: unknown) => unknown) => fn(fakeDb),
};

mock.module("./db", () => ({
  getDb: () => fakeDb,
  getAdminDb: () => fakeDb,
  withTenantDb: async (_tenantId: string, fn: (tx: unknown) => unknown) => fn(fakeDb),
  checkCentralDb: async () => ({ ok: true }),
}));

const { Hono } = await import("hono");
const { pickerRoutes } = await import("../routes/v1/picker");
const { entityRoutes } = await import("../routes/v1/entity");
const { insertEntityRow, patchCorrectiveActionRow, publicApiEntity } = await import("./entity-registry");
const { capaPeopleMapInTx, withCapaPeople, attachCapaVerifierInTx } = await import("./capa-people");
const app = new Hono();
app.route("/v1/picker-options", pickerRoutes);
app.route("/v1", entityRoutes);

function cookieFor(role: string, scope: string): string {
  return createSsoSessionCookie({
    userId: ADMIN_USER_ID,
    supabaseSub: "sub-uji-capa-continuity",
    email: "admin@example.test",
    name: "Admin Uji",
    role,
    scope,
  }).split(";")[0] as string;
}
const ADMIN_COOKIE = cookieFor("admin", "HSE");
const NON_HSE_COOKIE = cookieFor("admin", "KEUANGAN");
const ORIGIN = "http://localhost:4000";
const sessionPrincipal: any = {
  kind: "session",
  session: { userId: ADMIN_USER_ID, role: "admin", scope: "HSE", supabaseSub: "sub-uji-capa-continuity" },
  permissions: ["*"],
  tenantId: null,
  rateLimitHeaders: {},
};

async function req(path: string, cookie: string | null = ADMIN_COOKIE) {
  const headers: Record<string, string> = { origin: ORIGIN };
  if (cookie) headers.cookie = cookie;
  const res = await app.request(path, { headers });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}

beforeEach(() => {
  state.capa = [];
  state.audits = [];
  state.idem = [];
});

describe("SA-HSE-0035 P2a — picker capa-owners + validasi owner", () => {
  test("P8: picker mengembalikan tenant_users.id anggota aktif tenant sesi saja", async () => {
    const r = await req("/v1/picker-options?lookup=capa-owners");
    expect(r.status).toBe(200);
    expect(r.json.options).toEqual([
      { value: OWNER_ID, label: "Budi Santoso", hint: "budi@example.test" },
    ]);
    expect(JSON.stringify(r.json)).not.toContain("Siti Nonaktif");
    expect(JSON.stringify(r.json)).not.toContain("Andi Lintas");

    const q = await req("/v1/picker-options?lookup=capa-owners&query=budi");
    expect(q.json.options).toEqual([
      { value: OWNER_ID, label: "Budi Santoso", hint: "budi@example.test" },
    ]);
  });

  test("N7/N1: sesi non-HSE ditolak 401 oleh guard requirePrincipal", async () => {
    const r = await req("/v1/picker-options?lookup=capa-owners", NON_HSE_COOKIE);
    expect(r.status).toBe(401);
  });

  test("P1/N6: create CAPA owner aktif lolos; owner suspended/lintas tenant → 400 issues", async () => {
    const entity = publicApiEntity("corrective-actions")!;
    const ok = await insertEntityRow(entity, sessionPrincipal, {
      title: "CAPA uji", ownerTenantUserId: OWNER_ID, severity: "high",
      verificationRequired: true,
    });
    expect(ok.ownerTenantUserId).toBe(OWNER_ID);
    expect(/^CA-\d{4}-[0-9a-fA-F]{8}$/.test(String(ok.reference))).toBe(true);

    for (const bad of [SUSPENDED_ID, REMOVED_ID, OTHER_ID, "88888888-8888-4888-8888-888888888888"]) {
      let caught: any = null;
      try {
        await insertEntityRow(entity, sessionPrincipal, { title: "CAPA uji", ownerTenantUserId: bad });
      } catch (err) {
        caught = err;
      }
      expect(caught?.status).toBe(400);
      expect(caught?.details?.issues).toEqual(["ownerTenantUserId"]);
    }
  });

  test("N6: PATCH owner invalid → invalid_fields; null (kosongkan) diizinkan", async () => {
    const entity = publicApiEntity("corrective-actions")!;
    state.capa.push({
      id: CAPA_ID, tenantId: TENANT_ID, reference: "CA-TEST-1", status: "open",
      ownerTenantUserId: null, deletedAt: null,
    });
    const bad = await patchCorrectiveActionRow(entity, sessionPrincipal, CAPA_ID, {
      ownerTenantUserId: OTHER_ID,
    });
    expect(bad).toEqual({ kind: "invalid_fields", fields: ["ownerTenantUserId"] });

    const cleared = await patchCorrectiveActionRow(entity, sessionPrincipal, CAPA_ID, {
      ownerTenantUserId: null,
    });
    expect(cleared.kind).toBe("ok");
  });
});

describe("SA-HSE-0035 P2b — enrichment nama owner/verifier (fail-soft)", () => {
  test("tanpa owner/verifier → null; dengan id → nama/email dari batch map", async () => {
    const empty = withCapaPeople({ id: CAPA_ID, ownerTenantUserId: null, verifiedByTenantUserId: null }, new Map());
    expect(empty.ownerName).toBeNull();
    expect(empty.ownerEmail).toBeNull();
    expect(empty.verifiedByName).toBeNull();
    expect(empty.verifiedByEmail).toBeNull();

    const rows = [
      { id: CAPA_ID, ownerTenantUserId: OWNER_ID, verifiedByTenantUserId: OWNER_ID },
      { id: "99999999-9999-4999-8999-999999999999", ownerTenantUserId: null, verifiedByTenantUserId: null },
    ];
    const map = await capaPeopleMapInTx(fakeDb, TENANT_ID, rows);
    expect(map.size).toBe(1); // 1 batch, id unik
    expect(map.get(OWNER_ID)).toEqual({ name: "Budi Santoso", email: "budi@example.test" });
    const enriched = withCapaPeople(rows[0]!, map);
    expect(enriched.ownerName).toBe("Budi Santoso");
    expect(enriched.verifiedByName).toBe("Budi Santoso");

    const verifierOnly = await attachCapaVerifierInTx(fakeDb, TENANT_ID, rows[0]!);
    expect(verifierOnly.verifiedByName).toBe("Budi Santoso");
    expect("ownerName" in verifierOnly).toBe(false);
  });
});
