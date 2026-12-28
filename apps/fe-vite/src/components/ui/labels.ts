/**
 * Kamus label UI TUNGGAL — admin DAN non-admin (FE-only, DISPLAY ONLY).
 *
 * Satu label Indonesia per konsep, dipakai lewat helper di bawah supaya tidak
 * ada lagi string terpisah-pisah yang bergeser antar-dashboard (mis.
 * "Penilaian bahaya" vs "Penilaian HIRA", "Tindakan korektif" vs "CAPA",
 * "Draf" vs "Draft", "Menunggu review" vs "Menunggu tinjauan",
 * "Mulai" vs "Mulai kerjakan", "Lingkup pekerjaan" vs "Ruang lingkup pekerjaan").
 *
 * Kunci lookup (enum/state/query param/route/body API) TIDAK pernah diubah:
 * tabel ini HANYA menerjemahkan nilai tampilan. Nilai tak dikenal jatuh ke
 * teks asli supaya tidak menyembunyikan informasi.
 *
 * Pilihan istilah (SA-HSE-0035, keputusan human terbaru):
 *  - HIRA dipertahankan (akronim teknis baku); label penuh modul =
 *    "Penilaian HIRA", label pendek tab navigasi = "HIRA" (sama di admin dan
 *    workspace, sesuai permintaan nav admin).
 *  - Keputusan `10414d9a` ("CAPA" bukan label resmi; disatukan ke
 *    "Tindakan korektif") DIMBALIKAN: label resmi modul di nav admin, judul
 *    halaman, dan copy workspace adalah "CAPA". Path API/route bisnis
 *    (`/corrective-actions`, `/workspace/tindakan-korektif`) tetap tidak berubah.
 *  - "Draft" (bukan "Draf") mengikuti label state HIRA yang sudah dipakai
 *    kedua dashboard; "Menunggu tinjauan" menggantikan "Menunggu review".
 */

const norm = (value: unknown): string =>
  String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_");

/**
 * Lookup satu pintu: kunci exact dicoba dulu, lalu indeks ternormalisasi
 * (dibangun sekali per kamus). Kunci camelCase (`createdAt`, `startWork`, …)
 * kini ikut terbaca, bukan bocor sebagai teks mentah.
 */
const normalizedIndexes = new WeakMap<Record<string, string>, Map<string, string>>();

function normalizedIndex(dict: Record<string, string>): Map<string, string> {
  let index = normalizedIndexes.get(dict);
  if (!index) {
    index = new Map<string, string>();
    for (const [key, value] of Object.entries(dict)) {
      const normalized = norm(key);
      if (!index.has(normalized)) index.set(normalized, value);
    }
    normalizedIndexes.set(dict, index);
  }
  return index;
}

function lookupLabel(dict: Record<string, string>, key: unknown): string | undefined {
  const raw = String(key ?? "");
  if (Object.prototype.hasOwnProperty.call(dict, raw)) return dict[raw];
  return normalizedIndex(dict).get(norm(raw));
}

/* ------------------------------- Modul ------------------------------------ */

/** Nama penuh entitas/modul — judul halaman, kartu, pencarian, pesan. */
export const MODULE_LABEL_ID: Record<string, string> = {
  incidents: "Insiden",
  hira: "Penilaian HIRA",
  capa: "CAPA",
  documents: "Dokumen",
  equipment: "Peralatan",
  inspections: "Inspeksi",
  training: "Pelatihan",
  organization: "Organisasi",
  employees: "Karyawan",
  audit: "Audit log",
};

export function moduleLabel(key: unknown): string {
  const raw = String(key ?? "");
  return lookupLabel(MODULE_LABEL_ID, key) ?? raw;
}

/** Label pendek tab navigasi — SAMA di nav admin dan tab workspace. */
export const NAV_LABEL_ID: Record<string, string> = {
  incidents: "Insiden",
  hira: "HIRA",
  inspections: "Inspeksi",
  capa: "CAPA",
  documents: "Dokumen",
  equipment: "Peralatan",
};

