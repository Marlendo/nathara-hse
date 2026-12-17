/**
 * SA-HSE-0033 P5 — helper MURNI untuk master data HIRA E1.
 *
 * Tidak ada DB/HTTP di file ini: pemetaan baris → response, filter lokal,
 * dan deteksi dependensi hazard (D33-13 = A, blok 409). Dipakai route
 * `routes/v1/hazid-libraries.ts` dan diuji langsung di U test.
 *
 * NOL PII: serializer hanya mengirim field master data. Audit tidak pernah
 * menerima nama/email/actor di `metadata` (lihat `auditFields`).
 */
export type LibraryKind = "hazard-types" | "hazards";
export type LibraryRow = Record<string, any>;

export type ListOptions = {
  q?: string;
  typeId?: string | null;
  limit: number;
  offset: number;
};

function isoDate(value: unknown): string | null {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function text(value: unknown): string | null {
  return value == null ? null : String(value);
}

/** Response jenis bahaya — TANPA field server-managed yang sensitif. */
export function serializeHazardType(row: LibraryRow): LibraryRow {
  return {
    id: String(row.id),
    name: String(row.name),
    description: text(row.description),
    color: text(row.color) ?? "#64748b",
    iconKey: text(row.iconKey),
    createdAt: isoDate(row.createdAt),
    updatedAt: isoDate(row.updatedAt),
  };
}

/** Response bahaya — soft delete tidak diekspos, tidak ada identitas orang. */
export function serializeHazard(row: LibraryRow): LibraryRow {
  return {
    id: String(row.id),
    name: String(row.name),
    description: text(row.description),
    hazardTypeId: text(row.hazardTypeId),
    standardControls: text(row.standardControls),
    risks: text(row.risks),
    photoAttachmentId: text(row.photoAttachmentId),
    createdAt: isoDate(row.createdAt),
    updatedAt: isoDate(row.updatedAt),
  };
}

function searchable(row: LibraryRow, kind: LibraryKind): string {
  const parts = [
    row.name,
    row.description,
    kind === "hazards" ? row.standardControls : null,
    kind === "hazards" ? row.risks : null,
  ];
  return parts.filter((part) => part != null).join(" ").toLocaleLowerCase();
}

/**
 * Filter + urut + halaman di aplikasi: pustaka master berukuran kecil dan
 * seluruh baris sudah diambil dari query tenant-scoped. Hasil tetap
 * deterministik (nama, lalu id) supaya UI tidak berpindah antar reload.
 */
export function listRows(
  rows: readonly LibraryRow[],
  options: ListOptions,
  kind: LibraryKind,
): { data: LibraryRow[]; total: number; limit: number; offset: number } {
  const needle = (options.q ?? "").trim().toLocaleLowerCase();
  const filtered = rows.filter((row) => {
    if (kind === "hazards" && row.deletedAt != null) return false;
    if (options.typeId && row.hazardTypeId !== options.typeId) return false;
    if (needle && !searchable(row, kind).includes(needle)) return false;
    return true;
  });
  filtered.sort((a, b) => {
    const byName = String(a.name ?? "").localeCompare(String(b.name ?? ""));
    return byName !== 0 ? byName : String(a.id ?? "").localeCompare(String(b.id ?? ""));
  });
  const serialize = kind === "hazards" ? serializeHazard : serializeHazardType;
  return {
    data: filtered.slice(options.offset, options.offset + options.limit).map(serialize),
    total: filtered.length,
    limit: options.limit,
    offset: options.offset,
  };
}

/** Baris yang memakai hazard (jsonb array `hazard_ids`), sudah tenant-scoped. */
export function dependencyHits(
  hazardId: string,
  sets: readonly LibraryRow[],
  tasks: readonly LibraryRow[],
): { sets: number; tasks: number } {
  const count = (rows: readonly LibraryRow[]) =>
    rows.filter((row) => Array.isArray(row.hazardIds) && row.hazardIds.includes(hazardId)).length;
  return { sets: count(sets), tasks: count(tasks) };
}

/** Pesan 409 yang jelas (D33-13 = A): sebut sumber dependensinya. */
export function inUseMessage(hits: { sets: number; tasks: number }): string {
  const parts: string[] = [];
  if (hits.sets > 0) parts.push(`${hits.sets} kumpulan bahaya`);
  if (hits.tasks > 0) parts.push(`${hits.tasks} pustaka tugas`);
  return `Bahaya tidak dapat dihapus karena masih dipakai oleh ${parts.join(" dan ")}.`;
}

/** Metadata audit = daftar nama field saja; TIDAK ada nilai/email/nama. */
export function auditFields(body: LibraryRow): string[] {
  return Object.keys(body).sort();
}
