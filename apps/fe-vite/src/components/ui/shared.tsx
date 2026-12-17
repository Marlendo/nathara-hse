/**
 * Shared UI FE HSE — satu sumber pola visual yang sebelumnya disalin ad-hoc
 * di tiap batch (PageHead, toolbar filter, tabel, badge status, pagination,
 * empty state, toast, kelompok tombol).
 *
 * Prinsip: komponen ini MURNI visual. Handler, teks kontrak, endpoint, dan
 * logika tetap milik halaman pemanggil — komponen hanya menerima props
 * (label/disabled/onClick) dan membungkusnya dengan kelas `hse-*` yang
 * sudah ada di styles.css (token `--hse-*`, skala spacing utility existing).
 * NOL dependency baru; NOL inline style.
 *
 * - PageHeader  : judul + deskripsi (opsional) + actions di kanan; wrap
 *                 responsif, teks bisa menyusut (min-width:0 + truncate).
 * - FilterBar   : toolbar filter; render <form> bila onSubmit diberikan,
 *                 selain itu <div>. Gap antar kontrol seragam, wrap di
 *                 layar sempit (tidak overflow).
 * - FormField   : label + kontrol + hint dengan jarak vertikal konsisten.
 * - ButtonGroup : kelompok tombol dengan gap; gabungkan tombol-tombol
 *                 `.btn` existing, jangan satukan handlers-nya. Ukuran
 *                 `.btn` compact terkunci di styles.css (padding 8px 13px,
 *                 font 13px/1.25, radius 6px, min-height 32px) — jangan
 *                 buat ukuran tombol per halaman, ubah di sana bila perlu.
 * - DataTable   : bungkus scroll-x + tabel; header dari `columns`, baris
 *                 (children) tetap dirender pemanggil agar isi sel
 *                 (link/badge/teks) tidak berubah.
 * - StatusBadge : pill `.hse-badge` existing; tone diturunkan lewat
 *                 `toneForStatus` (tabel yang sama dengan dashboard
 *                 batch2.tsx TONE_OF, diperluas status keanggotaan).
 * - Pagination  : Sebelumnya/berikutnya + info halaman di tengah; label
 *                 teks diteruskan sebagai props agar copy tiap halaman
 *                 (Indonesia/Inggris) tidak berubah. Tombolnya `.btn`
 *                 shared yang sama (compact 32px, lihat ButtonGroup).
 * - EmptyState  : teks kosong/loading (`muted`) dengan padding konsisten.
 * - Notice      : pesan status inline (`role="status"`).
 * - ToastCard   : TOAST sukses/error di pojok kanan bawah (bukan kartu
 *                 inline) — stack maks 3, auto-dismiss (sukses 5 dtk,
 *                 error 8 dtk), tombol tutup ×. Pemanggil lama cukup
 *                 `<ToastCard toast={toast} />` (dismiss internal);
 *                 pemanggil baru memakai `toasts` + `onDismiss`.
 * - DetailField : kotak label/nilai halaman detail (pola batch2-*).
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

/* ------------------------------ PageHeader ------------------------------- */

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="hse-page-head">
      <div className="hse-page-head-text">
        <h1 className="truncate text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">{title}</h1>
        {description ? <p className="muted">{description}</p> : null}
      </div>
      {actions}
    </header>
  );
}

/* -------------------------------- Toolbar -------------------------------- */

export function FilterBar({
  children,
  onSubmit,
  ariaLabel,
}: {
  children: ReactNode;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  ariaLabel?: string;
}) {
  if (onSubmit) {
    return (
      <form className="hse-toolbar" onSubmit={onSubmit} aria-label={ariaLabel}>
        {children}
      </form>
    );
  }
  return (
    <div className="hse-toolbar" aria-label={ariaLabel}>
      {children}
    </div>
  );
}

/**
 * Dropdown filter status pakai state lokal halaman (bukan URL/query param).
 * `value="all"` = "Semua" (default). Perubahan dipanggil lewat `onChange`;
 * pemanggil yang meneruskan ke request bertanggung jawab memfilter data.
 * NOL navigasi/history di komponen ini.
 */
