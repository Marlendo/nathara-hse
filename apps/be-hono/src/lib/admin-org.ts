/**
 * SA-HSE-0029 §6 — logika halaman Organisasi + Karyawan (admin A1).
 *
 * Aturan keras:
 * - Semua baca/tulis `tenant_users` + `audit_log` memakai `getAdminDb()`
 *   (BYPASSRLS) dengan PREDIKAT EKSPLISIT `tenant_id = :tenantId` dari URL
 *   yang sudah divalidasi UUID (§6.7). Karena RLS di-bypass, predikat inilah
 *   isolasinya; member SELALU dicari `(tenant_id, id)`.
 * - Keanggotaan TIDAK pernah memberi role A1: tidak ada kolom role di
 *   `tenant_users`; hak A1 tetap 100% klaim JWT SSO (`requirePrincipal`).
 * - Audit tanpa PII: metadata allowlist §6.6 saja (tanpa email/nama/sub).
 *   Summary generik tanpa nilai pengguna.
 * - `SUPERADMIN_DATABASE_URL` kosong → pemanggil menjawab 503
 *   `admin_db_unavailable` (fail-closed; TIDAK fallback diam-diam ke getDb).
 * - Single-org (D-ORG-2): tenant kedua → 409 `tenant_exists`; slug immutable
 *   (D-ORG-3, strict body menolaknya); arsip dengan anggota aktif → 409
 *   (D-ORG-4). Tambah anggota manual = `active` langsung (D-ORG-1 = A);
 *   keanggotaan manual-only SA-HSE-0031 — login tidak membuat `tenant_users`.
 */
import { randomUUID } from "node:crypto";
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  isNotNull,
  isNull,
  or,
  type SQL,
} from "drizzle-orm";
import {
  auditLog as auditLogTable,
  roleAssignments as roleAssignmentsTable,
  roles as rolesTable,
  tenantUsers as tenantUsersTable,
  tenants as tenantsTable,
  users as usersTable,
} from "@beaconhs/db/schema";
import { auditReject } from "./audit";
import { resolveEmployeeName } from "./employee-display";
import { SLUG_RE, type DerivedStatus, type MemberStatus, type PatchTenantBody } from "../schemas/admin-org";

// Jembatan tipe (pola `principal.ts`): schema workspace
// drizzle 0.45.2 vs BE 0.45.4 — objek runtime kompatibel patch-level.
const tenants = tenantsTable as any;
const tenantUsers = tenantUsersTable as any;
const users = usersTable as any;
const roleAssignments = roleAssignmentsTable as any;
const roles = rolesTable as any;
const auditLog = auditLogTable as any;

export class AdminOrgError extends Error {
  status: number;
  code: string;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export type AdminActor = { userId: string; name: string };

/** 503 fail-closed bila kredensial admin DB tidak tersedia (N15). */
export function adminDbAvailable(): boolean {
  return Boolean(process.env.SUPERADMIN_DATABASE_URL?.trim());
}

function notFound(message = "Data tidak ditemukan."): AdminOrgError {
  return new AdminOrgError(404, "not_found", message);
}

function invalidRequest(message: string, details?: unknown): AdminOrgError {
  return new AdminOrgError(400, "invalid_request", message, details);
}

function isUniqueViolation(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === "23505";
}

/* ------------------------------ pure helpers ------------------------------ */

/** "Nathara HSE" → "nathara-hse"; kosong setelah normalisasi → "" (pemanggil 400). */
export function slugifyName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/g, "");
}

/** Slug eksplisit divalidasi regex; default diturunkan dari nama (U2). */
export function resolveSlug(name: string, slug?: string): string {
  const candidate = (slug ?? slugifyName(name)).trim();
  if (candidate.length < 3 || candidate.length > 63 || !SLUG_RE.test(candidate)) {
    throw invalidRequest("Slug organisasi tidak valid.", { issues: ["slug"] });
  }
  return candidate;
}

/** Label turunan §5.1: `removed_at` menang atas status mentah (U1). */
export function derivedStatus(
  row: { status: string; removedAt?: unknown } | null,
): DerivedStatus {
  if (!row) return "none";
  if (row.removedAt) return "removed";
  if (row.status === "active" || row.status === "invited" || row.status === "suspended") {
    return row.status;
  }
  return "none";
}

/** Escape LIKE: `%`/`_`/`\` dari input tidak menjadi wildcard (N13). */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