export function navLabel(key: unknown): string {
  return lookupLabel(NAV_LABEL_ID, key) ?? moduleLabel(key);
}

/* -------------------------------- Aksi ------------------------------------ */

/** Kata kerja aksi UI — satu bentuk untuk admin dan non-admin. */
export const ACTION_LABEL_ID: Record<string, string> = {
  create: "Buat",
  edit: "Ubah",
  delete: "Hapus",
  deleteConfirm: "Konfirmasi hapus",
  view: "Lihat",
  viewDetail: "Lihat detail",
  download: "Unduh",
  send: "Kirim",
  sendReport: "Kirim laporan",
  sendVerification: "Kirim verifikasi",
  submitHira: "Ajukan penilaian HIRA",
  reportIncident: "Lapor insiden",
  cancel: "Batalkan",
  close: "Batal",
  closeRecord: "Tutup",
  save: "Simpan",
  saveChanges: "Simpan perubahan",
  saveProgress: "Simpan progres",
  back: "Kembali",
  search: "Cari",
  add: "Tambah",
  open: "Buka",
  approve: "Setujui",
  reject: "Tolak",
  reopen: "Buka lagi",
  lock: "Kunci",
  unlock: "Buka kunci",
  startWork: "Mulai kerjakan",
  verifyAndClose: "Verifikasi & tutup",
  returnForFix: "Kembalikan",
};

export function actionLabel(key: unknown): string {
  const raw = String(key ?? "");
  return lookupLabel(ACTION_LABEL_ID, key) ?? raw;
}

/* ----------------------------- Istilah umum ------------------------------- */

/** Istilah domain yang muncul di kedua dashboard (label field & copy). */
export const TERM_LABEL_ID: Record<string, string> = {
  status: "Status",
  owner: "Pemilik",
  reporter: "Pelapor",
  reportedBy: "Dilaporkan oleh",
  incidentType: "Jenis insiden",
  assessmentType: "Jenis penilaian",
  inspectionType: "Jenis inspeksi",
  severity: "Tingkat keparahan",
  occurredAt: "Waktu kejadian",
  createdAt: "Dibuat",
  location: "Lokasi",
  jobScope: "Ruang lingkup pekerjaan",
  rootCause: "Penyebab akar",
  actionTaken: "Tindakan yang dilakukan",
  verificationNotes: "Catatan verifikasi",
  signature: "Tanda tangan",
  crewRoster: "Tanda tangan regu",
  apd: "APD",
  draft: "Draft",
  review: "Tinjauan",
};

export function termLabel(key: unknown): string {
  const raw = String(key ?? "");
  return lookupLabel(TERM_LABEL_ID, key) ?? raw;
}

/* ------------------------------ Status ------------------------------------ */

/**
 * Label tampil Bahasa Indonesia untuk nilai status/enum BE — HANYA display.
 * Kunci = nilai asli (dinormalisasi); nilai kirim (query `status=`, body
 * transisi, href) TIDAK pernah memakai tabel ini.
 */
export const STATUS_LABEL_ID: Record<string, string> = {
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
  baru: "Baru",
  resolved: "Selesai",
  completed: "Selesai",
  done: "Selesai",
  selesai: "Selesai",
  diproses: "Diproses",
  wait: "Menunggu",
  hold: "Ditunda",
  ok: "Selesai",
  frozen: "Dibekukan",
  locked: "Terkunci",
  signed: "Ditandatangani",
  requested: "Diminta",
};

/** Label display untuk satu nilai status/enum (nilai asli tidak berubah). */
export function statusLabelId(value: unknown): string {
  const raw = String(value ?? "");
  return lookupLabel(STATUS_LABEL_ID, value) ?? raw;
}

/**
 * Label state HIRA (DISPLAY ONLY) — turunan tunggal BE:
 * draft | pending | approved | rejected (+ filter `active`).
 * Dipakai SAMA oleh filter/badge/detail admin dan workspace non-admin.
 */
