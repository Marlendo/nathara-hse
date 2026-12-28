/**
 * SA-HSE-0016 §5-d/R1/R2 — cakupan data G1 "milik-sendiri".
 *
 * Fungsi di file ini MURNI (tanpa DB/network): memetakan entitas ke kolom
 * kepemilikan NyATA di skema drizzle, lalu menyusun filter SQL. Handler WAJIB
 * memakai filter ini — FE hanya mengirim `?scope=mine`, BE yang memaksa.
 * DILARANG `requirePrincipal` (`["*"]`, `tenantId:null`) untuk jalur umum.
 */
import { and, eq, ilike, inArray, isNull, or } from "drizzle-orm";

export type OwnerKind = "tenantUser" | "user" | "person";
export type MineSpec = {
  table: string;
  ownerColumn: string;
  kind: OwnerKind;
  search: string[];
  href: string;
  label: string;
};

/**
 * Daftar TUTUP. Entitas tanpa pemilik yang jelas (locations, ppe, report_*,
 * org-units, dll.) TIDAK punya entri → handler balas 404/kosong.
 * SA-HSE-0037: `equipment` pemiliknya `currentHolderTenantUserId`
 * (kind:"tenantUser"), pola `ownCapaWhere`; tanpa mapping aktif → 403 dari
 * `requireMyContext` (SA-0031).
 */
export const MINE_SPECS: Readonly<Record<string, MineSpec>> = {
  incidents: {
    table: "incidents",
    ownerColumn: "reportedByTenantUserId",
    kind: "tenantUser",
    search: ["reference", "title", "description"],
    href: "/dashboard",
    label: "Insiden",
  },
  "corrective-actions": {
    table: "correctiveActions",
    ownerColumn: "ownerTenantUserId",
    kind: "tenantUser",
    search: ["reference", "title"],
    href: "/dashboard",
    label: "CAPA",
  },
  "hazard-assessments": {
    table: "hazidAssessments",
    ownerColumn: "reportedByTenantUserId",
    kind: "tenantUser",
    search: ["reference", "jobScope"],
    href: "/dashboard",
    label: "Hazard assessment",
  },
  inspections: {
    table: "inspectionRecords",
    ownerColumn: "inspectorTenantUserId",
    kind: "tenantUser",
    search: ["reference"],
    href: "/workspace/inspeksi",
    label: "Inspeksi",
  },
  documents: {
    table: "documents",
    ownerColumn: "ownerTenantUserId",
    kind: "tenantUser",
    search: ["title", "key", "description"],
    href: "/workspace/dokumen",
    label: "Dokumen",
  },
  compliance: {
    table: "documents",
    ownerColumn: "ownerTenantUserId",
    kind: "tenantUser",
    search: ["title", "key"],
    href: "/dashboard",
    label: "Kepatuhan",
  },
  journals: {
    table: "journalEntries",
    ownerColumn: "createdByTenantUserId",
    kind: "tenantUser",
    search: ["reference", "title"],
    href: "/dashboard",
    label: "Jurnal",
  },
  training: {
    table: "trainingRecords",
    ownerColumn: "personId",
    kind: "person",
    search: ["details"],
    href: "/dashboard",
    label: "Pelatihan",
  },
  // SA-HSE-0037 — pemegang = Karyawan/anggota aktif (tenant_users.id sesi).
  equipment: {
    table: "equipmentItems",
    ownerColumn: "currentHolderTenantUserId",
    kind: "tenantUser",
    search: ["assetTag", "name", "serialNumber"],
    href: "/workspace/peralatan",
    label: "Peralatan",
  },
  notifications: {
    table: "notifications",
    ownerColumn: "userId",
    kind: "user",
    search: ["title", "body"],
    href: "/notifications",
    label: "Notifikasi",
  },
  people: {
    table: "people",
    ownerColumn: "userId",
    kind: "user",
    search: ["firstName", "lastName", "employeeNo"],
    href: "/dashboard",
    label: "People",
  },
};

export type MineContext = {
  tenantId: string;
  tenantUserId: string;
  userId: string;
  /** Diisi handler untuk `kind:"person"` (people.userId = users.id). */
  personIds?: string[];
};

/** UUID sentinel mustahil — dipakai bila pengguna tak punya `people` mapping. */
const NO_PERSON = "00000000-0000-0000-0000-000000000000";

function raw(table: any, name: string): any {
  return table?.[name];
}

/**
 * Filter server-side: tenant + kepemilikan + soft-delete + pencarian.
 * TANPA `?scope=all`: tidak ada jalur yang melewati filter milik-sendiri.
 */
export function buildMineFilters(table: any, spec: MineSpec, ctx: MineContext, q: string): any[] {
  const filters: any[] = [];
  const tenantCol = raw(table, "tenantId");
  if (tenantCol) filters.push(eq(tenantCol, ctx.tenantId));

  const ownerCol = raw(table, spec.ownerColumn);
  if (!ownerCol) return []; // fail-closed: kolom tak ada → handler harus 404
  if (spec.kind === "person") {
    filters.push(inArray(ownerCol, ctx.personIds?.length ? ctx.personIds : [NO_PERSON]));
  } else if (spec.kind === "user") {
    filters.push(eq(ownerCol, ctx.userId));
  } else {
    filters.push(eq(ownerCol, ctx.tenantUserId));
  }

  const deletedCol = raw(table, "deletedAt");
  if (deletedCol) filters.push(isNull(deletedCol));

  const term = (q ?? "").trim().slice(0, 200);
  if (term) {
    const parts = spec.search
      .map((name) => raw(table, name))
      .filter(Boolean)
      .map((col) => ilike(col, `%${term}%`));
    if (parts.length) filters.push(or(...parts));
  }
  return filters;
}

/** Satu SQL condition siap dipakai `.where()` (drizzle `and()`). */
export function mineWhere(table: any, spec: MineSpec, ctx: MineContext, q: string): any {
  const filters = buildMineFilters(table, spec, ctx, q);
  return filters.length ? and(...filters) : undefined;
}