/** `limit` default 25 clamp 1..100; `offset` default 0, negatif → 0 (U4). */
export function clampPagination(limitRaw?: string | null, offsetRaw?: string | null) {
  const parsedLimit = Number.parseInt(limitRaw ?? "", 10);
  const limit = Number.isFinite(parsedLimit)
    ? Math.min(100, Math.max(1, parsedLimit))
    : 25;
  const parsedOffset = Number.parseInt(offsetRaw ?? "", 10);
  const offset = Number.isFinite(parsedOffset) ? Math.max(0, parsedOffset) : 0;
  return { limit, offset };
}

function timeOf(value: unknown): number {
  const t = value instanceof Date ? value.getTime() : new Date(String(value)).getTime();
  return Number.isNaN(t) ? 0 : t;
}

/** Kondisi SQL label turunan untuk filter daftar (paritas dengan `derivedStatus`). */
function derivedWhere(status: DerivedStatus): SQL | undefined {
  switch (status) {
    case "active":
      return and(eq(tenantUsers.status, "active"), isNull(tenantUsers.removedAt));
    case "invited":
      return and(eq(tenantUsers.status, "invited"), isNull(tenantUsers.removedAt));
    case "suspended":
      return and(eq(tenantUsers.status, "suspended"), isNull(tenantUsers.removedAt));
    case "removed":
      return isNotNull(tenantUsers.removedAt);
    case "none":
      return isNull(tenantUsers.id);
    default:
      return undefined;
  }
}

function matchesQ(q: string, name: unknown, email: unknown): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  return (
    String(name ?? "").toLowerCase().includes(needle) ||
    String(email ?? "").toLowerCase().includes(needle)
  );
}

/* --------------------------------- shapes --------------------------------- */

export type TenantShape = {
  id: string;
  slug: string;
  name: string;
  status: string;
  createdAt: unknown;
  updatedAt: unknown;
  memberCount: number;
  activeMemberCount: number;
};

export type MemberShape = {
  tenantUserId: string;
  userId: string;
  name: string;
  email: string;
  status: string;
  joinedAt: unknown;
  invitedAt: unknown;
  removedAt: unknown;
  createdAt: unknown;
};

function memberShape(row: {
  tenantUserId: unknown;
  userId: unknown;
  name: unknown;
  email: unknown;
  status: unknown;
  joinedAt: unknown;
  invitedAt: unknown;
  removedAt: unknown;
  createdAt: unknown;
}): MemberShape {
  return {
    tenantUserId: String(row.tenantUserId),
    userId: String(row.userId),
    name: String(row.name ?? ""),
    email: String(row.email ?? ""),
    status: String(row.status),
    joinedAt: row.joinedAt ?? null,
    invitedAt: row.invitedAt ?? null,
    removedAt: row.removedAt ?? null,
    createdAt: row.createdAt ?? null,
  };
}

async function memberCounts(db: any, tenantId: string) {
  const rows = await db
    .select({
      status: tenantUsers.status,
      removedAt: tenantUsers.removedAt,
    })
    .from(tenantUsers)
    .where(eq(tenantUsers.tenantId, tenantId));
  let memberCount = 0;
  let activeMemberCount = 0;
  for (const row of rows as any[]) {
    if (!row.removedAt) {
      memberCount += 1;
      if (row.status === "active") activeMemberCount += 1;
    }
  }
  return { memberCount, activeMemberCount };
}

function tenantShape(row: any, counts: { memberCount: number; activeMemberCount: number }): TenantShape {
  return {
    id: String(row.id),
    slug: String(row.slug),
    name: String(row.name),
    status: String(row.status),
    createdAt: row.createdAt ?? null,
    updatedAt: row.updatedAt ?? null,
    memberCount: counts.memberCount,
    activeMemberCount: counts.activeMemberCount,
  };
}

async function insertAudit(
  tx: any,
  input: {
    tenantId: string;
    actorUserId: string;
    entityType: string;
    entityId: string;
    action: string;
    summary: string;
    metadata: Record<string, unknown>;
  },
) {
  await tx.insert(auditLog).values({
    tenantId: input.tenantId,
    actorUserId: input.actorUserId,
    entityType: input.entityType,
    entityId: input.entityId,
    action: input.action,
    summary: input.summary,
    metadata: input.metadata,
  });
}