export const HIRA_STATE_LABEL_ID: Record<string, string> = {
  active: "Aktif",
  draft: "Draft",
  pending: "Menunggu tinjauan",
  approved: "Disetujui",
  rejected: "Ditolak",
};

export function hiraStateLabel(value: unknown): string {
  return lookupLabel(HIRA_STATE_LABEL_ID, value) ?? statusLabelId(value);
}

/* -------------------------------- Field ---------------------------------- */

/**
 * Label display untuk nama field data — HANYA display. Lookup data tetap
 * `row[field]` dengan nama field asli; tabel ini tidak pernah dipakai sebagai
 * kunci query/body.
 */
export const FIELD_LABEL_ID: Record<string, string> = {
  reference: "Referensi",
  title: "Judul",
  name: "Nama",
  code: "Kode",
  level: "Tingkat",
  status: "Status",
  state: "Status",
  type: "Jenis",
  severity: "Tingkat keparahan",
  description: "Deskripsi",
  occurredAt: "Waktu kejadian",
  createdAt: "Dibuat",
  updatedAt: "Diperbarui",
  location: "Lokasi",
  locationOnSite: "Lokasi",
  rootCause: "Penyebab akar",
  locked: "Terkunci",
  reviewStatus: "Status tinjauan",
  signingRevision: "Revisi tanda tangan",
  assignedOn: "Tanggal ditugaskan",
  dueOn: "Jatuh tempo",
  actionTaken: "Tindakan yang dilakukan",
  verificationRequired: "Perlu verifikasi",
  verifiedAt: "Tanggal verifikasi",
  verificationNotes: "Catatan verifikasi",
  closedAt: "Tanggal ditutup",
  jobScope: "Ruang lingkup pekerjaan",
  assetTag: "Tag aset",
  serialNumber: "Nomor seri",
  typeId: "ID jenis",
  categoryId: "ID kategori",
  category: "Kategori",
  departmentId: "ID departemen",
  manufacturer: "Produsen",
  model: "Model",
  ownership: "Kepemilikan",
  currentSiteOrgUnitId: "ID unit organisasi saat ini",
  isMissing: "Dilaporkan hilang",
  notes: "Catatan",
  siteOrgUnitId: "ID unit organisasi",
  inspectorTenantUserId: "ID pemeriksa",
  supervisorTenantUserId: "ID supervisor",
  supervisorPersonId: "ID supervisor",
  submittedAt: "Tanggal dikirim",
  parentId: "ID induk",
  lat: "Lintang (lat)",
  lng: "Bujur (lng)",
  geofenceMeters: "Geofence (meter)",
  isEquipmentBase: "Basis peralatan",
  address: "Alamat",
  firstName: "Nama depan",
  lastName: "Nama belakang",
  formalName: "Nama formal",
  employeeNo: "No. karyawan",
  externalEmployeeId: "ID karyawan eksternal",
  dateOfBirth: "Tanggal lahir",
  hireDate: "Tanggal masuk",
  terminationDate: "Tanggal berhenti",
  tradeId: "ID keahlian",
  crewId: "ID regu",
  locationOrgUnitId: "ID unit organisasi lokasi",
  email: "Email",
  phone: "Telepon",
  emergencyContactName: "Nama kontak darurat",
  emergencyContactPhone: "Telepon kontak darurat",
  personId: "ID orang",
  courseId: "ID kursus",
  classId: "ID kelas",
  source: "Sumber",
  score: "Skor",
  grade: "Nilai",
  completedOn: "Tanggal selesai",
  expiresOn: "Tanggal kedaluwarsa",
  instructor: "Instruktur",
  evaluatorPersonId: "ID evaluator",
  certificateType: "Jenis sertifikat",
  issuedByTenantUserId: "ID penerbit",
  details: "Detail",
  currentHolderPersonId: "ID pemegang",
  currentHolderTenantUserId: "Pemegang",
  purchaseDate: "Tanggal beli",
  lastInspectionOn: "Tanggal inspeksi terakhir",
  nextInspectionDue: "Jatuh tempo inspeksi berikutnya",
  lastAnnualInspectionOn: "Tanggal inspeksi tahunan terakhir",
  nextAnnualInspectionDue: "Jatuh tempo inspeksi tahunan berikutnya",
  key: "Kunci",
  ownerTenantUserId: "Penanggung jawab",
  verifiedByTenantUserId: "Diperiksa oleh",
  reviewFrequencyMonths: "Frekuensi tinjauan (bulan)",
  nextReviewOn: "Tinjauan berikutnya",
  headerApprovedBy: "Disetujui oleh (kop)",
  headerIssuedOn: "Tanggal terbit kop",
  headerRevisedOn: "Tanggal revisi kop",
  headerVersionLabel: "Label versi kop",
  sourceAttachmentId: "ID lampiran sumber",
  sourceModule: "Modul sumber",
  subjectKind: "Jenis subjek",
  workerType: "Jenis pekerja",
  recurrenceKind: "Jenis pengulangan",
  recurrence: "Pengulangan",
  targetRef: "Referensi target",
  sourceKey: "Kunci sumber",
  lastScannedAt: "Terakhir dipindai",
  nextDueAt: "Jatuh tempo berikutnya",
  entryDate: "Tanggal entri",
  definition: "Definisi",
  bodyText: "Isi",
  summary: "Ringkasan",
  tagsCache: "Cache tag",
  lockedAt: "Tanggal dikunci",
  slug: "Slug",
  query: "Kueri",
  layout: "Tata letak",
  tags: "Tag",
  seedKey: "Kunci seed",
  definitionId: "ID definisi",
  cadence: "Frekuensi",
  repeatEvery: "Ulangi setiap",
  hour: "Jam",
  minute: "Menit",
  timezone: "Zona waktu",
  startsOn: "Mulai pada",
  endsOn: "Selesai pada",
  nextRunAt: "Eksekusi berikutnya",
  lastRunAt: "Eksekusi terakhir",
  recipientEmails: "Email penerima",
  isDraft: "Draft",
  active: "Aktif",
  size: "Ukuran",
};

