/**
 * SA-HSE-0036 B1/C/D — uji HTTP mock (tanpa DB sungguhan) untuk keselarasan
 * Admin ↔ Non-admin: picker penugasan, validasi owner/pemegang (400 issues),
 * enrichment nama aditif (fail-soft), dan urutan list deterministik.
 * Guard A1/G1, fail() global, dan kontrak lama TIDAK diubah.
 */
import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  apiIdempotencyKeys,
  auditLog,
  documents,
  equipmentItems,
  inspectionRecords,
  inspectionTypes,
  people,
  tenantUsers,
  users,
} from "@beaconhs/db/schema";
import { createSsoSessionCookie } from "./session";

process.env.APP_URL = "http://localhost:4000";
process.env.HSE_APP_SECRET = `test-${"x".repeat(48)}`;
process.env.SSO_AUTHORIZATION_URL = "https://sso.example.test/authorize";
process.env.SSO_TOKEN_URL = "https://sso.example.test/token";
process.env.SUPABASE_ANON_KEY = "test-anon-key-bukan-asli";

const TENANT_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_TENANT_ID = "55555555-5555-4555-8555-555555555555";
const ADMIN_USER_ID = "user-admin-uji";
const INSPECTOR_ID = "33333333-3333-4333-8333-333333333333";
const SUSPENDED_ID = "44444444-4444-4444-8444-444444444444";
const REMOVED_ID = "66666666-6666-4666-8666-666666666666";
const OTHER_ID = "77777777-7777-4777-8777-777777777777";
const INSPECTION_TYPE_ID = "88888888-8888-4888-8888-888888888888";
const INSPECTION_ID = "11111111-1111-4111-8111-111111111111";
const PERSON_ID = "99999999-9999-4999-8999-999999999999";
const PERSON_OTHER_ID = "abcdefab-abcd-4abc-8abc-abcdefabcdef";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Row = Record<string, any>;
const members: Row[] = [
  { id: INSPECTOR_ID, tenantId: TENANT_ID, userId: "u-inspector", displayName: "Budi Santoso", status: "active", removedAt: null },
  { id: SUSPENDED_ID, tenantId: TENANT_ID, userId: "u-suspended", displayName: "Siti Nonaktif", status: "suspended", removedAt: null },
  { id: REMOVED_ID, tenantId: TENANT_ID, userId: "u-removed", displayName: "Rudi Keluar", status: "active", removedAt: new Date("2026-01-01T00:00:00Z") },
  { id: OTHER_ID, tenantId: OTHER_TENANT_ID, userId: "u-other", displayName: "Andi Lintas", status: "active", removedAt: null },
  { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", tenantId: TENANT_ID, userId: ADMIN_USER_ID, displayName: "Admin HSE", status: "active", removedAt: null },
];
const userRows: Row[] = [
  { id: "u-inspector", name: "Budi", email: "budi@example.test" },
  { id: "u-suspended", name: "Siti", email: "siti@example.test" },
  { id: "u-removed", name: "Rudi", email: "rudi@example.test" },
  { id: "u-other", name: "Andi", email: "andi@example.test" },
  { id: ADMIN_USER_ID, name: "Admin", email: "admin@example.test" },
];
const typeRows: Row[] = [
  { id: INSPECTION_TYPE_ID, tenantId: TENANT_ID, name: "Inspeksi K3 Lapangan", deletedAt: null },
];
const peopleRows: Row[] = [
  { id: PERSON_ID, tenantId: TENANT_ID, firstName: "Budi", lastName: "Pegang", formalName: null, deletedAt: null },
  { id: PERSON_OTHER_ID, tenantId: OTHER_TENANT_ID, firstName: "Andi", lastName: "Lintas", formalName: null, deletedAt: null },
];

const state: {
  inspections: Row[];
  docs: Row[];
  equipment: Row[];
  audits: Row[];
  idem: Row[];
  orders: string[];
  writes: Row[];
} = { inspections: [], docs: [], equipment: [], audits: [], idem: [], orders: [], writes: [] };

/** Ekstrak nilai literal dari kondisi drizzle (abaikan fragment string SQL). */
function paramsOf(cond: unknown): unknown[] {
  const out: unknown[] = [];
  const walk = (node: any) => {
    if (typeof node === "string") {
      out.push(node);
      return;
    }
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if ("value" in node && !("queryChunks" in node)) {
      const vals = Array.isArray(node.value) ? node.value : [node.value];
      for (const v of vals) {
        if (
          typeof v === "string" &&
          (v === "" ||
            v.includes(" ") ||
            /^(and|or|ilike|is null|in|desc|=|\(|\)|,)$/i.test(v.trim()))
        ) continue;
        out.push(v);
      }
      return;
    }
    if (Array.isArray(node.queryChunks)) node.queryChunks.forEach(walk);
  };
  walk(cond);
  return out;
}

/** Nama kolom dari ekspresi `orderBy` drizzle (untuk bukti urutan deterministik). */
function orderNames(cols: unknown[]): string[] {
  const names: string[] = [];
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (typeof node.name === "string") names.push(node.name);
    if (Array.isArray(node.queryChunks)) node.queryChunks.forEach(walk);
  };
  cols.forEach(walk);
  return names;
}