export function StatusFilterSelect({
  value,
  options,
  onChange,
  ariaLabel = "Filter status",
  labelOf,
}: {
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  // Opsional: label khusus domain (mis. state HIRA). Tanpa ini tetap pakai
  // `statusLabelId` global seperti sebelumnya.
  labelOf?: (value: string) => string;
}) {
  return (
    <label className="inline-flex items-center gap-2 text-sm">
      <span className="muted">Status</span>
      <select
        aria-label={ariaLabel}
        className="rounded-md border px-3 py-2 text-sm"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="all">{labelOf ? labelOf("all") : statusLabelId("all")}</option>
        {options
          .filter((option) => option !== "all")
          .map((option) => (
            <option key={option} value={option}>
              {labelOf ? labelOf(option) : statusLabelId(option)}
            </option>
          ))}
      </select>
    </label>
  );
}

export function FormField({
  label,
  hint,
  grow = false,
  children,
}: {
  label: string;
  hint?: ReactNode;
  grow?: boolean;
  children: ReactNode;
}) {
  return (
    <label className={`hse-field${grow ? " hse-field-grow" : ""}`}>
      <span className="font-medium">{label}</span>
      {children}
      {hint ? <span className="text-xs muted hse-field-hint">{hint}</span> : null}
    </label>
  );
}

export function ButtonGroup({
  children,
  alignEnd = false,
}: {
  children: ReactNode;
  alignEnd?: boolean;
}) {
  return <div className={`hse-button-group${alignEnd ? " hse-button-group-end" : ""}`}>{children}</div>;
}

/* --------------------------------- Badge --------------------------------- */

/**
 * Tone badge status — tabel SSOT dashboard (batch2.tsx TONE_OF) + perluasan
 * status keanggotaan SA-0029 dengan kelompok warna yang sama:
 * teal = baru/terbuka/menunggu/aktif/diundang,
 * hold = abu-abu (ditangguhkan/dibatalkan/belum anggota/diarsipkan),
 * ok/closed = merah tint existing (selesai/ditutup/dikeluarkan).
 * Nilai asing jatuh ke "new" seperti `statusTone` dashboard.
 */
const TONE_BY_STATUS: Record<string, string> = {
  new: "new",
  baru: "new",
  active: "new",
  reported: "new",
  open: "open",
  wait: "wait",
  in_progress: "wait",
  "in-progress": "wait",
  // SA-0033 P1 — state HIRA (display).
  draft: "new",
  approved: "ok",
  rejected: "closed",
  pending: "wait",
  pending_verification: "wait",
  invited: "wait",
  diproses: "wait",
  hold: "hold",
  suspended: "hold",
  cancelled: "hold",
  canceled: "hold",
  none: "hold",
  archived: "hold",
  ok: "ok",
  resolved: "ok",
  done: "ok",
  selesai: "ok",
  completed: "ok",
  closed: "closed",
  removed: "closed",
};

/**
 * Label tampil Bahasa Indonesia untuk nilai status/enum BE — HANYA display.
 * Kunci = nilai asli (dinormalisasi sama seperti `toneForStatus`); nilai kirim
 * (query `status=`, body transisi, href) TIDAK pernah memakai tabel ini.
 * Nilai tak dikenal jatuh ke teks asli apa adanya.
 */
const STATUS_LABEL_ID: Record<string, string> = {
  all: "Semua",
  reported: "Dilaporkan",
  under_investigation: "Dalam investigasi",
  pending_review: "Menunggu review",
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
  draft: "Draf",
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
  const key = raw.trim().toLowerCase().replace(/\s+/g, "_");
  return STATUS_LABEL_ID[key] ?? raw;
}

/**
 * SA-HSE-0033 P1 — label state HIRA (DISPLAY ONLY). Tidak mengubah lookup
 * `statusLabelId` global yang dipakai modul lain. `state` dari BE sudah
 * turunan tunggal: draft | pending | approved | rejected.
 */
export const HIRA_STATE_LABEL_ID: Record<string, string> = {
  // SA-0033 P3 — opsi filter/badge "Aktif" (bukan enum review_status).
  active: "Aktif",
  draft: "Draft",
  pending: "Menunggu tinjauan",
  approved: "Disetujui",
  rejected: "Ditolak",
};

