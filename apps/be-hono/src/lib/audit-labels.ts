/**
 * SA-HSE-0033 P9 / D33-14 — kamus label & humanisasi audit (DISPLAY ONLY).
 *
 * Satu-satunya sumber label Indonesia untuk proyeksi JSON/CSV audit. Kunci
 * enum asli (`entityType`, `action`, status) TIDAK diubah — hanya dipakai
 * untuk filter/query; yang dikirim ke UI selalu label manusiawi.
 *
 * Nilai tak dikenal jatuh ke `humanizeAuditToken` (underscore/camelCase/dot →
 * spasi, Title case). UUID, kunci opak, dan nilai menyerupai identitas TIDAK
 * PERNAH dikembalikan sebagai teks tampilan.
 *
 * Modul MURNI: tanpa DB, tanpa dependency baru, tanpa secret.
 */

export const AUDIT_UNKNOWN_ACTOR = "Tidak diketahui";

/** Inventaris `entityType` yang ditulis ke `audit_log` oleh BE/worker HSE. */
export const AUDIT_ENTITY_LABEL_ID: Record<string, string> = {
  // Alur HSE inti (entity-registry, general, hazard-signatures)
  incident: "Insiden",
  hazard_assessment: "Penilaian HIRA",
  hazid_assessment: "Penilaian HIRA",
  hazid_assessment_signature: "Tanda tangan Penilaian HIRA",
  hazid_assessment_type: "Jenis penilaian HIRA",
  hazid_hazard: "Bahaya",
  hazid_hazard_type: "Jenis bahaya",
  hazid_hazard_set: "Kumpulan bahaya",
  hazid_task: "Tugas penilaian HIRA",
  corrective_action: "CAPA",
  inspection_record: "Inspeksi",
  inspection: "Inspeksi",
  document: "Dokumen",
  document_book: "Buku dokumen",
  equipment_item: "Peralatan",
  equipment: "Peralatan",
  // Organisasi & identitas (admin-org, auth)
  tenant: "Organisasi",
  organization: "Organisasi",
  tenant_user: "Pengguna organisasi",
  user: "Pengguna",
  sso_session: "Sesi masuk SSO",
  tenant_risk_matrix: "Matriks risiko",
  // Modul pendukung / warisan
  training_class: "Kelas pelatihan",
  compliance_obligation: "Kewajiban kepatuhan",
  email_template: "Templat email",
  form_automation: "Otomatisasi formulir",
  form_response: "Tanggapan formulir",
};

/** Inventaris `action` yang ditulis ke `audit_log` oleh BE/worker HSE. */
export const AUDIT_ACTION_LABEL_ID: Record<string, string> = {
  create: "Buat",
  edit: "Ubah",
  update: "Ubah",
  delete: "Hapus",
  status_change: "Ganti status",
  review: "Tinjau",
  submit: "Ajukan",
  sign: "Tanda tangan",
  lock: "Kunci",
  unlock: "Buka kunci",
  export: "Ekspor",
  login: "Masuk",
  approve: "Setujui",
  reject: "Tolak",
  reopen: "Buka kembali",
  close: "Tutup",
  cancel: "Batalkan",
  publish: "Terbitkan",
  archive: "Arsipkan",
  activate: "Aktifkan",
  deactivate: "Nonaktifkan",
  assign: "Tugaskan",
  upload: "Unggah",
  download: "Unduh",
  view: "Lihat",
  // Aksi bertitik dari admin-org
  "tenant.created": "Buat organisasi",
  "tenant.updated": "Ubah organisasi",
  "tenant.member.added": "Tambah anggota organisasi",
  "tenant.member.removed": "Keluarkan anggota organisasi",
  "tenant.member.status_changed": "Ganti status anggota organisasi",
  "tenant.member.reactivated": "Aktifkan kembali anggota organisasi",
};

/** Kamus status umum (dipakai bila tidak ada override per entitas). */
export const AUDIT_STATUS_LABEL_ID: Record<string, string> = {
  all: "Semua",
  reported: "Dilaporkan",
  under_investigation: "Dalam investigasi",
  pending_review: "Menunggu tinjauan",
  pending_verification: "Menunggu verifikasi",
  under_review: "Dalam tinjauan",
  closed: "Ditutup",
  reopened: "Dibuka kembali",
  open: "Terbuka",
  in_progress: "Dikerjakan",
  cancelled: "Dibatalkan",
  canceled: "Dibatalkan",
  pending: "Menunggu",
  approved: "Disetujui",
  rejected: "Ditolak",
  draft: "Draft",
  submitted: "Dikirim",
  published: "Diterbitkan",
  archived: "Diarsipkan",
  active: "Aktif",
  inactive: "Nonaktif",
  paused: "Dijeda",
  suspended: "Ditangguhkan",
  terminated: "Diberhentikan",
  invited: "Diundang",
  removed: "Dikeluarkan",
  none: "Belum anggota",
  in_service: "Dalam pakai",
  out_of_service: "Tidak beroperasi",
  in_repair: "Dalam perbaikan",
  lost: "Hilang",
  retired: "Dipensiunkan",
  in_stock: "Tersedia",
  issued: "Diserahkan",
  returned: "Dikembalikan",
  discarded: "Dibuang",
  expired: "Kedaluwarsa",
  new: "Baru",
  resolved: "Selesai",
  completed: "Selesai",
  done: "Selesai",
  frozen: "Dibekukan",
  locked: "Terkunci",
  signed: "Ditandatangani",
  requested: "Diminta",
  true: "Ya",
  false: "Tidak",
};