function matchedMembers(where: unknown, joined: boolean): Row[] {
  const params = paramsOf(where);
  if (params.includes(ADMIN_USER_ID) && !params.includes("active")) {
    return [{ id: members[4]!.id, tenantId: TENANT_ID, userId: ADMIN_USER_ID }];
  }
  const terms = params.filter((p): p is string => typeof p === "string" && p.startsWith("%") && p.endsWith("%"));
  const candidateIds = params.filter(
    (p): p is string =>
      typeof p === "string" && UUID_RE.test(p) && p !== TENANT_ID && p !== OTHER_TENANT_ID,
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
  let offsetN = 0;
  let limitN: number | undefined;
  const run = (): Row[] => {
    const params = where ? paramsOf(where) : [];
    if (table === tenantUsers) return matchedMembers(where, joined);
    if (table === inspectionTypes) {
      return typeRows.filter((r) =>
        params.includes(r.tenantId) &&
        (params.filter((p) => UUID_RE.test(String(p)) && p !== r.tenantId).length === 0 ||
          params.includes(r.id)),
      );
    }
    if (table === people) {
      const candidateIds = params.filter(
        (p) => typeof p === "string" && UUID_RE.test(p) && p !== TENANT_ID && p !== OTHER_TENANT_ID,
      );
      return peopleRows
        .filter((r) => params.includes(r.tenantId))
        .filter((r) => candidateIds.length === 0 || candidateIds.includes(r.id));
    }
    const list = (() => {
      if (table === inspectionRecords) return state.inspections;
      if (table === documents) return state.docs;
      if (table === equipmentItems) return state.equipment;
      return [];
    })();
    const statuses = list.flatMap((r) => (r.status ? [r.status] : []));
    return list.filter((r) =>
      !r.deletedAt &&
      params.every((p) =>
        typeof p !== "string" ||
        p === r.id ||
        p === TENANT_ID ||
        p === r.status ||
        (statuses.includes(String(p)) && p === r.status) ||
        p === r.reference ||
        p === r.inspectorTenantUserId ||
        p === r.ownerTenantUserId ||
        p === r.currentHolderPersonId ||
        p === r.currentHolderTenantUserId,
      ),
    );
  };
  const q: any = {
    from: (t: unknown) => { table = t; return q; },
    innerJoin: () => { joined = true; return q; },
    where: (w: unknown) => { where = w; return q; },
    orderBy: (...cols: unknown[]) => {
      state.orders.push(orderNames(cols).join("|"));
      return q;
    },
    limit: (n?: number) => { limitN = n; return q; },
    offset: (n?: number) => { offsetN = n ?? 0; return q; },
    for: () => q,
    then: (res: any, rej: any) =>
      Promise.resolve(run().slice(offsetN, offsetN + (limitN ?? 50))).then(res, rej),
    catch: (rej: any) =>
      Promise.resolve(run().slice(offsetN, offsetN + (limitN ?? 50))).catch(rej),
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
        } else if (table === inspectionRecords) {
          const full: Row = {
            id: INSPECTION_ID, tenantId: TENANT_ID, status: "draft", locked: false,
            typeId: INSPECTION_TYPE_ID, occurredAt: new Date("2026-03-01T00:00:00Z"),
            inspectorTenantUserId: null, supervisorTenantUserId: null, deletedAt: null,
            ...row,
          };
          state.inspections.push(full);
          returned.push({ ...full });
        } else if (table === documents) {
          const full: Row = {
            id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", tenantId: TENANT_ID,
            status: "draft", ownerTenantUserId: null, deletedAt: null, ...row,
          };
          state.docs.push(full);
          returned.push({ ...full });
        } else if (table === equipmentItems) {
          state.writes.push({ ...row });
          const full: Row = {
            id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", tenantId: TENANT_ID,
            status: "in_service", currentHolderPersonId: null,
            currentHolderTenantUserId: null, deletedAt: null, ...row,
          };
          state.equipment.push(full);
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
          if (table === equipmentItems) state.writes.push({ ...values });
          const list = table === inspectionRecords ? state.inspections : table === documents ? state.docs : state.equipment;
          const target = list[0];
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
const {
  insertEntityRow,
  listEntityRows,
  parseEntityQuery,
  patchEntityRow,
  patchInspectionRow,
  publicApiEntity,
} = await import("./entity-registry");
const {
  attachInspectionPeople,
  inspectionPeopleMapInTx,
  inspectionTypeMapInTx,
  withInspectionPeople,
} = await import("./inspection-people");
const {
  attachDocumentPeople,
  documentPeopleMapInTx,
  withDocumentPeople,
} = await import("./document-people");
const {
  attachEquipmentPeople,
  equipmentHolderMapInTx,
  withEquipmentPeople,
} = await import("./equipment-people");

const app = new Hono();
app.route("/v1/picker-options", pickerRoutes);
app.route("/v1", entityRoutes);

function cookieFor(role: string, scope: string): string {
  return createSsoSessionCookie({
    userId: ADMIN_USER_ID,
    supabaseSub: "sub-uji-sa0036",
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
  session: { userId: ADMIN_USER_ID, role: "admin", scope: "HSE", supabaseSub: "sub-uji-sa0036" },
  permissions: ["*"],
  tenantId: null,
  rateLimitHeaders: {},
};

async function req(path: string, cookie: string | null = ADMIN_COOKIE, init: RequestInit = {}) {
  const headers: Record<string, string> = { origin: ORIGIN, ...(init.headers as Record<string, string> ?? {}) };
  if (cookie) headers.cookie = cookie;
  const res = await app.request(path, { ...init, headers });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}

beforeEach(() => {
  state.inspections = [];
  state.docs = [];
  state.equipment = [];
  state.audits = [];
  state.idem = [];
  state.orders = [];
  state.writes = [];
});

describe("SA-HSE-0036 B1 — picker inspection-inspectors + validasi pemeriksa + enrichment", () => {
  test("P2a: picker inspection-inspectors = tenant_users.id anggota aktif tenant sesi", async () => {
    const r = await req("/v1/picker-options?lookup=inspection-inspectors");
    expect(r.status).toBe(200);
    expect(r.json.options).toEqual([
      { value: INSPECTOR_ID, label: "Budi Santoso", hint: "budi@example.test" },
      { value: members[4]!.id, label: "Admin HSE", hint: "admin@example.test" },
    ]);
    expect(JSON.stringify(r.json)).not.toContain("Siti Nonaktif");
    expect(JSON.stringify(r.json)).not.toContain("Andi Lintas");

    const q = await req("/v1/picker-options?lookup=inspection-inspectors&query=budi");
    expect(q.json.options.map((o: any) => o.value)).toEqual([INSPECTOR_ID]);
  });

  test("N3: sesi non-HSE ke picker A1 ditolak 401", async () => {
    const r = await req("/v1/picker-options?lookup=inspection-inspectors", NON_HSE_COOKIE);
    expect(r.status).toBe(401);
  });

  test("N5: insert inspeksi pemeriksa valid lolos; suspended/removed/lintas tenant → 400 issues", async () => {
    const entity = publicApiEntity("inspections")!;
    const ok = await insertEntityRow(entity, sessionPrincipal, {
      typeId: INSPECTION_TYPE_ID,
      occurredAt: new Date("2026-03-01T00:00:00Z"),
      inspectorTenantUserId: INSPECTOR_ID,
    });
    expect(ok.inspectorTenantUserId).toBe(INSPECTOR_ID);
    expect(/^INS-\d{4}-[0-9A-F]{8}$/.test(String(ok.reference))).toBe(true);

    for (const bad of [SUSPENDED_ID, REMOVED_ID, OTHER_ID, "00000000-0000-4000-8000-000000000001"]) {
      let caught: any = null;
      try {
        await insertEntityRow(entity, sessionPrincipal, {
          typeId: INSPECTION_TYPE_ID,
          occurredAt: new Date("2026-03-01T00:00:00Z"),
          inspectorTenantUserId: bad,
        });
      } catch (err) {
        caught = err;
      }
      expect(caught?.status).toBe(400);
      expect(caught?.details?.issues).toEqual(["inspectorTenantUserId"]);
    }
  });

  test("N5: PATCH inspector invalid → invalid_fields; null (kosongkan) diizinkan", async () => {
    const entity = publicApiEntity("inspections")!;
    state.inspections.push({
      id: INSPECTION_ID, tenantId: TENANT_ID, status: "draft", locked: false,
      inspectorTenantUserId: null, deletedAt: null,
    });
    const bad = await patchInspectionRow(entity, sessionPrincipal, INSPECTION_ID, {
      inspectorTenantUserId: OTHER_ID,
    });
    expect(bad).toEqual({ kind: "invalid_fields", fields: ["inspectorTenantUserId"] });
    const cleared = await patchInspectionRow(entity, sessionPrincipal, INSPECTION_ID, {
      inspectorTenantUserId: null,
    });
    expect(cleared.kind).toBe("ok");
  });

  test("P2b: enrichment nama pemeriksa/supervisor/submitted/closed + nama jenis (fail-soft)", async () => {
    const empty = withInspectionPeople({ id: INSPECTION_ID, typeId: null, inspectorTenantUserId: null }, new Map(), new Map());
    expect(empty.inspectorName).toBeNull();
    expect(empty.typeName).toBeNull();

    const rows = [{
      id: INSPECTION_ID,
      typeId: INSPECTION_TYPE_ID,
      inspectorTenantUserId: INSPECTOR_ID,
      supervisorTenantUserId: INSPECTOR_ID,
      submittedByTenantUserId: INSPECTOR_ID,
      closedByTenantUserId: null,
    }];
    const peopleMap = await inspectionPeopleMapInTx(fakeDb, TENANT_ID, rows);
    const typeMap = await inspectionTypeMapInTx(fakeDb, TENANT_ID, rows);
    expect(peopleMap.size).toBe(1);
    expect(typeMap.get(INSPECTION_TYPE_ID)).toBe("Inspeksi K3 Lapangan");
    const enriched = withInspectionPeople(rows[0]!, peopleMap, typeMap);
    expect(enriched.inspectorName).toBe("Budi Santoso");
    expect(enriched.submittedByName).toBe("Budi Santoso");
    expect(enriched.closedByName).toBeNull();

    const attached = await attachInspectionPeople(sessionPrincipal, rows[0]!);
    expect(attached.inspectorName).toBe("Budi Santoso");
    expect(attached.typeName).toBe("Inspeksi K3 Lapangan");
  });

  test("P2a: list A1 inspeksi urut occurredAt desc, createdAt desc, id desc", async () => {
    const entity = publicApiEntity("inspections")!;
    await listEntityRows(entity, sessionPrincipal, parseEntityQuery({}));
    expect(state.orders.some((o) => o === "occurred_at|created_at|id")).toBe(true);
  });

  test("P2b: GET list/detail A1 inspeksi menyertakan field aditif nama", async () => {
    state.inspections.push({
      id: INSPECTION_ID, tenantId: TENANT_ID, reference: "INS-2026-AAAA1111",
      typeId: INSPECTION_TYPE_ID, status: "draft", locked: false,
      occurredAt: new Date("2026-03-01T00:00:00Z"),
      inspectorTenantUserId: INSPECTOR_ID, deletedAt: null,
    });
    const list = await req("/v1/inspections");
    expect(list.status).toBe(200);
    expect(list.json.data[0].inspectorName).toBe("Budi Santoso");
    expect(list.json.data[0].typeName).toBe("Inspeksi K3 Lapangan");
    const detail = await req(`/v1/inspections/${INSPECTION_ID}`);
    expect(detail.status).toBe(200);
    expect(detail.json.data.inspectorName).toBe("Budi Santoso");
  });
});

describe("SA-HSE-0036 C — picker document-owners + validasi pemilik + enrichment", () => {
  test("P-DOC-1/N-DOC-2: picker document-owners = tenant_users.id anggota aktif tenant sesi", async () => {
    const r = await req("/v1/picker-options?lookup=document-owners");
    expect(r.status).toBe(200);
    expect(r.json.options.map((o: any) => o.value)).toContain(INSPECTOR_ID);
    expect(JSON.stringify(r.json)).not.toContain("Siti Nonaktif");
    expect(JSON.stringify(r.json)).not.toContain("Andi Lintas");
    expect((await req("/v1/picker-options?lookup=document-owners", NON_HSE_COOKIE)).status).toBe(401);
  });

  test("N-DOC-4: insert/PATCH dokumen pemilik invalid → 400 issues; null diizinkan", async () => {
    const entity = publicApiEntity("documents")!;
    const ok = await insertEntityRow(entity, sessionPrincipal, {
      title: "SOP uji", key: "SOP-001", ownerTenantUserId: INSPECTOR_ID,
    });
    expect(ok.ownerTenantUserId).toBe(INSPECTOR_ID);
    for (const bad of [SUSPENDED_ID, REMOVED_ID, OTHER_ID]) {
      let caught: any = null;
      try {
        await insertEntityRow(entity, sessionPrincipal, { title: "SOP uji", ownerTenantUserId: bad });
      } catch (err) {
        caught = err;
      }
      expect(caught?.status).toBe(400);
      expect(caught?.details?.issues).toEqual(["ownerTenantUserId"]);
    }
    state.docs = [{
      id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", tenantId: TENANT_ID,
      title: "SOP uji", status: "draft", ownerTenantUserId: null, deletedAt: null,
    }];
    const badPatch = await req(
      `/v1/documents/cccccccc-cccc-4ccc-8ccc-cccccccccccc`,
      ADMIN_COOKIE,
      { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ ownerTenantUserId: OTHER_ID }) },
    );
    expect(badPatch.status).toBe(400);
    expect(badPatch.json.error.details.issues).toContain("ownerTenantUserId");
    const clearPatch = await req(
      `/v1/documents/cccccccc-cccc-4ccc-8ccc-cccccccccccc`,
      ADMIN_COOKIE,
      { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ ownerTenantUserId: null }) },
    );
    expect(clearPatch.status).toBe(200);
  });

  test("P-DOC-1: enrichment ownerName/ownerEmail + GET list/detail A1 + orderBy documents", async () => {
    const rows = [{ id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", ownerTenantUserId: INSPECTOR_ID }];
    const map = await documentPeopleMapInTx(fakeDb, TENANT_ID, rows);
    expect(map.get(INSPECTOR_ID)).toEqual({ name: "Budi Santoso", email: "budi@example.test" });
    expect(withDocumentPeople(rows[0]!, map).ownerName).toBe("Budi Santoso");
    const attached = await attachDocumentPeople(sessionPrincipal, rows[0]!);
    expect(attached.ownerName).toBe("Budi Santoso");

    state.docs = [{
      id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc", tenantId: TENANT_ID,
      title: "SOP uji", key: "SOP-001", status: "draft",
      ownerTenantUserId: INSPECTOR_ID, nextReviewOn: "2026-12-20", deletedAt: null,
    }];
    const list = await req("/v1/documents");
    expect(list.status).toBe(200);
    expect(list.json.data[0].ownerName).toBe("Budi Santoso");
    expect(state.orders.some((o) => o === "created_at|id")).toBe(true);
    const detail = await req("/v1/documents/cccccccc-cccc-4ccc-8ccc-cccccccccccc");
    expect(detail.json.data.ownerEmail).toBe("budi@example.test");
  });
});

describe("SA-HSE-0037 — pemegang peralatan berbasis tenant_users + qrToken + enrichment", () => {
  test("P-EQ37-5/N-EQ37-8: picker equipment-holders = anggota aktif tenant sesi, nilai = tenant_users.id", async () => {
    const r = await req("/v1/picker-options?lookup=equipment-holders");
    expect(r.status).toBe(200);
    expect(r.json.options).toEqual([
      { value: INSPECTOR_ID, label: "Budi Santoso", hint: "budi@example.test" },
      { value: members[4]!.id, label: "Admin HSE", hint: "admin@example.test" },
    ]);
    expect(JSON.stringify(r.json)).not.toContain("Siti Nonaktif");
    expect(JSON.stringify(r.json)).not.toContain("Rudi Keluar");
    expect(JSON.stringify(r.json)).not.toContain("Andi Lintas");
    expect((await req("/v1/picker-options?lookup=equipment-holders&query=budi")).json.options.map((o: any) => o.value)).toEqual([INSPECTOR_ID]);
    expect((await req("/v1/picker-options?lookup=equipment-holders", NON_HSE_COOKIE)).status).toBe(401);
    expect((await req("/v1/picker-options?lookup=equipment-holders", null)).status).toBe(401);
  });

  test("P-EQ37-6: lookup people generik tetap berfungsi (roster HIRA)", async () => {
    const r = await req("/v1/picker-options?lookup=people");
    expect(r.status).toBe(200);
    expect(r.json.options).toEqual([{ value: PERSON_ID, label: "Budi Pegang" }]);
    expect(JSON.stringify(r.json)).not.toContain("Andi Lintas");
  });

  test("P-EQ-0: create peralatan dari form (tanpa qrToken) → 201 + qrToken terisi server", async () => {
    const entity = publicApiEntity("equipment")!;
    const ok = await insertEntityRow(entity, sessionPrincipal, {
      assetTag: "EQ-001", name: "Helm uji",
    });
    expect(ok.assetTag).toBe("EQ-001");
    expect(ok.currentHolderTenantUserId).toBeNull();
    // safeRow menyaring /token/i — bukti token terisi di DB state.
    expect(state.equipment[0]?.qrToken).toMatch(/^[A-Za-z0-9_-]{16}$/);
  });

  test("N-EQ37-4/5: insert/PATCH pemegang valid diterima; tak dikenal/nonaktif/lintas tenant → 400 issues", async () => {
    const entity = publicApiEntity("equipment")!;
    const ok = await insertEntityRow(entity, sessionPrincipal, {
      assetTag: "EQ-002", name: "Alat uji", currentHolderTenantUserId: INSPECTOR_ID,
    });
    expect(ok.currentHolderTenantUserId).toBe(INSPECTOR_ID);
    for (const bad of [SUSPENDED_ID, REMOVED_ID, OTHER_ID, "00000000-0000-4000-8000-000000000099"]) {
      let caught: any = null;
      try {
        await insertEntityRow(entity, sessionPrincipal, { assetTag: "EQ-BAD", currentHolderTenantUserId: bad });
      } catch (err) {
        caught = err;
      }
      expect(caught?.status).toBe(400);
      expect(caught?.details?.issues).toEqual(["currentHolderTenantUserId"]);
      let patchCaught: any = null;
      try {
        await patchEntityRow(entity, sessionPrincipal, String(ok.id), { currentHolderTenantUserId: bad });
      } catch (err) {
        patchCaught = err;
      }
      expect(patchCaught?.status).toBe(400);
      expect(patchCaught?.details?.issues).toEqual(["currentHolderTenantUserId"]);
    }
    expect(state.equipment[0]!.currentHolderTenantUserId).toBe(INSPECTOR_ID);
    const assignOther = await req(
      "/v1/equipment/dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      ADMIN_COOKIE,
      { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ currentHolderTenantUserId: INSPECTOR_ID }) },
    );
    expect(assignOther.status).toBe(200);
    expect(assignOther.json.data.currentHolderTenantUserId).toBe(INSPECTOR_ID);
    const clearPatch = await req(
      "/v1/equipment/dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      ADMIN_COOKIE,
      { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ currentHolderTenantUserId: null }) },
    );
    expect(clearPatch.status).toBe(200);
    expect(clearPatch.json.data.currentHolderTenantUserId).toBeNull();
  });

  test("N-EQ37-6/7: field people lama non-null → 400 managed; null diabaikan & kunci dibuang", async () => {
    const entity = publicApiEntity("equipment")!;
    for (const key of ["currentHolderPersonId", "lastSeenHolderPersonId"]) {
      let caught: any = null;
      try {
        await insertEntityRow(entity, sessionPrincipal, { assetTag: "EQ-LEGACY", [key]: PERSON_ID });
      } catch (err) {
        caught = err;
      }
      expect(caught?.status).toBe(400);
      expect(caught?.details?.issues).toEqual([key]);
      let patchCaught: any = null;
      try {
        await patchEntityRow(entity, sessionPrincipal, "dddddddd-dddd-4ddd-8ddd-dddddddddddd", { [key]: PERSON_ID });
      } catch (err) {
        patchCaught = err;
      }
      expect(patchCaught?.status).toBe(400);
      expect(patchCaught?.details?.issues).toEqual([key]);
    }
    // Tidak ada tulis parsial meski field baru sah + field lama non-null.
    let mixed: any = null;
    try {
      await patchEntityRow(entity, sessionPrincipal, "dddddddd-dddd-4ddd-8ddd-dddddddddddd", {
        currentHolderTenantUserId: INSPECTOR_ID, currentHolderPersonId: PERSON_ID,
      });
    } catch (err) {
      mixed = err;
    }
    expect(mixed?.status).toBe(400);
    expect(mixed?.details?.issues).toEqual(["currentHolderPersonId"]);
    expect(state.equipment).toHaveLength(0);

    const ok = await insertEntityRow(entity, sessionPrincipal, {
      assetTag: "EQ-NULL", name: "Helm null", currentHolderPersonId: null,
      lastSeenHolderPersonId: null, currentHolderTenantUserId: INSPECTOR_ID,
    });
    expect(ok.currentHolderTenantUserId).toBe(INSPECTOR_ID);
    expect(ok.currentHolderPersonId).toBeNull();
    expect("currentHolderPersonId" in state.writes[0]!).toBe(false);
    expect("lastSeenHolderPersonId" in state.writes[0]!).toBe(false);
    const cleared = await patchEntityRow(entity, sessionPrincipal, String(ok.id), {
      currentHolderPersonId: null, currentHolderTenantUserId: null,
    });
    expect(cleared?.currentHolderTenantUserId).toBeNull();
    expect("currentHolderPersonId" in state.writes.at(-1)!).toBe(false);
  });

  test("U-EQ37-3/P-EQ-1: enrichment currentHolderName/Email dari tenant_users + A1 GET list/detail", async () => {
    const rows = [{ id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", currentHolderTenantUserId: INSPECTOR_ID }];
    const map = await equipmentHolderMapInTx(fakeDb, TENANT_ID, rows);
    expect(map.get(INSPECTOR_ID)).toEqual({ name: "Budi Santoso", email: "budi@example.test" });
    expect(withEquipmentPeople(rows[0]!, map).currentHolderName).toBe("Budi Santoso");
    expect(withEquipmentPeople(rows[0]!, map).currentHolderEmail).toBe("budi@example.test");
    const unresolved = withEquipmentPeople(
      { currentHolderTenantUserId: "00000000-0000-4000-8000-000000000099" },
      map,
    );
    expect(unresolved.currentHolderName).toBeNull();
    expect(unresolved.currentHolderEmail).toBeNull();
    // fallback users.name bila displayName kosong (fail-soft)
    const fallbackMap = new Map([["fallback-id", { name: "Nama User", email: "user@example.test" }]]);
    expect(withEquipmentPeople({ currentHolderTenantUserId: "fallback-id" }, fallbackMap).currentHolderName).toBe("Nama User");
    const attached = await attachEquipmentPeople(sessionPrincipal, rows[0]!);
    expect(attached.currentHolderName).toBe("Budi Santoso");
    expect(attached.currentHolderEmail).toBe("budi@example.test");

    state.equipment = [{
      id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd", tenantId: TENANT_ID,
      assetTag: "EQ-002", name: "Alat uji", status: "in_service",
      ownership: "owned", isMissing: false, currentHolderTenantUserId: INSPECTOR_ID,
      currentHolderPersonId: null, deletedAt: null,
    }];
    const list = await req("/v1/equipment");
    expect(list.status).toBe(200);
    expect(list.json.data[0].currentHolderName).toBe("Budi Santoso");
    expect(list.json.data[0].currentHolderEmail).toBe("budi@example.test");
    expect(state.orders.some((o) => o === "created_at|id")).toBe(true);
    const detail = await req("/v1/equipment/dddddddd-dddd-4ddd-8ddd-dddddddddddd");
    expect(detail.json.data.currentHolderName).toBe("Budi Santoso");
  });
});