export function hiraStateLabel(value: unknown): string {
  const raw = String(value ?? "");
  const key = raw.trim().toLowerCase().replace(/\s+/g, "_");
  return HIRA_STATE_LABEL_ID[key] ?? statusLabelId(value);
}

/**
 * Label tampil Bahasa Indonesia untuk nama field data — HANYA display.
 * Lookup data tetap `row[field]` dengan nama field asli; tabel ini tidak
 * pernah dipakai sebagai kunci query/body. Field tak dikenal tampil apa
 * adanya (identifier teknis) agar tidak menyembunyikan informasi.
 */
const FIELD_LABEL_ID: Record<string, string> = {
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
  purchaseDate: "Tanggal beli",
  lastInspectionOn: "Tanggal inspeksi terakhir",
  nextInspectionDue: "Jatuh tempo inspeksi berikutnya",
  lastAnnualInspectionOn: "Tanggal inspeksi tahunan terakhir",
  nextAnnualInspectionDue: "Jatuh tempo inspeksi tahunan berikutnya",
  key: "Kunci",
  ownerTenantUserId: "ID pemilik",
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
  isDraft: "Draf",
  active: "Aktif",
  size: "Ukuran",
};

/** Label display untuk satu nama field (lookup data tetap nama asli). */
export function fieldLabelId(field: string): string {
  return FIELD_LABEL_ID[field] ?? field;
}

export function toneForStatus(value: unknown): string {
  const key = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_");
  return TONE_BY_STATUS[key] ?? "new";
}

export function StatusBadge({
  value,
  tone,
  children,
}: {
  value?: unknown;
  tone?: string;
  children?: ReactNode;
}) {
  const label =
    children ??
    (value === null || value === undefined || value === "" ? null : statusLabelId(value));
  if (label === null || label === "") return null;
  return (
    <span className="hse-badge" data-tone={tone ?? toneForStatus(value ?? label)}>
      {label}
    </span>
  );
}

/* ------------------------------- DataTable ------------------------------- */

export type DataTableColumn = { key: string; label: ReactNode; className?: string };

export function DataTable({
  columns,
  children,
}: {
  columns: readonly DataTableColumn[];
  children: ReactNode;
}) {
  return (
    <div className="hse-table-wrap">
      <table className="hse-table">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} className={column.className}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/* ------------------------------ Pagination ------------------------------- */

export function Pagination({
  pageLabel,
  prevLabel = "Sebelumnya",
  nextLabel = "Berikutnya",
  prevDisabled = false,
  nextDisabled = false,
  onPrev,
  onNext,
}: {
  pageLabel: ReactNode;
  prevLabel?: string;
  nextLabel?: string;
  prevDisabled?: boolean;
  nextDisabled?: boolean;
  onPrev?: () => void;
  onNext?: () => void;
}) {
  return (
    <div className="hse-pagination">
      <button type="button" className="btn" disabled={prevDisabled} onClick={onPrev}>
        {prevLabel}
      </button>
      <span className="hse-pagination-info muted">{pageLabel}</span>
      <button type="button" className="btn" disabled={nextDisabled} onClick={onNext}>
        {nextLabel}
      </button>
    </div>
  );
}

/* ----------------------------- SA-HSE-0033 P4 ----------------------------- */

export type RiskBandView = { key: "low" | "medium" | "high"; label: string; count: number };

/**
 * Grafik batang sebaran risiko — CSS murni (NOL chart/CDN/SVG/inline style).
 *
 * Lebar batang dibagi 11 kelas diskrit (`data-step` 0..10 ≈ 10%) supaya
 * stylesheet tetap statis. Angka pasti (jumlah + persentase) tetap dibaca
 * sebagai teks, dan track dekoratif `aria-hidden` — pembaca layar mendapat
 * label + jumlah + persentase, bukan sekadar warna.
 */
export function RiskBars({
  bands,
  total,
}: {
  bands: readonly RiskBandView[];
  total: number;
}) {
  return (
    <div className="hse-risk-bars" role="group" aria-label="Sebaran tingkat risiko">
      {bands.map((band) => {
        const pct = total > 0 ? Math.round((band.count / total) * 100) : 0;
        const step = Math.min(10, Math.max(0, Math.round(pct / 10)));
        return (
          <div className="hse-risk-row" key={band.key}>
            <span className="hse-risk-label">{band.label}</span>
            <div className="hse-risk-track" aria-hidden="true">
              <div className="hse-risk-fill" data-band={band.key} data-step={step} />
            </div>
            <span className="hse-risk-value">
              {band.count} · {pct}%
            </span>
          </div>
        );
      })}
    </div>
  );
}

/* --------------------------- Empty / Notice / Toast ---------------------- */

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="muted hse-empty-state">{children}</p>;
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="muted">
      {children}
    </p>
  );
}