async function getTenantRow(db: any, tenantId: string) {
  const [row] = await db
    .select({
      id: tenants.id,
      slug: tenants.slug,
      name: tenants.name,
      status: tenants.status,
      createdAt: tenants.createdAt,
      updatedAt: tenants.updatedAt,
    })
    .from(tenants)
    .where(eq(tenants.id, tenantId))
    .limit(1);
  return row ?? null;
}

/* ------------------------------ E1: karyawan ------------------------------ */

export async function listEmployees(
  db: any,
  input: {
    q: string;
    status: DerivedStatus | null;
    tenantIdParam: string | null;
    limit: number;
    offset: number;
  },
) {
  // Resolusi tenant default fail-closed (U3): 0 → null; tepat 1 → id itu;
  // >1 tanpa param → 400 `tenant_required`.
  const allTenants = await db
    .select({ id: tenants.id, name: tenants.name })
    .from(tenants);
  let tenantId: string | null = input.tenantIdParam;
  if (!tenantId) {
    if (allTenants.length === 1) tenantId = String(allTenants[0]!.id);
    else if (allTenants.length > 1) {
      throw invalidRequest("Pilih organisasi terlebih dahulu.", {
        reason: "tenant_required",
      });
    }
  }
  const tenantName = tenantId
    ? String((allTenants as any[]).find((t) => String(t.id) === tenantId)?.name ?? "")
    : "";

  const joinCond = tenantId
    ? and(eq(tenantUsers.userId, users.id), eq(tenantUsers.tenantId, tenantId))
    : eq(tenantUsers.userId, users.id);
  const filters: SQL[] = [];
  if (input.q.trim()) {
    const pattern = `%${escapeLike(input.q.trim().slice(0, 200))}%`;
    filters.push(
      or(ilike(users.name, pattern), ilike(users.email, pattern)) as SQL,
    );
  }
  // Tenant JANGAN difilter di WHERE: predikat `tenant_users.tenant_id = x`
  // menolak baris LEFT JOIN non-anggota (tenant_id NULL) dan menetralisir
  // join — karyawan "Belum anggota" hilang dan status=none tak satisfiable.
  // Tenant sudah ditegakkan di ON-clause joinCond di atas + re-filter JS
  // berbasis tuTenantId di bawah (§5.1/§6.2).
  if (input.status) {
    const dw = derivedWhere(input.status);
    if (dw) filters.push(dw);
  }

  // LEFT JOIN user → tenant_users (tenant terpilih) → tenants (§5.1/§6.2).
  // Proyeksi allowlist: TANPA supabase_sub/isSuperAdmin/sesi/token (U6).
  const rows = await db
    .select({
      userId: users.id,
      name: users.name,
      email: users.email,
      isSuperAdmin: users.isSuperAdmin,
      firstSeenAt: users.createdAt,
      tuId: tenantUsers.id,
      tuTenantId: tenantUsers.tenantId,
      tuStatus: tenantUsers.status,
      displayName: tenantUsers.displayName,
      joinedAt: tenantUsers.joinedAt,
      invitedAt: tenantUsers.invitedAt,
      removedAt: tenantUsers.removedAt,
    })
    .from(users)
    .leftJoin(tenantUsers, joinCond)
    .leftJoin(tenants, eq(tenants.id, tenantUsers.tenantId))
    .where(filters.length ? and(...filters) : undefined)
    .orderBy(desc(users.createdAt), asc(users.id));

  // Peran DISPLAY dari penugasan peran keanggotaan yang sudah ada
  // (`role_assignments` → `roles.key`); TANPA kolom baru/migrasi dan TANPA
  // implikasi otorisasi (hak A1 tetap 100% klaim JWT SSO).
  const roleRows = tenantId
    ? ((await db
        .select({ tenantUserId: roleAssignments.tenantUserId, roleKey: roles.key })
        .from(roleAssignments)
        .innerJoin(roles, eq(roles.id, roleAssignments.roleId))
        .where(eq(roleAssignments.tenantId, tenantId))) as any[])
    : [];
  const roleByTenantUser = new Map<string, string>();
  for (const item of roleRows.sort((a, b) => {
    const aAdmin = /admin/i.test(String(a.roleKey ?? "")) ? 0 : 1;
    const bAdmin = /admin/i.test(String(b.roleKey ?? "")) ? 0 : 1;
    return aAdmin - bAdmin || String(a.roleKey ?? "").localeCompare(String(b.roleKey ?? ""));
  })) {
    const id = String(item.tenantUserId);
    const key = String(item.roleKey ?? "").trim();
    if (key && !roleByTenantUser.has(id)) roleByTenantUser.set(id, key);
  }

  // Filter turunan + pencarian diterapkan ulang di JS dengan predikat
  // eksplisit (idempoten terhadap filter SQL) agar semantik label §5.1 persis.
  const filtered = (rows as any[]).filter((row) => {
    if (!matchesQ(input.q, row.name, row.email)) return false;
    const member =
      row.tuId && (!tenantId || String(row.tuTenantId) === tenantId)
        ? { status: String(row.tuStatus), removedAt: row.removedAt }
        : null;
    if (input.status && derivedStatus(member) !== input.status) return false;
    return true;
  });

  const page = filtered.slice(input.offset, input.offset + input.limit);
  return {
    data: page.map((row) => {
      const hasMember =
        row.tuId && (!tenantId || String(row.tuTenantId) === tenantId);
      const assignedRole = hasMember ? roleByTenantUser.get(String(row.tuId)) : null;
      return {
        userId: String(row.userId),
        name: resolveEmployeeName(row.name, row.email, row.displayName),
        email: String(row.email ?? ""),
        role: assignedRole ?? (row.isSuperAdmin ? "admin" : null),
        firstSeenAt: row.firstSeenAt ?? null,
        membership: hasMember
          ? {
              tenantUserId: String(row.tuId),
              tenantId: String(row.tuTenantId),
              tenantName: tenantName || null,
              status: String(row.tuStatus),
              joinedAt: row.joinedAt ?? null,
              invitedAt: row.invitedAt ?? null,
              removedAt: row.removedAt ?? null,
            }
          : null,
      };
    }),
    total: filtered.length,
    limit: input.limit,
    offset: input.offset,
    tenantId,
  };
}

