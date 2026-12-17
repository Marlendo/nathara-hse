/**
 * SA-HSE-0033 P5/P6/P7 — U/P/N untuk master data HIRA E1 + E2 + E3
 * (`hazid-libraries`).
 * Jalankan: `bun test apps/be-hono/src/lib/hazid-libraries.test.ts`
 *
 * U  = schema strict, filter/urut/halaman, deteksi dependensi, diff anggota,
 *      katalog permission D33-12.
 * P/N = integrasi HTTP `app.request` dengan layer `./db` diganti DB palsu
 *      in-memory (types/hazards/sets/tasks/attachments/auditLog/tenantUsers/
 *      apiKeys + assessment types/tasks + location tasks). TANPA DB sungguhan,
 *      TANPA secret produksi, TANPA PII di assert/log.
 */
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  apiKeys,
  attachments,
  auditLog,
  BUILTIN_ROLES,
  hazidAssessments,
  hazidAssessmentTasks,
  hazidAssessmentTypes,
  hazidHazardSets,
  hazidHazards,
  hazidHazardTypes,
  hazidLocationTasks,
  hazidTasks,
  PERMISSION_CATALOGUE,
  tenantUsers,
} from "@beaconhs/db/schema";
import {
  assessmentTypeInUseMessage,
  auditFields,
  dependencyHits,
  inUseMessage,
  listRows,
  memberDiff,
  serializeAssessmentType,
  serializeHazardSet,
  serializeTask,
  setInUseMessage,
  taskInUseMessage,
} from "./hazid-libraries";
import {
  assessmentTypeCreateBody,
  assessmentTypePatchBody,
  hazardCreateBody,
  hazardPatchBody,
  hazardSetCreateBody,
  hazardSetPatchBody,
  hazardTypeCreateBody,
  hazardTypePatchBody,
  memberAddBody,
  taskCreateBody,
  taskPatchBody,
} from "../schemas/hazid-libraries";
import { createSsoSessionCookie } from "./session";

process.env.APP_URL = "http://localhost:4000";
process.env.HSE_APP_SECRET = `test-${"z".repeat(48)}`;
process.env.SSO_AUTHORIZATION_URL = "https://sso.example.test/authorize";
process.env.SSO_TOKEN_URL = "https://sso.example.test/token";
process.env.SUPABASE_ANON_KEY = "test-anon-key-bukan-asli";
process.env.R2_ENDPOINT = "https://r2.example.test";
process.env.R2_ACCESS_KEY_ID = "test-access-bukan-asli";
process.env.R2_SECRET_ACCESS_KEY = "test-secret-bukan-asli";
process.env.R2_BUCKET = "nathara-hse";

const TENANT = "22222222-2222-4222-8222-222222222222";
const OTHER_TENANT = "11111111-1111-4111-8111-111111111111";
const ADMIN = "user-admin-hse-library";
const TYPE_A = "aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const TYPE_B = "aaaaaaa2-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const TYPE_OTHER = "aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
const HAZ_A = "bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const HAZ_B = "bbbbbbb2-bbbb-4bbb-8bbb-bbbbbbbbbbb2";
const HAZ_C = "bbbbbbb3-bbbb-4bbb-8bbb-bbbbbbbbbbb3";
const HAZ_OTHER = "bbbbbbb4-bbbb-4bbb-8bbb-bbbbbbbbbbb4";
const PHOTO = "ccccccc1-cccc-4ccc-8ccc-ccccccccccc1";
const SET_A = "33333331-3333-4333-8333-333333333331";
const TASK_A = "33333332-3333-4333-8333-333333333332";
const SET_OTHER = "eeeeeee1-eeee-4eee-8eee-eeeeeeeeeee1";
const TASK_OTHER = "eeeeeee2-eeee-4eee-8eee-eeeeeeeeeee2";
const ASTYPE = "ffffffff-ffff-4fff-8fff-fffffffffff1";
const ASTASK = "ffffffff-ffff-4fff-8fff-fffffffffff2";
const LOCTASK = "ffffffff-ffff-4fff-8fff-fffffffffff3";
const ASSESS_TYPE_A = "99999991-9999-4999-8999-999999999991";
const ASSESS_TYPE_B = "99999992-9999-4999-8999-999999999992";
const ASSESS_TYPE_OTHER = "99999993-9999-4999-8999-999999999993";
const ASSESSMENT_A = "99999994-9999-4999-8999-999999999994";
const API_TOKEN = "bhs_live_testkey123456789";
const API_KEY_HASH = createHash("sha256").update(API_TOKEN).digest("hex");

type Row = Record<string, any>;
const state: {
  tenantUsers: Row[];
  apiKeys: Row[];
  types: Row[];
  hazards: Row[];
  sets: Row[];
  tasks: Row[];
  attachments: Row[];
  audits: Row[];
  assessmentTypes: Row[];
  assessments: Row[];
  assessmentTasks: Row[];
  locationTasks: Row[];
} = {
  tenantUsers: [],
  apiKeys: [],
  types: [],
  hazards: [],
  sets: [],
  tasks: [],
  attachments: [],
  audits: [],
  assessmentTypes: [],
  assessments: [],
  assessmentTasks: [],
  locationTasks: [],
};
const gucTenants: string[] = [];
const writes: Array<{ op: string; table: string }> = [];

function typeRow(id: string, name: string, extra: Row = {}): Row {
  return {
    id,
    tenantId: TENANT,
    name,
    description: `Deskripsi ${name}`,
    color: "#22c55e",
    iconKey: "flame",
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...extra,
  };
}

function hazardRow(id: string, name: string, extra: Row = {}): Row {
  return {
    id,
    tenantId: TENANT,
    name,
    description: null,
    hazardTypeId: TYPE_A,
    standardControls: "Gunakan APD",
    risks: "Terpeleset",
    photoAttachmentId: null,
    deletedAt: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...extra,
  };
}

function setRow(id: string, name: string, extra: Row = {}): Row {
  return {
    id,
    tenantId: TENANT,
    name,
    description: null,
    hazardIds: [],
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...extra,
  };
}

function taskRow(id: string, name: string, extra: Row = {}): Row {
  return {
    id,
    tenantId: TENANT,
    name,
    description: null,
    hazardIds: [],
    controls: null,
    swpDocumentId: null,
    sjpDocumentId: null,
    preLikelihood: null,
    preSeverity: null,
    postLikelihood: null,
    postSeverity: null,
    deletedAt: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...extra,
  };
}

function assessmentTypeRow(id: string, name: string, extra: Row = {}): Row {
  return {
    id,
    tenantId: TENANT,
    name,
    description: `Deskripsi ${name}`,
    style: "task_based",
    hasPPE: true,
    hasQuestions: false,
    hasRiskRatings: true,
    defaultHazardSetId: null,
    availableToGroupIds: [],
    deletedAt: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...extra,
  };
}