export type HseToastItem = {
  id?: string | number;
  kind: "success" | "error";
  text: string;
};
export type HseToast = HseToastItem | null;

/** Toast ditumpuk maks 3 (paling baru menang); sisanya dibuang dari tumpukan. */
export const HSE_TOAST_MAX = 3;
const TOAST_TIMEOUT_MS: Record<HseToastItem["kind"], number> = {
  success: 5_000,
  error: 8_000,
};

function HseToastItemView({
  item,
  onDismiss,
}: {
  item: HseToastItem;
  onDismiss: (item: HseToastItem) => void;
}) {
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  useEffect(() => {
    const timer = window.setTimeout(
      () => onDismissRef.current(item),
      TOAST_TIMEOUT_MS[item.kind],
    );
    return () => window.clearTimeout(timer);
    // Timer per item: hanya dibuat sekali saat item pertama tampil.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div
      className={`hse-toast hse-toast-${item.kind}`}
      role={item.kind === "error" ? "alert" : "status"}
    >
      <p className={`hse-toast-text hse-toast-text-${item.kind}`}>{item.text}</p>
      <button
        type="button"
        className="hse-toast-close"
        aria-label="Tutup notifikasi"
        onClick={() => onDismissRef.current(item)}
      >
        ×
      </button>
    </div>
  );
}

/**
 * Toast pojok kanan bawah (fixed, `hse-toast-stack` di styles.css, z-index
 * di atas modal) — bukan kartu inline di aliran halaman, jadi tidak
 * menggeser layout dan tidak menutupi tombol halaman (bisa ditutup ×,
 * auto-dismiss). API lama `{ toast }` tetap jalan: tanpa `onDismiss`,
 * penutupan dikelola internal komponen ini (referensi objek toast), jadi
 * pemanggil Karyawan/workspace tidak berubah. Pemanggil baru memakai
 * `toasts` (array maks 3) + `onDismiss` untuk mengendalikan tumpukan.
 */
export function ToastCard({
  toast,
  toasts,
  onDismiss,
}: {
  toast?: HseToast;
  toasts?: HseToastItem[];
  onDismiss?: (item: HseToastItem) => void;
}) {
  const [dismissedItem, setDismissedItem] = useState<HseToastItem | null>(null);
  const list = toasts ?? (toast ? [toast] : []);
  const visible = list
    .slice(-HSE_TOAST_MAX)
    .filter((item) => onDismiss || item !== dismissedItem);
  if (visible.length === 0) return null;
  const dismiss = (item: HseToastItem) => {
    if (onDismiss) onDismiss(item);
    else setDismissedItem(item);
  };
  return (
    <div className="hse-toast-stack">
      {visible.map((item, index) => (
        <HseToastItemView
          key={item.id ?? `${item.kind}:${item.text}:${index}`}
          item={item}
          onDismiss={dismiss}
        />
      ))}
    </div>
  );
}

/* ------------------------------ DetailField ------------------------------ */

export function DetailField({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="hse-detail-field">
      <div className="text-xs uppercase tracking-wide muted">{label}</div>
      <div className="mt-1 break-words">
        {value === null || value === undefined || value === ""
          ? "—"
          : typeof value === "boolean"
            ? value
              ? "Ya"
              : "Tidak"
            : String(value)}
      </div>
    </div>
  );
}