/* ----------------------------- E2–E4: tenant ------------------------------ */

export async function listTenants(db: any): Promise<{ data: TenantShape[]; total: number }> {
  const rows = await db
    .select({
      id: tenants.id,
      slug: tenants.slug,
      name: tenants.name,
      status: tenants.status,
      createdAt: tenants.createdAt,
      updatedAt: tenants.updatedAt,
    })
    .from(tenants)
    .orderBy(asc(tenants.createdAt), asc(tenants.id));
  const data: TenantShape[] = [];
  for (const row of rows as any[]) {
    data.push(tenantShape(row, await memberCounts(db, String(row.id))));
  }
  return { data, total: data.length };
}

export async function createTenant(
  db: any,
  actor: AdminActor,
  body: { name: string; slug?: string; addSelf?: boolean },
): Promise<TenantShape> {
  const slug = resolveSlug(body.name, body.slug);
  const addSelf = body.addSelf !== false;
  const tenantId = randomUUID();
  let created: any = null;
  try {
    await db.transaction(async (tx: any) => {
      const existing = await tx.select({ id: tenants.id }).from(tenants).limit(2);
      if ((existing as any[]).length > 0) {
        throw new AdminOrgError(409, "tenant_exists", "Organisasi sudah ada. HSE hanya mendukung satu organisasi.");
      }
      const slugRows = await tx
        .select({ id: tenants.id })
        .from(tenants)
        .where(eq(tenants.slug, slug))
        .limit(1);
      if ((slugRows as any[]).length > 0) {
        throw new AdminOrgError(409, "slug_taken", "Slug organisasi sudah dipakai.");
      }
      const [row] = await tx
        .insert(tenants)
        .values({ id: tenantId, slug, name: body.name, status: "active" })
        .returning();
      created = row;

      let selfMembership = false;
      if (addSelf) {
        const [inserted] = await tx
          .insert(tenantUsers)
          .values({
            id: randomUUID(),
            tenantId,
            userId: actor.userId,
            displayName: actor.name?.trim() ? actor.name.trim().slice(0, 200) : null,
            status: "active",
            joinedAt: new Date(),
          })
          .onConflictDoNothing({
            target: [tenantUsers.tenantId, tenantUsers.userId],
          })
          .returning({ id: tenantUsers.id });
        if (inserted) {
          selfMembership = true;
          await insertAudit(tx, {
            tenantId,
            actorUserId: actor.userId,
            entityType: "tenant_user",
            entityId: String(inserted.id),
            action: "tenant.member.added",
            summary: "Tenant member added",
            metadata: {
              tenantId,
              tenantUserId: String(inserted.id),
              userId: actor.userId,
              status: "active",
            },
          });
        }
      }
      await insertAudit(tx, {
        tenantId,
        actorUserId: actor.userId,
        entityType: "tenant",
        entityId: tenantId,
        action: "tenant.created",
        summary: "Tenant created",
        metadata: { source: "admin_page", selfMembership },
      });
    });
  } catch (err) {
    if (err instanceof AdminOrgError) throw err;
    if (isUniqueViolation(err)) {
      throw new AdminOrgError(409, "slug_taken", "Slug organisasi sudah dipakai.");
    }
    throw err;
  }
  return tenantShape(created, await memberCounts(db, tenantId));
}