function resetAll() {
  gucTenants.length = 0;
  writes.length = 0;
  state.tenantUsers.length = 0;
  state.tenantUsers.push({
    tenantId: TENANT,
    userId: ADMIN,
    status: "active",
    removedAt: null,
  });
  state.apiKeys.length = 0;
  state.apiKeys.push({
    id: "key-1",
    tenantId: TENANT,
    keyHash: API_KEY_HASH,
    permissions: ["hazid.read.all"],
    revokedAt: null,
    expiresAt: null,
  });
  state.types.length = 0;
  state.types.push(typeRow(TYPE_A, "Kimia"), typeRow(TYPE_B, "Mekanik"));
  state.types.push(typeRow(TYPE_OTHER, "Asing", { tenantId: OTHER_TENANT }));
  state.hazards.length = 0;
  state.hazards.push(
    hazardRow(HAZ_A, "Tumpahan bahan kimia"),
    hazardRow(HAZ_B, "Putaran mesin", { hazardTypeId: TYPE_B }),
    hazardRow(HAZ_C, "Lantai licin"),
    hazardRow(HAZ_OTHER, "Bahaya asing", { tenantId: OTHER_TENANT }),
  );
  state.sets.length = 0;
  state.sets.push({
    id: SET_A,
    tenantId: TENANT,
    name: "Set kimia",
    hazardIds: [HAZ_A],
  });
  state.tasks.length = 0;
  state.tasks.push({
    id: TASK_A,
    tenantId: TENANT,
    name: "Task mekanik",
    hazardIds: [HAZ_B],
  });
  state.attachments.length = 0;
  state.attachments.push({ id: PHOTO, tenantId: TENANT });
  state.audits.length = 0;
  state.assessmentTypes.length = 0;
  state.assessmentTypes.push(
    assessmentTypeRow(ASSESS_TYPE_A, "Kerja ketinggian"),
    assessmentTypeRow(ASSESS_TYPE_B, "Uji gas", { style: "hazard_based", hasQuestions: true }),
    assessmentTypeRow(ASSESS_TYPE_OTHER, "Jenis asing", { tenantId: OTHER_TENANT }),
  );
  state.assessments.length = 0;
  state.assessmentTasks.length = 0;
  state.locationTasks.length = 0;
  tableRows.clear();
  tableRows.set(tenantUsers, state.tenantUsers);
  tableRows.set(apiKeys, state.apiKeys);
  tableRows.set(hazidHazardTypes, state.types);
  tableRows.set(hazidHazards, state.hazards);
  tableRows.set(hazidHazardSets, state.sets);
  tableRows.set(hazidTasks, state.tasks);
  tableRows.set(attachments, state.attachments);
  tableRows.set(auditLog, state.audits);
  tableRows.set(hazidAssessmentTypes, state.assessmentTypes);
  tableRows.set(hazidAssessments, state.assessments);
  tableRows.set(hazidAssessmentTasks, state.assessmentTasks);
  tableRows.set(hazidLocationTasks, state.locationTasks);
}

const tableRows = new Map<any, Row[]>();
const camel = (value: string) => value.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());

function conditionsOf(where: unknown): { eq: Record<string, unknown[]>; nulls: string[] } {
  const out: { eq: Record<string, unknown[]>; nulls: string[] } = { eq: {}, nulls: [] };
  let column: string | null = null;
  const walk = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (node.constructor?.name === "StringChunk") {
      const text = Array.isArray(node.value) ? node.value.join("") : String(node.value ?? "");
      if (/is\s+null/i.test(text) && column) out.nulls.push(column);
      return;
    }
    if (typeof node.name === "string" && node.table) {
      column = node.name;
      return;
    }
    if (node.constructor?.name === "Param") {
      if (column) (out.eq[column] ??= []).push(node.value);
      return;
    }
    if (Array.isArray(node.queryChunks)) node.queryChunks.forEach(walk);
  };
  walk(where);
  return out;
}

function matches(row: Row, where: unknown): boolean {
  if (!where) return true;
  const { eq, nulls } = conditionsOf(where);
  for (const [column, values] of Object.entries(eq)) {
    const actual = row[column] !== undefined ? row[column] : row[camel(column)];
    if (!values.some((value) => value instanceof Date ? actual?.getTime?.() === value.getTime() : actual === value)) {
      return false;
    }
  }
  for (const column of nulls) {
    const actual = row[column] !== undefined ? row[column] : row[camel(column)];
    if (actual != null) return false;
  }
  return true;
}

function makeQuery(op: "select" | "insert" | "update" | "delete", initialTable: any = null) {
  let table: any = initialTable;
  let where: unknown = null;
  let inserted: Row | null = null;
  let updated: Row | null = null;
  const query: any = {
    from: (value: any) => {
      table = value;
      return query;
    },
    innerJoin: () => query,
    where: (value: unknown) => {
      where = value;
      return query;
    },
    values: (value: Row) => {
      inserted = value;
      return query;
    },
    set: (value: Row) => {
      updated = value;
      return query;
    },
    returning: () => query,
    limit: () => query,
    offset: () => query,
    then: (resolve: any, reject: any) => {
      const rows = tableRows.get(table) ?? [];
      let result: Row[] = [];
      if (op === "select") {
        result = rows.filter((row) => matches(row, where)).map((row) => ({ ...row }));
        if (table === apiKeys) {
          result = result.map((row) => ({ key: row, tenantStatus: "active" }));
        }
      } else if (op === "insert" && inserted) {
        const row = { ...inserted };
        rows.push(row);
        result = [{ ...row }];
        writes.push({ op, table: table?.name ?? String(table) });
      } else if (op === "update" && updated) {
        const targets = rows.filter((row) => matches(row, where));
        for (const row of targets) Object.assign(row, updated);
        result = targets.map((row) => ({ ...row }));
        writes.push({ op, table: table?.name ?? String(table) });
      } else if (op === "delete") {
        const targets = rows.filter((row) => matches(row, where));
        for (const row of targets) rows.splice(rows.indexOf(row), 1);
        result = targets.map((row) => ({ ...row }));
        writes.push({ op, table: table?.name ?? String(table) });
      }
      return Promise.resolve(result).then(resolve, reject);
    },
    catch: (reject: any) => Promise.resolve([]).catch(reject),
  };
  return query;
}

const fakeDb: any = {
  select: () => makeQuery("select"),
  insert: (table: any) => makeQuery("insert", table),
  update: (table: any) => makeQuery("update", table),
  delete: (table: any) => makeQuery("delete", table),
  execute: async () => ({ rows: [] }),
};

mock.module("./db", () => ({
  getDb: () => fakeDb,
  getAdminDb: () => fakeDb,
  withTenantDb: async (tenantId: string, fn: (tx: unknown) => unknown) => {
    gucTenants.push(tenantId);
    return fn(fakeDb);
  },
  checkCentralDb: async () => ({ ok: true }),
}));

const { Hono } = await import("hono");
const { hazidLibrariesRoutes } = await import("../routes/v1/hazid-libraries");
const app = new Hono();
app.route("/v1/hazid-libraries", hazidLibrariesRoutes);