/** Label display untuk satu nama field (lookup data tetap nama asli). */
export function fieldLabelId(field: string): string {
  return lookupLabel(FIELD_LABEL_ID, field) ?? field;
}

/* ------------------------------ CAPA enum ---------------------------------- */

/** Kamus severity CAPA (`low|medium|high|critical`) — DISPLAY ONLY. */
export const CAPA_SEVERITY_LABEL_ID: Record<string, string> = {
  low: "Rendah",
  medium: "Sedang",
  high: "Tinggi",
  critical: "Kritis",
};

export function capaSeverityLabelId(value: unknown): string {
  const raw = String(value ?? "");
  return lookupLabel(CAPA_SEVERITY_LABEL_ID, value) ?? raw;
}

/** Kamus source CAPA — DISPLAY ONLY (nilai enum kirim tidak berubah). */
export const CAPA_SOURCE_LABEL_ID: Record<string, string> = {
  inspection: "Inspeksi",
  incident: "Insiden",
  near_miss: "Nyaris celaka",
  observation: "Observasi",
  audit: "Audit",
  jsha: "JSA",
  other: "Lainnya",
};

export function capaSourceLabelId(value: unknown): string {
  const raw = String(value ?? "");
  return lookupLabel(CAPA_SOURCE_LABEL_ID, value) ?? raw;
}

/**
 * Satu pintu lookup untuk semua domain label:
 * `labelOf("pending", "hira")` → "Menunggu tinjauan",
 * `labelOf("hira", "module")` → "Penilaian HIRA", dst.
 */
export function labelOf(
  value: unknown,
  domain: "status" | "hira" | "field" | "module" | "nav" | "action" | "term" = "status",
): string {
  switch (domain) {
    case "hira":
      return hiraStateLabel(value);
    case "field":
      return fieldLabelId(String(value ?? ""));
    case "module":
      return moduleLabel(value);
    case "nav":
      return navLabel(value);
    case "action":
      return actionLabel(value);
    case "term":
      return termLabel(value);
    default:
      return statusLabelId(value);
  }
}