export async function patchTenant(
  db: any,
  actor: AdminActor,
  tenantId: string,
  body: PatchTenantBody,
): Promise<TenantShape> {
  let updated: any = null;
  await db.transaction(async (tx: any) => {
    const current = await getTenantRow(tx, tenantId);
    if (!current) throw notFound("Organisasi tidak ditemukan.");
    if (body.status === "archived" && current.status !== "archived") {
      const counts = await memberCounts(tx, tenantId);
      if (counts.activeMemberCount > 0) {
        throw new AdminOrgError(
          409,
          "tenant_has_active_members",
          "Organisasi masih memiliki anggota aktif dan tidak bisa diarsipkan.",
        );
      }
    }
    const values: Record<string, unknown> = { updatedAt: new Date() };
    if (body.name !== undefined) values.name = body.name;
    if (body.status !== undefined) values.status = body.status;
    const [row] = await tx
      .update(tenants)
      .set(values)
      .where(eq(tenants.id, tenantId))
      .returning();
    updated = row;
    await insertAudit(tx, {
      tenantId,
      actorUserId: actor.userId,
      entityType: "tenant",
      entityId: tenantId,
      action: "tenant.updated",
      summary: "Tenant updated",
      metadata: {
        statusFrom: String(current.status),
        statusTo: String(row?.status ?? current.status),
        nameChanged: body.name !== undefined && body.name !== String(current.name),
      },
    });
  });
  return tenantShape(updated, await memberCounts(db, tenantId));
}

/* ----------------------------- E5–E8: anggota ----------------------------- */

const memberSelect = {
  tenantId: tenantUsers.tenantId,
  tenantUserId: tenantUsers.id,
  userId: tenantUsers.userId,
  status: tenantUsers.status,
  joinedAt: tenantUsers.joinedAt,
  invitedAt: tenantUsers.invitedAt,
  removedAt: tenantUsers.removedAt,
  createdAt: tenantUsers.createdAt,
  name: users.name,
  email: users.email,
};

export async function listMembers(
  db: any,
  tenantId: string,
  input: { q: string; status: DerivedStatus | null; limit: number; offset: number },
) {
  const tenant = await getTenantRow(db, tenantId);
  if (!tenant) throw notFound("Organisasi tidak ditemukan.");

  const filters: SQL[] = [eq(tenantUsers.tenantId, tenantId) as SQL];
  if (input.q.trim()) {
    const pattern = `%${escapeLike(input.q.trim().slice(0, 200))}%`;
    filters.push(or(ilike(users.name, pattern), ilike(users.email, pattern)) as SQL);
  }
  if (input.status) {
    const dw = derivedWhere(input.status);
    if (dw) filters.push(dw);
  }
  const rows = await db
    .select(memberSelect)
    .from(tenantUsers)
    .innerJoin(users, eq(users.id, tenantUsers.userId))
    .where(and(...filters))
    .orderBy(desc(tenantUsers.createdAt), asc(tenantUsers.id));

  const filtered = (rows as any[])
    .filter((row) => String(row.tenantId) === tenantId)
    .filter((row) => matchesQ(input.q, row.name, row.email))
    .filter(
      (row) =>
        !input.status ||
        derivedStatus({ status: String(row.status), removedAt: row.removedAt }) ===
          input.status,
    )
    .sort((a, b) => {
      const byTime = timeOf(b.createdAt) - timeOf(a.createdAt);
      if (byTime !== 0) return byTime;
      return String(a.tenantUserId).localeCompare(String(b.tenantUserId));
    });

  return {
    data: filtered
      .slice(input.offset, input.offset + input.limit)
      .map((row) => memberShape(row)),
    total: filtered.length,
    limit: input.limit,
    offset: input.offset,
  };
}