function cookieFor(userId: string, role = "admin", scope = "HSE"): string {
  return createSsoSessionCookie({
    userId,
    supabaseSub: `sub-${userId}`,
    email: `${userId}@example.test`,
    name: "Pengguna Uji",
    role,
    scope,
  }).split(";")[0] as string;
}
const ADMIN_COOKIE = cookieFor(ADMIN);
const NON_HSE_COOKIE = cookieFor(ADMIN, "user", "UMUM");
const ORIGIN = "http://localhost:4000";

async function req(
  method: string,
  path: string,
  options: { cookie?: string | null; token?: string; body?: unknown; origin?: string } = {},
) {
  const { cookie = ADMIN_COOKIE, token, body, origin = ORIGIN } = options;
  const headers: Record<string, string> = { origin };
  if (cookie) headers.cookie = cookie;
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await app.request(`/v1${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, json: (await res.json().catch(() => null)) as any };
}

beforeEach(resetAll);

/* ----------------------------------- U ----------------------------------- */
describe("U — kontrak murni E1", () => {
  test("body strict: server-managed field ditolak", () => {
    for (const field of ["tenantId", "id", "createdAt", "updatedAt", "deletedAt"]) {
      expect(hazardTypeCreateBody.safeParse({ name: "X", [field]: TENANT }).success).toBe(false);
      expect(hazardCreateBody.safeParse({ name: "X", [field]: TENANT }).success).toBe(false);
    }
    expect(hazardTypePatchBody.safeParse({}).success).toBe(false);
    expect(hazardPatchBody.safeParse({}).success).toBe(false);
    expect(hazardTypeCreateBody.safeParse({ name: "Kimia Baru", color: "#22c55e" }).success).toBe(true);
    expect(hazardCreateBody.safeParse({ name: "Bahaya Baru", hazardTypeId: TYPE_A }).success).toBe(true);
  });

  test("listRows: filter q + typeId, urut nama, halaman, soft delete", () => {
    const rows = [...state.hazards, hazardRow(HAZ_C, "Bahaya terhapus", { deletedAt: new Date() })];
    const all = listRows(rows, { limit: 50, offset: 0 }, "hazards");
    expect(all.total).toBe(4);
    expect(all.data.map((row) => row.name)).toEqual([
      "Bahaya asing",
      "Lantai licin",
      "Putaran mesin",
      "Tumpahan bahan kimia",
    ]);
    const filtered = listRows(rows, { q: "mesin", limit: 50, offset: 0 }, "hazards");
    expect(filtered.total).toBe(1);
    expect(filtered.data[0]!.name).toBe("Putaran mesin");
    const byType = listRows(rows, { typeId: TYPE_B, limit: 50, offset: 0 }, "hazards");
    expect(byType.data.map((row) => row.name)).toEqual(["Putaran mesin"]);
    const paged = listRows(rows, { limit: 2, offset: 1 }, "hazards");
    expect(paged.total).toBe(4);
    expect(paged.data.map((row) => row.name)).toEqual(["Lantai licin", "Putaran mesin"]);
  });

  test("D33-13 A: deteksi dependensi set/tugas + pesan 409 jelas", () => {
    expect(dependencyHits(HAZ_A, state.sets, state.tasks)).toEqual({ sets: 1, tasks: 0 });
    expect(dependencyHits(HAZ_B, state.sets, state.tasks)).toEqual({ sets: 0, tasks: 1 });
    expect(dependencyHits(HAZ_C, state.sets, state.tasks)).toEqual({ sets: 0, tasks: 0 });
    expect(inUseMessage({ sets: 1, tasks: 0 })).toContain("1 kumpulan bahaya");
    expect(inUseMessage({ sets: 0, tasks: 2 })).toContain("2 pustaka tugas");
    expect(inUseMessage({ sets: 1, tasks: 1 })).toContain("dan");
  });

  test("D33-12 C: permission baru hanya safety_manager + tenant_admin", () => {
    expect(PERMISSION_CATALOGUE).toContain("hazid.library.manage");
    expect(BUILTIN_ROLES.safety_manager!.permissions).toContain("hazid.library.manage");
    expect(BUILTIN_ROLES.tenant_admin!.permissions).toContain("hazid.library.manage");
    expect(BUILTIN_ROLES.worker!.permissions).not.toContain("hazid.library.manage");
    expect(BUILTIN_ROLES.foreman!.permissions).not.toContain("hazid.library.manage");
  });

  test("audit metadata hanya nama field, bukan nilai", () => {
    expect(auditFields({ name: "Rahasia", description: "email@example.test" })).toEqual([
      "description",
      "name",
    ]);
  });
});

/* --------------------------------- P / N --------------------------------- */
describe("P — CRUD hazard types", () => {
  test("E-P1 list → create → get → patch → delete; duplikat 409", async () => {
    const empty = await req("GET", "/hazid-libraries/hazard-types");
    expect(empty.status).toBe(200);
    expect(empty.json.total).toBe(2); // type tenant lain tidak ikut

    const created = await req("POST", "/hazid-libraries/hazard-types", {
      body: { name: "Elektrik", description: "Sengatan listrik", color: "#f97316" },
    });
    expect(created.status).toBe(201);
    expect(created.json.data.name).toBe("Elektrik");
    expect(created.json.data.color).toBe("#f97316");
    const newId = created.json.data.id as string;
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]!.entityType).toBe("hazid_hazard_type");
    expect(state.audits[0]!.action).toBe("create");
    expect(JSON.stringify(state.audits[0])).not.toContain("Sengatan listrik");

    const duplicate = await req("POST", "/hazid-libraries/hazard-types", { body: { name: "Elektrik" } });
    expect(duplicate.status).toBe(409);
    expect(duplicate.json.error.code).toBe("duplicate_name");
    expect(state.audits).toHaveLength(1);

    const list = await req("GET", "/hazid-libraries/hazard-types");
    expect(list.json.data.map((row: Row) => row.name)).toContain("Elektrik");
    const detail = await req("GET", `/hazid-libraries/hazard-types/${newId}`);
    expect(detail.status).toBe(200);
    expect(detail.json.data.id).toBe(newId);

    const patched = await req("PATCH", `/hazid-libraries/hazard-types/${newId}`, {
      body: { name: "Kelistrikan" },
    });
    expect(patched.status).toBe(200);
    expect(patched.json.data.name).toBe("Kelistrikan");
    expect(state.audits).toHaveLength(2);
    expect(state.audits[1]!.action).toBe("update");

    const deleted = await req("DELETE", `/hazid-libraries/hazard-types/${newId}`);
    expect(deleted.status).toBe(200);
    expect(deleted.json.data.deleted).toBe(true);
    expect(state.audits).toHaveLength(3);
    expect(state.audits[2]!.action).toBe("delete");
    expect((await req("GET", `/hazid-libraries/hazard-types/${newId}`)).status).toBe(404);
  });

  test("E-P1 duplicate name saat patch juga 409", async () => {
    const result = await req("PATCH", `/hazid-libraries/hazard-types/${TYPE_B}`, {
      body: { name: "Kimia" },
    });
    expect(result.status).toBe(409);
    expect(result.json.error.code).toBe("duplicate_name");
  });
});

describe("P — CRUD hazards", () => {
  test("E-P2 create + type valid → list → patch → delete soft", async () => {
    const created = await req("POST", "/hazid-libraries/hazards", {
      body: {
        name: "Bahaya baru",
        hazardTypeId: TYPE_B,
        standardControls: "Isolasi area",
        description: "Catatan uji",
        photoAttachmentId: PHOTO,
      },
    });
    expect(created.status).toBe(201);
    expect(created.json.data.hazardTypeId).toBe(TYPE_B);
    expect(created.json.data.photoAttachmentId).toBe(PHOTO);
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]!.entityType).toBe("hazid_hazard");
    const id = created.json.data.id as string;

    const list = await req("GET", "/hazid-libraries/hazards?q=bahaya%20baru");
    expect(list.status).toBe(200);
    expect(list.json.data.map((row: Row) => row.id)).toEqual([id]);

    const patched = await req("PATCH", `/hazid-libraries/hazards/${id}`, {
      body: { standardControls: "Ganti pengendalian" },
    });
    expect(patched.status).toBe(200);
    expect(patched.json.data.standardControls).toBe("Ganti pengendalian");

    const deleted = await req("DELETE", `/hazid-libraries/hazards/${id}`);
    expect(deleted.status).toBe(200);
    const after = await req("GET", "/hazid-libraries/hazards");
    expect(after.json.data.map((row: Row) => row.id)).not.toContain(id);
    expect((await req("GET", `/hazid-libraries/hazards/${id}`)).status).toBe(404);
    expect(state.audits).toHaveLength(3);
    expect(state.audits.map((row) => row.action)).toEqual(["create", "update", "delete"]);
  });

  test("E-U1 referensi type/photo wajib milik tenant", async () => {
    const missing = await req("POST", "/hazid-libraries/hazards", {
      body: { name: "Type hilang", hazardTypeId: "ddddddd1-dddd-4ddd-8ddd-ddddddddddd1" },
    });
    expect(missing.status).toBe(400);
    expect(missing.json.error.code).toBe("invalid_reference");

    const foreign = await req("POST", "/hazid-libraries/hazards", {
      body: { name: "Type asing", hazardTypeId: TYPE_OTHER },
    });
    expect(foreign.status).toBe(400);
    expect(foreign.json.error.code).toBe("invalid_reference");
    expect(state.audits).toHaveLength(0);
  });
});

describe("N — guard, permission, tenant, dependensi", () => {
  test("E-N1 anon 401, non-HSE 403, CSRF salah 403", async () => {
    expect((await req("GET", "/hazid-libraries/hazards", { cookie: null })).status).toBe(401);
    expect((await req("GET", "/hazid-libraries/hazard-types", { cookie: null })).status).toBe(401);
    expect((await req("GET", "/hazid-libraries/hazards", { cookie: NON_HSE_COOKIE })).status).toBe(403);
    expect(
      (await req("POST", "/hazid-libraries/hazards", {
        body: { name: "X" },
        origin: "https://jahi.example.test",
      })).status,
    ).toBe(403);
  });

  test("E-N1 API-key tanpa hazid.library.manage: baca 200, tulis 403", async () => {
    expect((await req("GET", "/hazid-libraries/hazards", { cookie: null, token: API_TOKEN })).status).toBe(200);
    expect(
      (await req("POST", "/hazid-libraries/hazards", {
        cookie: null,
        token: API_TOKEN,
        body: { name: "Ditolak" },
      })).status,
    ).toBe(403);
    expect(
      (await req("PATCH", `/hazid-libraries/hazards/${HAZ_C}`, {
        cookie: null,
        token: API_TOKEN,
        body: { name: "Ditolak" },
      })).status,
    ).toBe(403);
    expect(
      (await req("DELETE", `/hazid-libraries/hazards/${HAZ_C}`, { cookie: null, token: API_TOKEN })).status,
    ).toBe(403);
    expect(state.audits).toHaveLength(0);
  });

  test("E-N2 cross-tenant id → 404 (baca/ubah/hapus)", async () => {
    expect((await req("GET", `/hazid-libraries/hazards/${HAZ_OTHER}`)).status).toBe(404);
    expect((await req("GET", `/hazid-libraries/hazard-types/${TYPE_OTHER}`)).status).toBe(404);
    expect(
      (await req("PATCH", `/hazid-libraries/hazards/${HAZ_OTHER}`, { body: { name: "X" } })).status,
    ).toBe(404);
    expect((await req("DELETE", `/hazid-libraries/hazards/${HAZ_OTHER}`)).status).toBe(404);
    expect((await req("PATCH", `/hazid-libraries/hazard-types/${TYPE_OTHER}`, { body: { name: "X" } })).status).toBe(404);
    expect((await req("DELETE", `/hazid-libraries/hazard-types/${TYPE_OTHER}`)).status).toBe(404);
  });

  test("E-N6 tenant isolation: list hanya tenant sesi + GUC tenant", async () => {
    const hazards = await req("GET", "/hazid-libraries/hazards");
    const types = await req("GET", "/hazid-libraries/hazard-types");
    expect(hazards.json.data.map((row: Row) => row.id)).not.toContain(HAZ_OTHER);
    expect(types.json.data.map((row: Row) => row.id)).not.toContain(TYPE_OTHER);
    expect(gucTenants.length).toBeGreaterThan(0);
    expect(gucTenants.every((tenant) => tenant === TENANT)).toBe(true);
  });

  test("E-N3 hazard dipakai set → 409; dipakai task → 409; belum dipakai → 200", async () => {
    const inSet = await req("DELETE", `/hazid-libraries/hazards/${HAZ_A}`);
    expect(inSet.status).toBe(409);
    expect(inSet.json.error.code).toBe("hazard_in_use");
    expect(inSet.json.error.message).toContain("1 kumpulan bahaya");
    expect(state.hazards.find((row) => row.id === HAZ_A)!.deletedAt).toBeNull();

    const inTask = await req("DELETE", `/hazid-libraries/hazards/${HAZ_B}`);
    expect(inTask.status).toBe(409);
    expect(inTask.json.error.message).toContain("1 pustaka tugas");

    const unused = await req("DELETE", `/hazid-libraries/hazards/${HAZ_C}`);
    expect(unused.status).toBe(200);
    expect(state.hazards.find((row) => row.id === HAZ_C)!.deletedAt).not.toBeNull();
    expect(state.audits).toHaveLength(1);
  });

  test("id bukan uuid → 400, body asing → 400", async () => {
    expect((await req("GET", "/hazid-libraries/hazards/bukan-uuid")).status).toBe(400);
    expect(
      (await req("POST", "/hazid-libraries/hazards", {
        body: { name: "X", tenantId: OTHER_TENANT },
      })).status,
    ).toBe(400);
    expect(state.audits).toHaveLength(0);
  });
});

/* --------------------------------- U E2 ---------------------------------- */
describe("U — kontrak murni E2", () => {
  test("body strict: field server-managed, skor 0/6, patch kosong ditolak", () => {
    for (const field of ["tenantId", "id", "createdAt", "updatedAt", "deletedAt"]) {
      expect(hazardSetCreateBody.safeParse({ name: "S", [field]: TENANT }).success).toBe(false);
      expect(taskCreateBody.safeParse({ name: "T", [field]: TENANT }).success).toBe(false);
    }
    expect(hazardSetPatchBody.safeParse({}).success).toBe(false);
    expect(taskPatchBody.safeParse({}).success).toBe(false);
    expect(memberAddBody.safeParse({ hazardId: HAZ_A, tenantId: TENANT }).success).toBe(false);
    expect(hazardSetCreateBody.safeParse({ name: "Set", hazardIds: [HAZ_A] }).success).toBe(true);
    expect(
      taskCreateBody.safeParse({ name: "Tugas", preLikelihood: 5, postSeverity: 1 }).success,
    ).toBe(true);
    expect(taskCreateBody.safeParse({ name: "Tugas", preLikelihood: 0 }).success).toBe(false);
    expect(taskCreateBody.safeParse({ name: "Tugas", preSeverity: 6 }).success).toBe(false);
    expect(taskPatchBody.safeParse({ postSeverity: -1 }).success).toBe(false);
  });

  test("listRows E2: q + hazardId, urut nama, halaman, soft delete task", () => {
    const sets = [
      setRow("set-b", "Set B", { hazardIds: [HAZ_B] }),
      setRow("set-a", "Set A", { hazardIds: [HAZ_A, HAZ_B] }),
    ];
    const tasks = [
      taskRow("task-b", "Task B", { hazardIds: [HAZ_B], controls: "Pengendalian khusus" }),
      taskRow("task-a", "Task A", { hazardIds: [HAZ_A] }),
      taskRow("task-del", "Task hapus", { deletedAt: new Date(), hazardIds: [HAZ_A] }),
    ];
    expect(listRows(sets, { limit: 50, offset: 0 }, "hazard-sets").data.map((r) => r.name)).toEqual([
      "Set A",
      "Set B",
    ]);
    expect(
      listRows(sets, { hazardId: HAZ_A, limit: 50, offset: 0 }, "hazard-sets").data.map((r) => r.name),
    ).toEqual(["Set A"]);
    const found = listRows(tasks, { q: "khusus", limit: 50, offset: 0 }, "tasks");
    expect(found.total).toBe(1);
    expect(found.data[0]!.name).toBe("Task B");
    const paged = listRows(tasks, { limit: 1, offset: 1 }, "tasks");
    expect(paged.total).toBe(2);
    expect(paged.data[0]!.name).toBe("Task B");
  });

  test("memberDiff & serializer tanpa PII", () => {
    expect(memberDiff([HAZ_A], [HAZ_A, HAZ_B])).toEqual({ added: [HAZ_B], removed: [] });
    expect(memberDiff([HAZ_A, HAZ_B], [HAZ_A])).toEqual({ added: [], removed: [HAZ_B] });
    const set = serializeHazardSet(
      setRow("set-x", "Set X", { hazardIds: [HAZ_A], actorEmail: "rahasia@example.test" }),
    );
    expect(set.hazardIds).toEqual([HAZ_A]);
    expect(JSON.stringify(set)).not.toContain("rahasia@example.test");
    const task = serializeTask(
      taskRow("task-x", "Task X", {
        hazardIds: [HAZ_B],
        preLikelihood: 2,
        preSeverity: 3,
        actorName: "Nama rahasia",
      }),
    );
    expect(task.preLikelihood).toBe(2);
    expect(JSON.stringify(task)).not.toContain("Nama rahasia");
  });

  test("pesan 409 E2 menyebut sumber dependensi", () => {
    expect(setInUseMessage(2)).toContain("2 jenis penilaian");
    expect(taskInUseMessage({ assessments: 1, locations: 0 })).toContain("1 penilaian bahaya");
    expect(taskInUseMessage({ assessments: 0, locations: 3 })).toContain("3 tugas lokasi");
    expect(taskInUseMessage({ assessments: 1, locations: 1 })).toContain("dan");
  });
});

/* --------------------------------- P E2 ---------------------------------- */
describe("P — CRUD hazard sets", () => {
  test("E-P3 list → create → get → patch → anggota → delete, audit tepat satu", async () => {
    const created = await req("POST", "/hazid-libraries/hazard-sets", {
      body: { name: "Set baru", description: "Catatan uji", hazardIds: [HAZ_A, HAZ_A] },
    });
    expect(created.status).toBe(201);
    expect(created.json.data.hazardIds).toEqual([HAZ_A]);
    const id = created.json.data.id as string;
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]!.entityType).toBe("hazid_hazard_set");
    expect(state.audits[0]!.action).toBe("create");
    expect(JSON.stringify(state.audits[0])).not.toContain("Catatan uji");

    const list = await req("GET", "/hazid-libraries/hazard-sets?q=baru");
    expect(list.json.data.map((row: Row) => row.id)).toEqual([id]);
    expect((await req("GET", `/hazid-libraries/hazard-sets/${id}`)).json.data.id).toBe(id);

    const patched = await req("PATCH", `/hazid-libraries/hazard-sets/${id}`, {
      body: { name: "Set diubah", hazardIds: [HAZ_B] },
    });
    expect(patched.status).toBe(200);
    expect(patched.json.data.hazardIds).toEqual([HAZ_B]);
    expect(state.audits).toHaveLength(2);

    const members = await req("GET", `/hazid-libraries/hazard-sets/${id}/members`);
    expect(members.status).toBe(200);
    expect(members.json.data.map((row: Row) => row.name)).toEqual(["Putaran mesin"]);
    const added = await req("POST", `/hazid-libraries/hazard-sets/${id}/members`, {
      body: { hazardId: HAZ_A },
    });
    expect(added.status).toBe(200);
    expect(added.json.data.hazardIds).toEqual([HAZ_B, HAZ_A]);
    expect(state.audits).toHaveLength(3);
    expect(state.audits[2]!.action).toBe("update");
    expect(state.audits[2]!.metadata).toEqual({ fields: ["hazardIds"] });

    const duplicate = await req("POST", `/hazid-libraries/hazard-sets/${id}/members`, {
      body: { hazardId: HAZ_A },
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.json.error.code).toBe("already_member");

    const removed = await req("DELETE", `/hazid-libraries/hazard-sets/${id}/members/${HAZ_B}`);
    expect(removed.status).toBe(200);
    expect(removed.json.data.hazardIds).toEqual([HAZ_A]);
    expect(state.audits).toHaveLength(4);
    expect(
      (await req("DELETE", `/hazid-libraries/hazard-sets/${id}/members/${HAZ_B}`)).status,
    ).toBe(404);

    const deleted = await req("DELETE", `/hazid-libraries/hazard-sets/${id}`);
    expect(deleted.status).toBe(200);
    expect(deleted.json.data.deleted).toBe(true);
    expect(state.audits).toHaveLength(5);
    expect((await req("GET", `/hazid-libraries/hazard-sets/${id}`)).status).toBe(404);
  });

  test("E-U1/E-N2: hazardIds asing, hilang, atau terhapus → 400 tanpa audit", async () => {
    const foreign = await req("POST", "/hazid-libraries/hazard-sets", {
      body: { name: "Set asing", hazardIds: [HAZ_OTHER] },
    });
    expect(foreign.status).toBe(400);
    expect(foreign.json.error.code).toBe("invalid_reference");
    const missing = await req("PATCH", `/hazid-libraries/hazard-sets/${SET_A}`, {
      body: { hazardIds: ["ddddddd2-dddd-4ddd-8ddd-ddddddddddd2"] },
    });
    expect(missing.status).toBe(400);
    state.hazards.find((row) => row.id === HAZ_C)!.deletedAt = new Date();
    const deletedRef = await req("POST", "/hazid-libraries/hazard-sets", {
      body: { name: "Set terhapus", hazardIds: [HAZ_C] },
    });
    expect(deletedRef.status).toBe(400);
    expect(state.audits).toHaveLength(0);
  });
});

describe("P — CRUD tasks", () => {
  test("E-P4 create + L/S 1..5 → list → patch → delete soft, audit satu per mutasi", async () => {
    const created = await req("POST", "/hazid-libraries/tasks", {
      body: {
        name: "Task baru",
        description: "Catatan uji",
        hazardIds: [HAZ_A],
        controls: "Gunakan APD",
        preLikelihood: 2,
        preSeverity: 4,
        postLikelihood: 1,
        postSeverity: 3,
      },
    });
    expect(created.status).toBe(201);
    expect(created.json.data.preLikelihood).toBe(2);
    expect(created.json.data.postSeverity).toBe(3);
    const id = created.json.data.id as string;
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]!.entityType).toBe("hazid_task");
    expect(JSON.stringify(state.audits[0])).not.toContain("Gunakan APD");

    const list = await req("GET", "/hazid-libraries/tasks?q=baru");
    expect(list.json.data.map((row: Row) => row.id)).toEqual([id]);
    expect((await req("GET", `/hazid-libraries/tasks/${id}`)).json.data.id).toBe(id);

    const patched = await req("PATCH", `/hazid-libraries/tasks/${id}`, {
      body: { postSeverity: 2 },
    });
    expect(patched.status).toBe(200);
    expect(patched.json.data.postSeverity).toBe(2);
    expect(state.audits).toHaveLength(2);

    const members = await req("GET", `/hazid-libraries/tasks/${id}/members`);
    expect(members.json.data.map((row: Row) => row.name)).toEqual(["Tumpahan bahan kimia"]);
    const added = await req("POST", `/hazid-libraries/tasks/${id}/members`, {
      body: { hazardId: HAZ_B },
    });
    expect(added.status).toBe(200);
    expect(added.json.data.hazardIds).toEqual([HAZ_A, HAZ_B]);
    const removed = await req("DELETE", `/hazid-libraries/tasks/${id}/members/${HAZ_A}`);
    expect(removed.status).toBe(200);
    expect(removed.json.data.hazardIds).toEqual([HAZ_B]);

    const deleted = await req("DELETE", `/hazid-libraries/tasks/${id}`);
    expect(deleted.status).toBe(200);
    const after = await req("GET", "/hazid-libraries/tasks");
    expect(after.json.data.map((row: Row) => row.id)).not.toContain(id);
    expect((await req("GET", `/hazid-libraries/tasks/${id}`)).status).toBe(404);
    expect(state.audits.map((row) => row.action)).toEqual([
      "create",
      "update",
      "update",
      "update",
      "delete",
    ]);
  });

  test("E-N4 skor 6 / L=0 → 400; referensi asing → 400", async () => {
    expect(
      (await req("POST", "/hazid-libraries/tasks", { body: { name: "X", preSeverity: 6 } })).status,
    ).toBe(400);
    expect(
      (await req("POST", "/hazid-libraries/tasks", { body: { name: "X", postLikelihood: 0 } })).status,
    ).toBe(400);
    const foreignHazard = await req("POST", "/hazid-libraries/tasks", {
      body: { name: "X", hazardIds: [HAZ_OTHER] },
    });
    expect(foreignHazard.status).toBe(400);
    expect(foreignHazard.json.error.code).toBe("invalid_reference");
    const foreignDoc = await req("POST", "/hazid-libraries/tasks", {
      body: { name: "X", swpDocumentId: "ddddddd3-dddd-4ddd-8ddd-ddddddddddd3" },
    });
    expect(foreignDoc.status).toBe(400);
    expect(state.audits).toHaveLength(0);
  });
});

/* --------------------------------- N E2 ---------------------------------- */
describe("N — guard, tenant, dependensi E2", () => {
  test("anon 401, non-HSE 403, CSRF salah 403, API-key tulis 403", async () => {
    expect((await req("GET", "/hazid-libraries/hazard-sets", { cookie: null })).status).toBe(401);
    expect((await req("GET", "/hazid-libraries/tasks", { cookie: null })).status).toBe(401);
    expect((await req("GET", "/hazid-libraries/tasks", { cookie: NON_HSE_COOKIE })).status).toBe(403);
    expect(
      (await req("POST", "/hazid-libraries/hazard-sets", {
        body: { name: "Ditolak" },
        origin: "https://jahi.example.test",
      })).status,
    ).toBe(403);
    expect(
      (await req("GET", "/hazid-libraries/hazard-sets", { cookie: null, token: API_TOKEN })).status,
    ).toBe(200);
    expect(
      (await req("POST", "/hazid-libraries/hazard-sets", {
        cookie: null,
        token: API_TOKEN,
        body: { name: "Ditolak" },
      })).status,
    ).toBe(403);
    expect(
      (await req("POST", "/hazid-libraries/tasks", {
        cookie: null,
        token: API_TOKEN,
        body: { name: "Ditolak" },
      })).status,
    ).toBe(403);
    expect(
      (await req("DELETE", `/hazid-libraries/tasks/${TASK_A}`, { cookie: null, token: API_TOKEN })).status,
    ).toBe(403);
    expect(state.audits).toHaveLength(0);
  });

  test("cross-tenant id → 404 (set/tugas/anggota); list hanya tenant sesi", async () => {
    state.sets.push(setRow(SET_OTHER, "Set asing", { tenantId: OTHER_TENANT, hazardIds: [HAZ_OTHER] }));
    state.tasks.push(taskRow(TASK_OTHER, "Task asing", { tenantId: OTHER_TENANT, hazardIds: [HAZ_OTHER] }));
    expect((await req("GET", `/hazid-libraries/hazard-sets/${SET_OTHER}`)).status).toBe(404);
    expect((await req("GET", `/hazid-libraries/tasks/${TASK_OTHER}`)).status).toBe(404);
    expect(
      (await req("PATCH", `/hazid-libraries/hazard-sets/${SET_OTHER}`, { body: { name: "X" } })).status,
    ).toBe(404);
    expect((await req("DELETE", `/hazid-libraries/tasks/${TASK_OTHER}`)).status).toBe(404);
    expect(
      (await req("POST", `/hazid-libraries/hazard-sets/${SET_OTHER}/members`, {
        body: { hazardId: HAZ_A },
      })).status,
    ).toBe(404);
    expect(
      (await req("GET", `/hazid-libraries/tasks/${TASK_OTHER}/members`)).status,
    ).toBe(404);
    const sets = await req("GET", "/hazid-libraries/hazard-sets");
    const tasks = await req("GET", "/hazid-libraries/tasks");
    expect(sets.json.data.map((row: Row) => row.id)).not.toContain(SET_OTHER);
    expect(tasks.json.data.map((row: Row) => row.id)).not.toContain(TASK_OTHER);
    expect(gucTenants.length).toBeGreaterThan(0);
    expect(gucTenants.every((tenant) => tenant === TENANT)).toBe(true);
  });

  test("D33-13 A: set dipakai jenis penilaian → 409, tugas dipakai assessment/lokasi → 409", async () => {
    state.assessmentTypes.push({
      id: ASTYPE,
      tenantId: TENANT,
      name: "Jenis aktif",
      defaultHazardSetId: SET_A,
      deletedAt: null,
    });
    const blockedSet = await req("DELETE", `/hazid-libraries/hazard-sets/${SET_A}`);
    expect(blockedSet.status).toBe(409);
    expect(blockedSet.json.error.code).toBe("hazard_set_in_use");
    expect(blockedSet.json.error.message).toContain("1 jenis penilaian");

    state.assessmentTasks.push({ id: ASTASK, tenantId: TENANT, taskId: TASK_A });
    const blockedTask = await req("DELETE", `/hazid-libraries/tasks/${TASK_A}`);
    expect(blockedTask.status).toBe(409);
    expect(blockedTask.json.error.code).toBe("task_in_use");
    expect(blockedTask.json.error.message).toContain("1 penilaian bahaya");

    state.locationTasks.push({ id: LOCTASK, tenantId: TENANT, taskId: TASK_A });
    const both = await req("DELETE", `/hazid-libraries/tasks/${TASK_A}`);
    expect(both.json.error.message).toContain("dan");

    const freeSet = await req("POST", "/hazid-libraries/hazard-sets", { body: { name: "Set bebas" } });
    expect((await req("DELETE", `/hazid-libraries/hazard-sets/${freeSet.json.data.id}`)).status).toBe(200);
    const freeTask = await req("POST", "/hazid-libraries/tasks", { body: { name: "Task bebas" } });
    expect((await req("DELETE", `/hazid-libraries/tasks/${freeTask.json.data.id}`)).status).toBe(200);
    expect(state.audits.map((row) => row.action)).toEqual(["create", "delete", "create", "delete"]);
  });

  test("id bukan uuid & body asing → 400", async () => {
    expect((await req("GET", "/hazid-libraries/hazard-sets/bukan-uuid")).status).toBe(400);
    expect((await req("GET", "/hazid-libraries/tasks/bukan-uuid")).status).toBe(400);
    expect(
      (await req("POST", "/hazid-libraries/tasks", {
        body: { name: "X", tenantId: OTHER_TENANT },
      })).status,
    ).toBe(400);
    expect(state.audits).toHaveLength(0);
  });
});

/* --------------------------------- U E3 ---------------------------------- */
describe("U — kontrak murni E3", () => {
  test("body strict E3: field server-managed, patch kosong, style asing ditolak", () => {
    for (const field of ["tenantId", "id", "createdAt", "updatedAt", "deletedAt"]) {
      expect(
        assessmentTypeCreateBody.safeParse({ name: "X", [field]: TENANT }).success,
      ).toBe(false);
      expect(assessmentTypePatchBody.safeParse({ [field]: TENANT }).success).toBe(false);
    }
    expect(assessmentTypePatchBody.safeParse({}).success).toBe(false);
    expect(
      assessmentTypeCreateBody.safeParse({
        name: "Jenis baru",
        style: "hazard_based",
        hasPPE: false,
      }).success,
    ).toBe(true);
    expect(assessmentTypeCreateBody.safeParse({ name: "X", style: "asal" }).success).toBe(false);
    expect(assessmentTypeCreateBody.safeParse({ name: "X", hasPPE: "iya" }).success).toBe(false);
  });

  test("listRows E3: q + style, urut nama, halaman; serializer tanpa PII", () => {
    // Route selalu mem-filter tenant dulu; U test memakai baris tenant yang sama.
    const own = state.assessmentTypes.filter((row) => row.tenantId === TENANT);
    const all = listRows(own, { limit: 50, offset: 0 }, "assessment-types");
    expect(all.total).toBe(2); // jenis tenant lain tidak ikut
    expect(all.data.map((row) => row.name)).toEqual(["Kerja ketinggian", "Uji gas"]);
    const filtered = listRows(
      own,
      { q: "gas", style: "hazard_based", limit: 50, offset: 0 },
      "assessment-types",
    );
    expect(filtered.total).toBe(1);
    expect(filtered.data[0]!.name).toBe("Uji gas");
    const paged = listRows(own, { limit: 1, offset: 1 }, "assessment-types");
    expect(paged.total).toBe(2);
    expect(paged.data[0]!.name).toBe("Uji gas");

    const serialized = serializeAssessmentType(
      assessmentTypeRow("x", "Jenis X", { actorEmail: "rahasia@example.test" }),
    );
    expect(serialized.style).toBe("task_based");
    expect(serialized.hasPPE).toBe(true);
    expect(JSON.stringify(serialized)).not.toContain("rahasia@example.test");
    expect(assessmentTypeInUseMessage(2)).toContain("2 penilaian bahaya");
  });
});

/* --------------------------------- P E3 ---------------------------------- */
describe("P — CRUD assessment types", () => {
  test("E-P5 list → create → get → patch → delete; duplikat 409; audit tepat satu", async () => {
    const empty = await req("GET", "/hazid-libraries/assessment-types");
    expect(empty.status).toBe(200);
    expect(empty.json.total).toBe(2);
    expect(empty.json.data.map((row: Row) => row.id)).not.toContain(ASSESS_TYPE_OTHER);

    const created = await req("POST", "/hazid-libraries/assessment-types", {
      body: {
        name: "Pemeriksaan baru",
        description: "Catatan rahasia uji",
        style: "hazard_based",
        hasPPE: false,
        hasQuestions: true,
        hasRiskRatings: false,
        defaultHazardSetId: SET_A,
      },
    });
    expect(created.status).toBe(201);
    expect(created.json.data.style).toBe("hazard_based");
    expect(created.json.data.hasPPE).toBe(false);
    expect(created.json.data.hasRiskRatings).toBe(false);
    expect(created.json.data.defaultHazardSetId).toBe(SET_A);
    const id = created.json.data.id as string;
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]!.entityType).toBe("hazid_assessment_type");
    expect(state.audits[0]!.action).toBe("create");
    expect(JSON.stringify(state.audits[0])).not.toContain("Catatan rahasia uji");

    const duplicate = await req("POST", "/hazid-libraries/assessment-types", {
      body: { name: "Pemeriksaan baru" },
    });
    expect(duplicate.status).toBe(409);
    expect(duplicate.json.error.code).toBe("duplicate_name");
    expect(state.audits).toHaveLength(1);

    const list = await req("GET", "/hazid-libraries/assessment-types?q=baru");
    expect(list.json.data.map((row: Row) => row.id)).toEqual([id]);
    const detail = await req("GET", `/hazid-libraries/assessment-types/${id}`);
    expect(detail.status).toBe(200);
    expect(detail.json.data.id).toBe(id);

    const patched = await req("PATCH", `/hazid-libraries/assessment-types/${id}`, {
      body: { name: "Pemeriksaan diubah", hasPPE: true, defaultHazardSetId: null },
    });
    expect(patched.status).toBe(200);
    expect(patched.json.data.name).toBe("Pemeriksaan diubah");
    expect(patched.json.data.hasPPE).toBe(true);
    expect(patched.json.data.defaultHazardSetId).toBeNull();
    expect(state.audits).toHaveLength(2);
    expect(state.audits[1]!.action).toBe("update");

    const duplicatePatch = await req("PATCH", `/hazid-libraries/assessment-types/${id}`, {
      body: { name: "Uji gas" },
    });
    expect(duplicatePatch.status).toBe(409);
    expect(state.audits).toHaveLength(2);

    const deleted = await req("DELETE", `/hazid-libraries/assessment-types/${id}`);
    expect(deleted.status).toBe(200);
    expect(deleted.json.data.deleted).toBe(true);
    expect(state.audits).toHaveLength(3);
    expect(state.audits.map((row) => row.action)).toEqual(["create", "update", "delete"]);
    expect((await req("GET", `/hazid-libraries/assessment-types/${id}`)).status).toBe(404);
  });
});

/* --------------------------------- N E3 ---------------------------------- */
describe("N — guard, tenant, dependensi E3", () => {
  test("anon 401, non-HSE 403, CSRF 403, API-key tanpa manage → tulis 403", async () => {
    expect(
      (await req("GET", "/hazid-libraries/assessment-types", { cookie: null })).status,
    ).toBe(401);
    expect(
      (await req("GET", "/hazid-libraries/assessment-types", { cookie: NON_HSE_COOKIE })).status,
    ).toBe(403);
    expect(
      (await req("POST", "/hazid-libraries/assessment-types", {
        body: { name: "Ditolak" },
        origin: "https://jahi.example.test",
      })).status,
    ).toBe(403);
    expect(
      (await req("GET", "/hazid-libraries/assessment-types", { cookie: null, token: API_TOKEN }))
        .status,
    ).toBe(200);
    expect(
      (await req("POST", "/hazid-libraries/assessment-types", {
        cookie: null,
        token: API_TOKEN,
        body: { name: "Ditolak" },
      })).status,
    ).toBe(403);
    expect(
      (await req("PATCH", `/hazid-libraries/assessment-types/${ASSESS_TYPE_A}`, {
        cookie: null,
        token: API_TOKEN,
        body: { name: "Ditolak" },
      })).status,
    ).toBe(403);
    expect(
      (await req("DELETE", `/hazid-libraries/assessment-types/${ASSESS_TYPE_A}`, {
        cookie: null,
        token: API_TOKEN,
      })).status,
    ).toBe(403);
    expect(state.audits).toHaveLength(0);
  });

  test("cross-tenant id → 404; list hanya tenant sesi + GUC tenant; ref asing → 400", async () => {
    expect((await req("GET", `/hazid-libraries/assessment-types/${ASSESS_TYPE_OTHER}`)).status).toBe(
      404,
    );
    expect(
      (await req("PATCH", `/hazid-libraries/assessment-types/${ASSESS_TYPE_OTHER}`, {
        body: { name: "X" },
      })).status,
    ).toBe(404);
    expect(
      (await req("DELETE", `/hazid-libraries/assessment-types/${ASSESS_TYPE_OTHER}`)).status,
    ).toBe(404);

    const list = await req("GET", "/hazid-libraries/assessment-types");
    expect(list.json.data.map((row: Row) => row.id)).not.toContain(ASSESS_TYPE_OTHER);
    expect(gucTenants.length).toBeGreaterThan(0);
    expect(gucTenants.every((tenant) => tenant === TENANT)).toBe(true);

    state.sets.push(
      setRow(SET_OTHER, "Set asing", { tenantId: OTHER_TENANT, hazardIds: [] }),
    );
    const missing = await req("POST", "/hazid-libraries/assessment-types", {
      body: { name: "X", defaultHazardSetId: "ddddddd4-dddd-4ddd-8ddd-ddddddddddd4" },
    });
    expect(missing.status).toBe(400);
    expect(missing.json.error.code).toBe("invalid_reference");
    const foreign = await req("POST", "/hazid-libraries/assessment-types", {
      body: { name: "X", defaultHazardSetId: SET_OTHER },
    });
    expect(foreign.status).toBe(400);
    expect(state.audits).toHaveLength(0);
  });

  test("D33-13 A: jenis dipakai assessment aktif → 409; setelah dihapus → 200", async () => {
    state.assessments.push({
      id: ASSESSMENT_A,
      tenantId: TENANT,
      assessmentTypeId: ASSESS_TYPE_A,
      deletedAt: null,
    });
    const blocked = await req("DELETE", `/hazid-libraries/assessment-types/${ASSESS_TYPE_A}`);
    expect(blocked.status).toBe(409);
    expect(blocked.json.error.code).toBe("assessment_type_in_use");
    expect(blocked.json.error.message).toContain("1 penilaian bahaya");
    expect(state.assessmentTypes.find((row) => row.id === ASSESS_TYPE_A)!.deletedAt).toBeNull();
    expect(state.audits).toHaveLength(0);

    state.assessments.find((row) => row.id === ASSESSMENT_A)!.deletedAt = new Date();
    const freed = await req("DELETE", `/hazid-libraries/assessment-types/${ASSESS_TYPE_A}`);
    expect(freed.status).toBe(200);
    expect(state.audits).toHaveLength(1);
    expect((await req("GET", `/hazid-libraries/assessment-types/${ASSESS_TYPE_A}`)).status).toBe(404);
  });

  test("id bukan uuid & body asing → 400", async () => {
    expect((await req("GET", "/hazid-libraries/assessment-types/bukan-uuid")).status).toBe(400);
    expect(
      (await req("POST", "/hazid-libraries/assessment-types", {
        body: { name: "X", tenantId: OTHER_TENANT },
      })).status,
    ).toBe(400);
    expect(state.audits).toHaveLength(0);
  });
});
