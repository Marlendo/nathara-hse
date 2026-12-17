/**
 * SA-HSE-0033 P5/P6/P7 — helper MURNI untuk master data HIRA E1 + E2 + E3.
 *
 * Tidak ada DB/HTTP di file ini: pemetaan baris → response, filter lokal,
 * deteksi dependensi (D33-13 = A, blok 409), dan diff anggota kumpulan.
 * Dipakai route `routes/v1/hazid-libraries.ts` dan diuji langsung di U test.
 *
 * NOL PII: serializer hanya mengirim field master data. Audit tidak pernah
 * menerima nama/email/actor di `metadata` (lihat `auditFields`).
 */
export type LibraryKind =
  | "hazard-types"
  | "hazards"
  | "hazard-sets"
  | "tasks"
  | "assessment-types";
export type LibraryRow = Record<string, any>;

export type ListOptions = {
  q?: string;
  typeId?: string | null;
  hazardId?: string | null;
  style?: string | null;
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

/** `hazard_ids` jsonb is aman dibaca sebagai array string. */
export function memberIds(row: LibraryRow): string[] {
  return Array.isArray(row?.hazardIds) ? row.hazardIds.map(String) : [];
}

/** Diff anggota: dipakai panel tambah/lepas hazard dan U test. */
export function memberDiff(
  current: readonly string[],
  next: readonly string[],
): { added: string[]; removed: string[] } {
  const before = new Set(current);
  const after = new Set(next);
  return {
    added: [...after].filter((id) => !before.has(id)).sort(),
    removed: [...before].filter((id) => !after.has(id)).sort(),
  };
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

/** Response kumpulan bahaya — `hazardIds` sudah divalidasi milik tenant. */
export function serializeHazardSet(row: LibraryRow): LibraryRow {
  return {
    id: String(row.id),
    name: String(row.name),
    description: text(row.description),
    hazardIds: Array.isArray(row.hazardIds) ? row.hazardIds.map(String) : [],
    createdAt: isoDate(row.createdAt),
    updatedAt: isoDate(row.updatedAt),
  };
}

/** Response tugas — pre/post L/S nullable (belum dinilai), tanpa identitas orang. */
export function serializeTask(row: LibraryRow): LibraryRow {
  const score = (value: unknown) => (value == null ? null : Number(value));
  return {
    id: String(row.id),
    name: String(row.name),
    description: text(row.description),
    hazardIds: Array.isArray(row.hazardIds) ? row.hazardIds.map(String) : [],
    controls: text(row.controls),
    swpDocumentId: text(row.swpDocumentId),
    sjpDocumentId: text(row.sjpDocumentId),
    preLikelihood: score(row.preLikelihood),
    preSeverity: score(row.preSeverity),
    postLikelihood: score(row.postLikelihood),
    postSeverity: score(row.postSeverity),
    createdAt: isoDate(row.createdAt),
    updatedAt: isoDate(row.updatedAt),
  };
}

/**
 * SA-0033 P7 — response jenis penilaian. Flag diserialkan sebagai boolean;
 * `availableToGroupIds` sengaja tidak diekspos (legacy, belum dikelola).
 */
export function serializeAssessmentType(row: LibraryRow): LibraryRow {
  const flag = (value: unknown, fallback = true) =>
    value == null ? fallback : Boolean(value);
  return {
    id: String(row.id),
    name: String(row.name),
    description: text(row.description),
    style: text(row.style) ?? "task_based",
    hasPPE: flag(row.hasPPE),
    hasQuestions: flag(row.hasQuestions),
    hasRiskRatings: flag(row.hasRiskRatings),
    defaultHazardSetId: text(row.defaultHazardSetId),
    createdAt: isoDate(row.createdAt),
    updatedAt: isoDate(row.updatedAt),
  };
}

/** Ringkasan anggota untuk panel pilihan bahaya (tanpa field lain). */
export function serializeMember(row: LibraryRow): LibraryRow {
  return { id: String(row.id), name: String(row.name) };
}

function searchable(row: LibraryRow, kind: LibraryKind): string {
  const parts = [
    row.name,
    row.description,
    kind === "hazards" ? row.standardControls : null,
    kind === "hazards" ? row.risks : null,
    kind === "tasks" ? row.controls : null,
    kind === "assessment-types" ? row.style : null,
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
    if ((kind === "hazards" || kind === "tasks") && row.deletedAt != null) return false;
    if (options.typeId && row.hazardTypeId !== options.typeId) return false;
    if (options.hazardId && !memberIds(row).includes(options.hazardId)) return false;
    if (options.style && row.style !== options.style) return false;
    if (needle && !searchable(row, kind).includes(needle)) return false;
    return true;
  });
  filtered.sort((a, b) => {
    const byName = String(a.name ?? "").localeCompare(String(b.name ?? ""));
    return byName !== 0 ? byName : String(a.id ?? "").localeCompare(String(b.id ?? ""));
  });
  const serialize = {
    "hazard-types": serializeHazardType,
    hazards: serializeHazard,
    "hazard-sets": serializeHazardSet,
    tasks: serializeTask,
    "assessment-types": serializeAssessmentType,
  }[kind];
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

/** Pesan 409 untuk kumpulan yang masih dipakai jenis penilaian. */
export function setInUseMessage(count: number): string {
  return `Kumpulan bahaya tidak dapat dihapus karena masih dipakai oleh ${count} jenis penilaian.`;
}

/** Pesan 409 untuk tugas yang masih dipakai assessment/lokasi. */
export function taskInUseMessage(hits: { assessments: number; locations: number }): string {
  const parts: string[] = [];
  if (hits.assessments > 0) parts.push(`${hits.assessments} penilaian bahaya`);
  if (hits.locations > 0) parts.push(`${hits.locations} tugas lokasi`);
  return `Tugas tidak dapat dihapus karena masih dipakai oleh ${parts.join(" dan ")}.`;
}

/** Pesan 409 P7: jenis penilaian masih dipakai assessment (D33-13 = A). */
export function assessmentTypeInUseMessage(count: number): string {
  return `Jenis penilaian tidak dapat dihapus karena masih dipakai oleh ${count} penilaian bahaya.`;
}

/** Metadata audit = daftar nama field saja; TIDAK ada nilai/email/nama. */
export function auditFields(body: LibraryRow): string[] {
  return Object.keys(body).sort();
}