/** Override status mengikuti state machine tiap entitas. */
export const AUDIT_ENTITY_STATUS_LABEL_ID: Record<string, Record<string, string>> = {
  hazid_assessment: {
    active: "Aktif",
    draft: "Draft",
    pending: "Menunggu tinjauan",
    approved: "Disetujui",
    rejected: "Ditolak",
  },
  hazard_assessment: {
    active: "Aktif",
    draft: "Draft",
    pending: "Menunggu tinjauan",
    approved: "Disetujui",
    rejected: "Ditolak",
  },
  corrective_action: {
    open: "Terbuka",
    in_progress: "Dikerjakan",
    pending_verification: "Menunggu verifikasi",
    closed: "Ditutup",
    cancelled: "Dibatalkan",
  },
  incident: {
    reported: "Dilaporkan",
    under_investigation: "Dalam investigasi",
    closed: "Ditutup",
    cancelled: "Dibatalkan",
  },
  inspection_record: {
    draft: "Draft",
    in_progress: "Dikerjakan",
    pending_review: "Menunggu tinjauan",
    approved: "Disetujui",
    closed: "Ditutup",
  },
  tenant_user: {
    active: "Aktif",
    invited: "Diundang",
    suspended: "Ditangguhkan",
    removed: "Dikeluarkan",
  },
};

const UUID_ANYWHERE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const HEX_ONLY_TOKEN = /^[0-9a-f]{16,}$/i;
const BASE64_TOKEN = /^[A-Za-z0-9+/]{24,}={0,2}$/;
const EMAIL_ONLY = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * True bila nilai menyerupai UUID / ID opak / email — TIDAK boleh ditampilkan.
 * Kata ber-underscore (`pending_verification`) sengaja TIDAK dianggap opak:
 * ditangani kamus status / humanisasi, bukan disembunyikan.
 */
export function isAuditOpaqueValue(value: unknown): boolean {
  const raw = String(value ?? "").trim();
  return (
    !raw ||
    UUID_ANYWHERE.test(raw) ||
    HEX_ONLY_TOKEN.test(raw) ||
    BASE64_TOKEN.test(raw) ||
    EMAIL_ONLY.test(raw)
  );
}

/**
 * Humanisasi nilai tak dikenal: underscore/titik/camelCase → spasi + Title case.
 * UUID atau token opak diganti `"Lainnya"` — TIDAK PERNAH mencetak kunci mentah.
 */
export function humanizeAuditToken(value: unknown, fallback = "Lainnya"): string {
  const raw = String(value ?? "").trim().slice(0, 120);
  if (isAuditOpaqueValue(raw)) return fallback;
  const words = raw
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
  return words || fallback;
}

function lookup(dict: Record<string, string>, key: unknown): string | undefined {
  const raw = String(key ?? "");
  return Object.prototype.hasOwnProperty.call(dict, raw) ? dict[raw] : undefined;
}

export function auditEntityLabel(key: unknown): string {
  return lookup(AUDIT_ENTITY_LABEL_ID, key) ?? humanizeAuditToken(key);
}

export function auditActionLabel(key: unknown): string {
  return lookup(AUDIT_ACTION_LABEL_ID, key) ?? humanizeAuditToken(key);
}

export function auditStatusLabel(value: unknown, entityType?: unknown): string {
  const raw = String(value ?? "");
  const perEntity = entityType ? AUDIT_ENTITY_STATUS_LABEL_ID[String(entityType)] : undefined;
  const hit = (perEntity && lookup(perEntity, raw)) || lookup(AUDIT_STATUS_LABEL_ID, raw);
  return hit ?? humanizeAuditToken(value, "Tidak diketahui");
}

/** Label nama pengguna — menolak UUID/email/kunci opak. */
export function auditActorName(value: unknown): string {
  if (typeof value !== "string") return AUDIT_UNKNOWN_ACTOR;
  const cleaned = value.trim().slice(0, 120);
  if (isAuditOpaqueValue(cleaned)) return AUDIT_UNKNOWN_ACTOR;
  return cleaned;
}