async function getMemberRow(tx: any, tenantId: string, memberId: string) {
  const [row] = await tx
    .select({
      id: tenantUsers.id,
      tenantId: tenantUsers.tenantId,
      userId: tenantUsers.userId,
      status: tenantUsers.status,
      joinedAt: tenantUsers.joinedAt,
      invitedAt: tenantUsers.invitedAt,
      removedAt: tenantUsers.removedAt,
      createdAt: tenantUsers.createdAt,
    })
    .from(tenantUsers)
    .where(
      and(
        eq(tenantUsers.tenantId, tenantId),
        eq(tenantUsers.id, memberId),
      ),
    )
    .limit(1);
  return row ?? null;
}

async function getUserBasic(db: any, userId: string) {
  const [row] = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row ?? null;
}

export async function addMember(
  db: any,
  actor: AdminActor,
  tenantId: string,
  body: { userId: string; status?: MemberStatus },
): Promise<MemberShape> {
  const status: MemberStatus = body.status ?? "active";
  const memberId = randomUUID();
  let created: any = null;
  let userRow: any = null;
  try {
    await db.transaction(async (tx: any) => {
      const tenant = await getTenantRow(tx, tenantId);
      if (!tenant) throw notFound("Organisasi tidak ditemukan.");
      userRow = await getUserBasic(tx, body.userId);
      if (!userRow) throw notFound("Pengguna tidak ditemukan.");
      const [existing] = await tx
        .select({
          id: tenantUsers.id,
          removedAt: tenantUsers.removedAt,
        })
        .from(tenantUsers)
        .where(
          and(
            eq(tenantUsers.tenantId, tenantId),
            eq(tenantUsers.userId, body.userId),
          ),
        )
        .limit(1);
      if (existing) {
        if (existing.removedAt) {
          throw new AdminOrgError(
            409,
            "membership_removed",
            "Pengguna sudah pernah dikeluarkan. Aktifkan kembali lewat ubah status anggota.",
          );
        }
        throw new AdminOrgError(409, "membership_exists", "Pengguna sudah menjadi anggota organisasi ini.");
      }
      const now = new Date();
      const [row] = await tx
        .insert(tenantUsers)
        .values({
          id: memberId,
          tenantId,
          userId: body.userId,
          displayName: String(userRow.name ?? "").trim()
            ? String(userRow.name).trim().slice(0, 200)
            : null,
          status,
          joinedAt: status === "active" ? now : null,
          invitedAt: status === "invited" ? now : null,
          invitedBy: status === "invited" ? actor.userId : null,
        })
        .returning();
      created = row;
      await insertAudit(tx, {
        tenantId,
        actorUserId: actor.userId,
        entityType: "tenant_user",
        entityId: memberId,
        action: "tenant.member.added",
        summary: "Tenant member added",
        metadata: { tenantId, tenantUserId: memberId, userId: body.userId, status },
      });
    });
  } catch (err) {
    if (err instanceof AdminOrgError) throw err;
    if (isUniqueViolation(err)) {
      throw new AdminOrgError(409, "membership_exists", "Pengguna sudah menjadi anggota organisasi ini.");
    }
    throw err;
  }
  return memberShape({
    tenantUserId: created.id,
    userId: created.userId,
    name: userRow.name,
    email: userRow.email,
    status: created.status,
    joinedAt: created.joinedAt ?? null,
    invitedAt: created.invitedAt ?? null,
    removedAt: created.removedAt ?? null,
    createdAt: created.createdAt ?? null,
  });
}

export async function patchMember(
  db: any,
  actor: AdminActor,
  tenantId: string,
  memberId: string,
  body: { status: MemberStatus },
): Promise<MemberShape> {
  let updated: any = null;
  let userRow: any = null;
  await db.transaction(async (tx: any) => {
    const tenant = await getTenantRow(tx, tenantId);
    if (!tenant) throw notFound("Organisasi tidak ditemukan.");
    const member = await getMemberRow(tx, tenantId, memberId);
    if (!member) throw notFound("Anggota tidak ditemukan.");
    if (String(member.userId) === actor.userId && body.status !== "active") {
      throw new AdminOrgError(409, "cannot_modify_self", "Anda tidak bisa mengubah status keanggotaan Anda sendiri menjadi non-aktif.");
    }
    if (member.removedAt && body.status !== "active") {
      throw new AdminOrgError(409, "membership_removed", "Anggota sudah dikeluarkan. Hanya pengaktifan kembali yang diizinkan.");
    }
    const now = new Date();
    const values: Record<string, unknown> = { status: body.status, updatedAt: now };
    let action = "tenant.member.status_changed";
    if (body.status === "active") {
      values.removedAt = null;
      if (!member.joinedAt) values.joinedAt = now;
      if (member.removedAt) action = "tenant.member.reactivated";
    }
    if (body.status === "invited") {
      if (!member.invitedAt) values.invitedAt = now;
      values.invitedBy = actor.userId;
    }
    const [row] = await tx
      .update(tenantUsers)
      .set(values)
      .where(
        and(
          eq(tenantUsers.tenantId, tenantId),
          eq(tenantUsers.id, memberId),
        ),
      )
      .returning();
    updated = row;
    userRow = await getUserBasic(tx, String(member.userId));
    await insertAudit(tx, {
      tenantId,
      actorUserId: actor.userId,
      entityType: "tenant_user",
      entityId: memberId,
      action,
      summary: "Tenant member status changed",
      metadata: {
        tenantId,
        tenantUserId: memberId,
        userId: String(member.userId),
        from: String(member.status),
        to: body.status,
      },
    });
  });
  return memberShape({
    tenantUserId: updated.id,
    userId: updated.userId,
    name: userRow?.name ?? "",
    email: userRow?.email ?? "",
    status: updated.status,
    joinedAt: updated.joinedAt ?? null,
    invitedAt: updated.invitedAt ?? null,
    removedAt: updated.removedAt ?? null,
    createdAt: updated.createdAt ?? null,
  });
}

export async function removeMember(
  db: any,
  actor: AdminActor,
  tenantId: string,
  memberId: string,
): Promise<{ tenantUserId: string; removedAt: unknown; status: string }> {
  let removedAt: unknown = null;
  await db.transaction(async (tx: any) => {
    // Lock baris tenant: dua removal paralel tidak boleh menghasilkan
    // organisasi tanpa anggota aktif (§6.4 E8).
    const [locked] = await tx
      .select({ id: tenants.id })
      .from(tenants)
      .where(eq(tenants.id, tenantId))
      .limit(1)
      .for("update");
    if (!locked) throw notFound("Organisasi tidak ditemukan.");
    const member = await getMemberRow(tx, tenantId, memberId);
    if (!member) throw notFound("Anggota tidak ditemukan.");
    if (String(member.userId) === actor.userId) {
      throw new AdminOrgError(409, "cannot_modify_self", "Anda tidak bisa mengeluarkan diri sendiri dari organisasi.");
    }
    if (member.removedAt) {
      throw new AdminOrgError(409, "membership_removed", "Anggota sudah dikeluarkan.");
    }
    if (member.status === "active") {
      const counts = await memberCounts(tx, tenantId);
      if (counts.activeMemberCount <= 1) {
        throw new AdminOrgError(409, "last_member", "Organisasi harus memiliki sedikitnya satu anggota aktif.");
      }
    }
    const now = new Date();
    const [row] = await tx
      .update(tenantUsers)
      .set({ removedAt: now, updatedAt: now })
      .where(
        and(
          eq(tenantUsers.tenantId, tenantId),
          eq(tenantUsers.id, memberId),
        ),
      )
      .returning({ id: tenantUsers.id, removedAt: tenantUsers.removedAt });
    removedAt = row?.removedAt ?? now;
    await insertAudit(tx, {
      tenantId,
      actorUserId: actor.userId,
      entityType: "tenant_user",
      entityId: memberId,
      action: "tenant.member.removed",
      summary: "Tenant member removed",
      metadata: {
        tenantId,
        tenantUserId: memberId,
        userId: String(member.userId),
      },
    });
  });
  return { tenantUserId: memberId, removedAt, status: "removed" };
}

/** Label audit console untuk kegagalan tak terduga (tanpa PII). */
export function auditAdminOrgFailure(err: unknown): void {
  auditReject("admin-org-error", {
    reason: err instanceof Error ? err.name : "unknown",
  });
}
