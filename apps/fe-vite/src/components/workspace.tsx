/**
 * SA-HSE-0027 P1-NA — ruang kerja non-admin (D-N11 B): rute terpisah
 * `/workspace/insiden`, `/workspace/hira`, `/workspace/tindakan-korektif`
 * (tab bar lama dipindah ke nav atas; `/workspace` → `/workspace/insiden`).
 *
 * Insiden (pelapor, D-N1 A/D-N3 B/D-N7 A/D-N8 A), HIRA (crew
 * penandatangan, D-N1 B/D-N5 B), CAPA (owner, D-N4 A). Semua data lewat
 * endpoint G1 milik-sendiri `/v1/general/*` — guard sejati di BE Hono;
 * halaman ini hanya kosmetik/urutan tampil. Admin/HSE tidak memakai
 * halaman ini (D-N12 B): tampil pesan pengarah ke modul admin.
 * Mapping `tenant_users` MANUAL-ONLY (SA-HSE-0031): admin menambahkan
 * anggota dari halaman Organisasi; login tidak pernah membuat mapping.
 * Banner bila belum ditambahkan admin (`unmapped`) atau baris nonaktif
 * (`inactive`) — tanpa tombol hubungkan dan tanpa saran masuk ulang.
 *
 * Parity KOMPONEN & LAYOUT dengan modul admin (batch2-b22 + ui/shared):
 * PageHeader, FilterBar + StatusFilterSelect (state lokal, default "Semua",
 * KECUALI HIRA default "Aktif" SA-0033 P3; TANPA URL), DataTable, Pagination,
 * EmptyState/Notice, ToastCard, detail
 * card `DetailField` + `formatValue` (pola `DomainDetailPage`), dan
 * `IncidentFormModal` shared. Data tetap milik user sendiri (G1) dan aksi
 * dibatasi peran: edit/batal insiden selama `reported`, tanda tangan HIRA
 * milik sendiri, transisi CAPA owner — TANPA aksi admin (approve/reject/
 * verify/close). NOL dependency baru; NOL inline style.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { apiFetch } from "../lib/api";
import { useIsAdmin } from "../lib/use-is-admin";
import {
  INCIDENT_SEVERITIES,
  INCIDENT_TYPES,
  IncidentFormModal,
  emptyIncidentForm,
  formatIncidentDate,
  formatIncidentDateTime,
  incidentFormBody,
  incidentFormIssue,
  incidentReporterLabel,
  type IncidentFormValues,
} from "./incident-form";
import {
  emptyHiraForm,
  hiraFormBody,
  hiraFormIssue,
  HiraFormModal,
  type HiraFormValues,
} from "./hira-form";
import { SignaturePad } from "./signature-pad";
import { formatCapaValue } from "./capa-format";
import { formatInspectionValue } from "./inspection-format";
import { formatDocumentValue } from "./document-format";
import { formatEquipmentValue } from "./equipment-format";
import {
  ButtonGroup,
  DataTable,
  DetailField,
  EmptyState,
  FilterBar,
  FormField,
  Notice,
  PageHeader,
  Pagination,
  StatusBadge,
  StatusFilterSelect,
  ToastCard,
  actionLabel,
  fieldLabelId,
  hiraStateLabel,
  moduleLabel,
  statusLabelId,
  termLabel,
  type DataTableColumn,
} from "./ui/shared";

type Row = Record<string, any>;
type Toast = { kind: "success" | "error"; text: string } | null;
type Notify = (kind: "success" | "error", text: string) => void;
type MinePath = "incidents" | "hira" | "capa" | "inspections" | "documents" | "equipment";

const EMPTY = "—";
const PER_PAGE = 25;

/** Opsi status SAMA dengan modul admin (batch2-b22); `all` = "Semua". */
const INCIDENT_STATUS_OPTIONS = [
  "all", "reported", "under_investigation", "pending_review", "closed", "reopened",
] as const;
// SA-0033 P3: `active` = filter HIRA aktif (pending + unlocked + unfrozen +
// non-deleted). Tetap ada `all` agar crew bisa melihat SEMUA status miliknya.
const HIRA_STATUS_OPTIONS = ["all", "active", "draft", "pending", "approved", "rejected"] as const;
const CAPA_STATUS_OPTIONS = [
  "all", "open", "in_progress", "pending_verification", "closed", "cancelled",
] as const;
const INSPECTION_STATUS_OPTIONS = [
  "all", "draft", "in_progress", "submitted", "closed",
] as const;
const DOCUMENT_STATUS_OPTIONS = [
  "all", "draft", "under_review", "published", "archived",
] as const;
const EQUIPMENT_STATUS_OPTIONS = [
  "all", "in_service", "out_of_service", "in_repair", "lost", "retired",
] as const;

/** Field detail SAMA dengan halaman detail admin (batch2-b22). */
const INCIDENT_DETAIL_FIELDS = [
  "reference", "type", "severity", "status", "title", "description",
  "occurredAt", "location", "Dilaporkan oleh", "locked",
] as const;
const HIRA_DETAIL_FIELDS = [
  "reference", "jobScope", "occurredAt", "locationOnSite", "reviewStatus", "state",
  "signingRevision", "locked",
] as const;
const CAPA_DETAIL_FIELDS = [
  "reference", "title", "description", "severity", "status", "source",
  "ownerTenantUserId", "assignedOn", "dueOn", "rootCause", "actionTaken",
  "verificationRequired", "verifiedByTenantUserId", "verifiedAt",
  "verificationNotes", "closedAt", "locked",
] as const;
const INSPECTION_DETAIL_FIELDS = [
  "reference", "typeId", "status", "occurredAt", "siteOrgUnitId", "locationOnSite",
  "inspectorTenantUserId", "supervisorTenantUserId", "notes", "submittedAt",
  "submittedByTenantUserId", "closedAt", "closedByTenantUserId", "locked",
] as const;
const DOCUMENT_DETAIL_FIELDS = [
  "title", "key", "description", "typeId", "categoryId", "status",
  "ownerTenantUserId", "reviewFrequencyMonths", "nextReviewOn",
  "headerIssuedOn", "headerRevisedOn", "headerVersionLabel",
] as const;
const EQUIPMENT_DETAIL_FIELDS = [
  "assetTag", "name", "serialNumber", "status", "typeId", "categoryId",
  "departmentId", "manufacturer", "model", "ownership", "currentSiteOrgUnitId",
  "currentHolderPersonId", "isMissing", "notes",
] as const;
const DATE_FIELDS = new Set([
  "occurredAt", "assignedOn", "dueOn", "verifiedAt", "closedAt",
]);

function str(value: unknown): string {
  if (value === null || value === undefined || value === "") return EMPTY;
  return String(value);
}

/** Pesan error BE yang aman ditampil: message + issues/fields bila ada. */
function errorText(result: { status: number; data: any }, fallback: string): string {
  const err = result.data?.error;
  if (!err?.message) {
    if (result.status === 404) return "Data tidak ditemukan atau bukan milik Anda.";
    if (result.status === 403) return "Anda tidak memiliki akses untuk tindakan ini.";
    if (result.status === 0) return "Tidak dapat terhubung ke server. Coba lagi.";
    return fallback;
  }
  const details = err.details as Record<string, unknown> | undefined;
  const issues = Array.isArray(details?.issues)
    ? (details.issues as string[]).join(", ")
    : Array.isArray(details?.fields)
      ? (details.fields as string[]).join(", ")
      : "";
  return issues ? `${err.message} (${issues})` : String(err.message);
}

function toLocalInput(value: unknown): string {
  if (!value) return "";
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return "";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

/**
 * Display-only: enum/ISO mentah → label Indonesia. Kunci lookup tetap
 * `row[field]` asli, sama seperti `formatValue` di `DomainDetailPage`.
 */
function formatValue(field: string, value: unknown, row: Row): unknown {
  if (field === "Dilaporkan oleh") return incidentReporterLabel(row);
  if (field === "type") return INCIDENT_TYPES[String(value)] ?? str(value);
  if (field === "severity") return INCIDENT_SEVERITIES[String(value)] ?? str(value);
  if (field === "state" || field === "reviewStatus") {
    return hiraStateLabel(field === "state" ? value : (row.state ?? value));
  }
  if (field === "status") return statusLabelId(value);
  if (DATE_FIELDS.has(field)) return formatIncidentDateTime(value);
  return value;
}

/** Card detail pola `DomainDetailPage` (batch2-b22): grid `DetailField`. */
function DetailView({
  fields,
  row,
  formatValue: customFormatValue,
}: {
  fields: readonly string[];
  row: Row;
  formatValue?: (field: string, value: unknown, row: Row) => unknown;
}) {
  return (
    <section className="card grid gap-3 md:grid-cols-3">
      {fields.map((field) => (
        <DetailField
          key={field}
          label={field === "Dilaporkan oleh" ? termLabel("reportedBy") : fieldLabelId(field)}
          value={(customFormatValue ?? formatValue)(field, row[field], row)}
        />
      ))}
    </section>
  );
}

/** Daftar G1 milik-sendiri dengan pagination lokal (TANPA URL/history). */
function useMineList<T>(
  path: MinePath,
  status: string,
  page: number,
  enabled: boolean,
  notify: Notify,
  fallback: string,
) {
  const [rows, setRows] = useState<T[] | null>(null);
  const [total, setTotal] = useState(0);
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const search = new URLSearchParams({
      limit: String(PER_PAGE),
      offset: String((page - 1) * PER_PAGE),
    });
    // `all` tidak dikirim → endpoint memakai perilama lama (backward compatible).
    if (status !== "all") search.set("status", status);
    void apiFetch<{ data?: T[]; total?: number }>(`/general/${path}?${search.toString()}`).then((result) => {
      if (!alive) return;
      if (!result.ok) {
        notify("error", errorText(result, fallback));
        setRows([]);
        setTotal(0);
        return;
      }
      setRows(result.data?.data ?? []);
      setTotal(Number(result.data?.total ?? 0));
    });
    return () => {
      alive = false;
    };
  }, [path, status, page, enabled, nonce, notify, fallback]);
  return { rows, total, reload };
}

/** Kartu daftar + filter + tabel + empty state + pagination (pola admin). */
function MineListCard({
  title,
  options,
  status,
  onStatusChange,
  page,
  onPageChange,
  total,
  rows,
  titleKey,
  refKey = "reference",
  statusKey = "status",
  dateKey,
  dateLabel,
  dateFormat = "datetime",
  openLabel,
  onOpen,
  mapped,
  emptyText,
  actions,
  extraStatusCell,
  statusLabelOf,
}: {
  title: string;
  options: readonly string[];
  status: string;
  onStatusChange: (value: string) => void;
  page: number;
  onPageChange: (value: number) => void;
  total: number;
  rows: Row[] | null;
  titleKey: string;
  refKey?: string;
  statusKey?: string;
  dateKey: string;
  dateLabel: string;
  dateFormat?: "date" | "datetime";
  openLabel: string;
  onOpen: (id: string) => void;
  mapped: boolean;
  emptyText: string;
  actions?: React.ReactNode;
  extraStatusCell?: (row: Row) => React.ReactNode;
  statusLabelOf?: (value: string) => string;
}) {
  const columns: DataTableColumn[] = [
    { key: refKey, label: fieldLabelId(refKey) },
    { key: "title", label: fieldLabelId("title") },
    { key: "status", label: fieldLabelId("status") },
    { key: "date", label: dateLabel },
  ];
  return (
    <section className="card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{title}</h2>
        {actions}
      </div>
      <FilterBar ariaLabel={`Filter daftar ${title}`}>
        <StatusFilterSelect
          value={status}
          options={options}
          ariaLabel={`Filter status · ${title}`}
          labelOf={statusLabelOf}
          onChange={(value) => {
            onStatusChange(value);
            onPageChange(1);
          }}
        />
      </FilterBar>
      {!mapped ? (
        <EmptyState>Belum terhubung ke organisasi HSE.</EmptyState>
      ) : rows === null ? (
        <Notice>Memuat…</Notice>
      ) : rows.length === 0 ? (
        <EmptyState>{emptyText}</EmptyState>
      ) : (
        <DataTable columns={columns}>
          {rows.map((row) => (
            <tr key={String(row.id)}>
              <td>
                <button
                  type="button"
                  className="text-teal-700 underline dark:text-teal-300"
                  aria-label={`${openLabel} ${str(row[refKey] ?? row.id)}`}
                  onClick={() => onOpen(String(row.id))}
                >
                  {str(row[refKey] ?? row.id)}
                </button>
              </td>
              <td>{str(row[titleKey])}</td>
              <td>
                <StatusBadge
                  value={row[statusKey] ?? row.status}
                  children={statusKey === "state" ? hiraStateLabel(row[statusKey]) : undefined}
                />
                {extraStatusCell ? <span className="ml-2">{extraStatusCell(row)}</span> : null}
              </td>
              <td className="muted">
                {dateFormat === "date"
                  ? formatIncidentDate(row[dateKey] ?? row.createdAt)
                  : formatIncidentDateTime(row[dateKey] ?? row.createdAt)}
              </td>
            </tr>
          ))}
        </DataTable>
      )}
      <Pagination
        pageLabel={`Halaman ${page} · ${total}`}
        prevDisabled={page <= 1}
        nextDisabled={page * PER_PAGE >= total}
        onPrev={() => onPageChange(page - 1)}
        onNext={() => onPageChange(page + 1)}
      />
    </section>
  );
}

const inputClass = "w-full rounded-md border px-3 py-2";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <FormField label={label}>{children}</FormField>;
}

/* ------------------------------- Insiden ---------------------------------- */
function IncidentSection({ notify, mapped }: { notify: Notify; mapped: boolean }) {
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const { rows, total, reload } = useMineList<Row>(
    "incidents", status, page, mapped, notify, "Gagal memuat daftar insiden saya.",
  );

  const [form, setForm] = useState<IncidentFormValues>(emptyIncidentForm);
  const [saving, setSaving] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const reportTriggerRef = useRef<HTMLButtonElement>(null);

  const [detail, setDetail] = useState<Row | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editLocation, setEditLocation] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editOccurredAt, setEditOccurredAt] = useState("");
  const [editType, setEditType] = useState("injury");
  const [editSeverity, setEditSeverity] = useState("first_aid_only");
  const [busy, setBusy] = useState(false);

  const openReportModal = useCallback(() => {
    setForm(emptyIncidentForm());
    setReportOpen(true);
  }, []);

  const closeReportModal = useCallback(() => {
    if (saving) return;
    setReportOpen(false);
    setForm(emptyIncidentForm());
  }, [saving]);

  async function openDetail(id: string) {
    const result = await apiFetch<{ data?: Row }>(`/general/incidents/${id}`);
    if (!result.ok) {
      notify("error", errorText(result, "Gagal memuat detail insiden."));
      setDetail(null);
      return;
    }
    const data = result.data?.data ?? null;
    setDetail(data);
    if (data) {
      setEditTitle(String(data.title ?? ""));
      setEditLocation(String(data.location ?? ""));
      setEditDescription(String(data.description ?? ""));
      setEditOccurredAt(toLocalInput(data.occurredAt));
      setEditType(String(data.type ?? "injury"));
      setEditSeverity(String(data.severity ?? "first_aid_only"));
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const issue = incidentFormIssue(form);
    if (issue) {
      notify("error", issue);
      return;
    }
    setSaving(true);
    const result = await apiFetch("/general/incidents", {
      method: "POST",
      body: JSON.stringify(incidentFormBody(form)),
    });
    setSaving(false);
    if (!result.ok) {
      notify("error", errorText(result, "Gagal mengirim laporan insiden."));
      return;
    }
    notify("success", "Laporan insiden berhasil dibuat.");
    setForm(emptyIncidentForm());
    setReportOpen(false);
    setPage(1);
    void reload();
  }

  async function saveEdit() {
    if (!detail) return;
    if (!editTitle.trim()) {
      notify("error", "Judul wajib diisi.");
      return;
    }
    setBusy(true);
    const result = await apiFetch(`/general/incidents/${detail.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        type: editType,
        severity: editSeverity,
        title: editTitle.trim(),
        occurredAt: editOccurredAt ? new Date(editOccurredAt).toISOString() : undefined,
        location: editLocation.trim() || null,
        description: editDescription.trim() || null,
      }),
    });
    setBusy(false);
    if (!result.ok) {
      notify("error", errorText(result, "Gagal menyimpan perubahan laporan."));
      return;
    }
    notify("success", "Perubahan laporan tersimpan.");
    void openDetail(String(detail.id));
    void reload();
  }

  async function cancelReport() {
    if (!detail) return;
    if (!window.confirm(`Batalkan laporan ini? Laporan yang sudah berstatus ${statusLabelId("reported").toLowerCase()} akan dihapus.`)) {
      return;
    }
    setBusy(true);
    const result = await apiFetch(`/general/incidents/${detail.id}`, { method: "DELETE" });
    setBusy(false);
    if (!result.ok) {
      notify("error", errorText(result, "Gagal membatalkan laporan."));
      return;
    }
    notify("success", "Laporan dibatalkan.");
    setDetail(null);
    void reload();
  }

  return (
    <div className="space-y-4">
      <MineListCard
        title={`${moduleLabel("incidents")} saya`}
        options={INCIDENT_STATUS_OPTIONS}
        status={status}
        onStatusChange={(value) => { setStatus(value); setDetail(null); }}
        page={page}
        onPageChange={(value) => { setPage(value); setDetail(null); }}
        total={total}
        rows={rows}
        titleKey="title"
        statusKey="status"
        dateKey="occurredAt"
        dateLabel={termLabel("occurredAt")}
        openLabel={actionLabel("viewDetail")}
        onOpen={(id) => void openDetail(id)}
        mapped={mapped}
        emptyText={`Belum ada laporan. Klik “${actionLabel("reportIncident")}” untuk melapor.`}
        actions={(
          <button
            ref={reportTriggerRef}
            type="button"
            className="btn"
            disabled={!mapped}
            onClick={openReportModal}
          >
            {actionLabel("reportIncident")}
          </button>
        )}
      />

      {detail && (
        <div className="space-y-3">
          <DetailView fields={INCIDENT_DETAIL_FIELDS} row={detail} />
          <section className="card space-y-3">
            <h2 className="text-lg font-semibold">Detail laporan {str(detail.reference)}</h2>
            {String(detail.status) === "closed" && detail.rootCause ? (
              <p className="text-sm"><span className="font-medium">{fieldLabelId("rootCause")}: </span>{str(detail.rootCause)}</p>
            ) : (
              <p className="muted text-sm">Hasil investigasi ditampilkan setelah laporan selesai.</p>
            )}

            {String(detail.status) === "reported" && (
              <div className="space-y-3 border-t pt-3">
                <h3 className="font-semibold">{`${actionLabel("edit")} laporan`}</h3>
                <Field label={`${fieldLabelId("title")} *`}>
                  <input className={inputClass} value={editTitle} maxLength={240}
                    onChange={(e) => setEditTitle(e.target.value)} />
                </Field>
                <Field label={termLabel("incidentType")}>
                  <select className={inputClass} value={editType} onChange={(e) => setEditType(e.target.value)}>
                    {Object.entries(INCIDENT_TYPES).map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </Field>
                <Field label={fieldLabelId("severity")}>
                  <select className={inputClass} value={editSeverity} onChange={(e) => setEditSeverity(e.target.value)}>
                    {Object.entries(INCIDENT_SEVERITIES).map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                </Field>
                <Field label={fieldLabelId("occurredAt")}>
                  <input className={inputClass} type="datetime-local" value={editOccurredAt}
                    onChange={(e) => setEditOccurredAt(e.target.value)} />
                </Field>
                <Field label={fieldLabelId("location")}>
                  <input className={inputClass} value={editLocation} maxLength={500}
                    onChange={(e) => setEditLocation(e.target.value)} />
                </Field>
                <Field label={fieldLabelId("description")}>
                  <textarea className={inputClass} rows={3} maxLength={5000} value={editDescription}
                    onChange={(e) => setEditDescription(e.target.value)} />
                </Field>
                <ButtonGroup>
                  <button type="button" className="btn" disabled={busy} onClick={() => void saveEdit()}>
                    {actionLabel("saveChanges")}
                  </button>
                  <button type="button" className="btn" disabled={busy} onClick={() => void cancelReport()}>
                    {`${actionLabel("cancel")} laporan`}
                  </button>
                </ButtonGroup>
              </div>
            )}
          </section>
        </div>
      )}

      <IncidentFormModal
        open={reportOpen}
        title={`${actionLabel("reportIncident")} baru`}
        values={form}
        onChange={(name, value) => setForm((prev) => ({ ...prev, [name]: value }))}
        onSubmit={(e) => void submit(e)}
        onClose={closeReportModal}
        saving={saving}
        submitDisabled={!mapped}
        triggerRef={reportTriggerRef}
      />
    </div>
  );
}

/* --------------------------------- HIRA ----------------------------------- */
type HiraDetail = {
  assessment: Row;
  // SA-0033 P2: submitter tanpa `people` tidak punya signature sama sekali.
  isSubmitter?: boolean;
  role?: "submitter" | "signer" | "both";
  signingRevision: number;
  frozen: boolean;
  snapshot: unknown;
  hazards: Row[];
  tasks: Row[];
  ppe: Row[];
  questions: Row[];
  roster: Array<{ id: string; name: string; signedAt: string | null; isMine: boolean }>;
  mySignature: { id: string; revision: number; signedAt: string | null } | null;
  crewTotal: number;
  signed: number;
};

function HiraSection({ notify, mapped }: { notify: Notify; mapped: boolean }) {
  // SA-0033 P3 (D33-9=A): default "Aktif" — daftar yang terlihat tetap milik
  // submitter/crew sendiri; pilih "Semua" untuk semua status miliknya.
  const [status, setStatus] = useState("active");
  const [page, setPage] = useState(1);
  const { rows, total, reload } = useMineList<Row>(
    "hira", status, page, mapped, notify, `Gagal memuat daftar ${moduleLabel("hira").toLowerCase()} saya.`,
  );
  const [detail, setDetail] = useState<HiraDetail | null>(null);
  const [signing, setSigning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);

  // SA-0033 P2 — pengajuan draft milik sendiri.
  const [form, setForm] = useState<HiraFormValues>(emptyHiraForm);
  const [formSaving, setFormSaving] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const formTriggerRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [editJobScope, setEditJobScope] = useState("");
  const [editOccurredAt, setEditOccurredAt] = useState("");
  const [editLocation, setEditLocation] = useState("");

  const openForm = useCallback(() => {
    setForm(emptyHiraForm());
    setFormOpen(true);
  }, []);
  const closeForm = useCallback(() => {
    if (formSaving) return;
    setFormOpen(false);
    setForm(emptyHiraForm());
  }, [formSaving]);

  async function openDetail(id: string) {
    const result = await apiFetch<{ data?: HiraDetail }>(`/general/hira/${id}`);
    if (!result.ok) {
      notify("error", errorText(result, `Gagal memuat detail ${moduleLabel("hira").toLowerCase()}.`));
      setDetail(null);
      return;
    }
    const data = result.data?.data ?? null;
    setDetail(data);
    if (data) {
      setEditJobScope(String(data.assessment.jobScope ?? ""));
      setEditOccurredAt(toLocalInput(data.assessment.occurredAt));
      setEditLocation(String(data.assessment.locationOnSite ?? ""));
    }
    setSigning(false);
    setSignError(null);
  }

  async function createDraft(event: React.FormEvent) {
    event.preventDefault();
    const issue = hiraFormIssue(form);
    if (issue) {
      notify("error", issue);
      return;
    }
    setFormSaving(true);
    const result = await apiFetch<{ data?: Row }>("/general/hira", {
      method: "POST",
      body: JSON.stringify(hiraFormBody(form)),
    });
    setFormSaving(false);
    if (!result.ok) {
      notify("error", errorText(result, `Gagal mengajukan ${moduleLabel("hira").toLowerCase()}.`));
      return;
    }
    notify("success", `Draft ${moduleLabel("hira").toLowerCase()} berhasil dibuat. Lengkapi lalu kirim pengajuan.`);
    setForm(emptyHiraForm());
    setFormOpen(false);
    setPage(1);
    void reload();
    void openDetail(String((result.data?.data as Row | undefined)?.id ?? ""));
  }

  const canEditDraft =
    detail !== null && detail.isSubmitter === true && String(detail.assessment.state) === "draft";

  async function saveDraftEdit() {
    if (!detail || !canEditDraft) return;
    setBusy(true);
    const result = await apiFetch(`/general/hira/${detail.assessment.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        jobScope: editJobScope.trim(),
        occurredAt: editOccurredAt ? new Date(editOccurredAt).toISOString() : undefined,
        locationOnSite: editLocation.trim() || null,
      }),
    });
    setBusy(false);
    if (!result.ok) {
      notify("error", errorText(result, "Gagal menyimpan perubahan draft."));
      return;
    }
    notify("success", "Perubahan draft tersimpan.");
    void reload();
    void openDetail(String(detail.assessment.id));
  }

  async function submitDraft() {
    if (!detail || !canEditDraft) return;
    setBusy(true);
    const result = await apiFetch(`/general/hira/${detail.assessment.id}/submit`, { method: "POST" });
    setBusy(false);
    if (!result.ok) {
      notify("error", errorText(result, `Gagal mengirim pengajuan ${moduleLabel("hira").toLowerCase()}.`));
      return;
    }
    notify("success", `Pengajuan ${moduleLabel("hira").toLowerCase()} dikirim untuk ditinjau admin.`);
    void reload();
    void openDetail(String(detail.assessment.id));
  }

  async function cancelDraft() {
    if (!detail || !canEditDraft) return;
    if (!window.confirm(`Batalkan draft ${moduleLabel("hira").toLowerCase()} ini? Draft akan dihapus dari daftar Anda.`)) return;
    setBusy(true);
    const result = await apiFetch(`/general/hira/${detail.assessment.id}`, { method: "DELETE" });
    setBusy(false);
    if (!result.ok) {
      notify("error", errorText(result, `Gagal membatalkan draft ${moduleLabel("hira").toLowerCase()}.`));
      return;
    }
    notify("success", `Draft ${moduleLabel("hira").toLowerCase()} dibatalkan.`);
    setDetail(null);
    void reload();
  }

  async function saveSignature(ink: string) {
    if (!detail?.mySignature) return;
    setSaving(true);
    setSignError(null);
    const result = await apiFetch(`/general/hira/signatures/${detail.mySignature.id}/sign`, {
      method: "POST",
      body: JSON.stringify({ revision: detail.mySignature.revision, ink, reviewed: true }),
    });
    setSaving(false);
    if (!result.ok) {
      setSignError(errorText(result, "Gagal menyimpan tanda tangan."));
      return;
    }
    setSigning(false);
    notify("success", "Tanda tangan tersimpan. Terima kasih.");
    void reload();
    void openDetail(String(detail.assessment.id));
  }

  const canSign =
    detail !== null &&
    detail.mySignature !== null &&
    detail.frozen &&
    !detail.assessment.locked &&
    !detail.mySignature.signedAt;

  return (
    <div className="space-y-4">
      {/* SA-0033 P3: badge "Aktif" pada item aktif (definisi BE), tetap
          tampilkan label state + status tanda tangan milik sendiri. */}
      <MineListCard
        title={`${moduleLabel("hira")} saya`}
        options={HIRA_STATUS_OPTIONS}
        statusLabelOf={hiraStateLabel}
        status={status}
        onStatusChange={(value) => { setStatus(value); setDetail(null); }}
        page={page}
        onPageChange={(value) => { setPage(value); setDetail(null); }}
        total={total}
        rows={rows}
        titleKey="jobScope"
        statusKey="state"
        dateKey="occurredAt"
        dateLabel={termLabel("occurredAt")}
        openLabel={actionLabel("viewDetail")}
        onOpen={(id) => void openDetail(id)}
        mapped={mapped}
        emptyText={`Belum ada ${moduleLabel("hira").toLowerCase()}. Klik “${actionLabel("submitHira")}” untuk mengajukan.`}
        extraStatusCell={(row) => (
          <>
            {row.active === true ? (
              <StatusBadge value="active">{hiraStateLabel("active")}</StatusBadge>
            ) : null}
            <StatusBadge value={row.mySignature?.signedAt ? "signed" : "pending"} />
          </>
        )}
        actions={(
          <button
            ref={formTriggerRef}
            type="button"
            className="btn"
            disabled={!mapped}
            onClick={openForm}
          >
            {actionLabel("submitHira")}
          </button>
        )}
      />

      {detail && (
        <div className="space-y-3">
          <DetailView fields={HIRA_DETAIL_FIELDS} row={detail.assessment} />
          {detail.assessment.state === "draft" && (
            <Notice>Draft masih disusun dan belum bisa ditinjau.</Notice>
          )}
          {canEditDraft && (
            <section className="card space-y-3">
              <h2 className="text-lg font-semibold">{`${actionLabel("edit")} draft pengajuan`}</h2>
              <Field label={`${fieldLabelId("jobScope")} *`}>
                <textarea className={inputClass} rows={4} maxLength={5000} value={editJobScope}
                  onChange={(e) => setEditJobScope(e.target.value)} />
              </Field>
              <Field label={fieldLabelId("occurredAt")}>
                <input className={inputClass} type="datetime-local" value={editOccurredAt}
                  onChange={(e) => setEditOccurredAt(e.target.value)} />
              </Field>
              <Field label={fieldLabelId("locationOnSite")}>
                <input className={inputClass} value={editLocation} maxLength={500}
                  onChange={(e) => setEditLocation(e.target.value)} />
              </Field>
              <ButtonGroup>
                <button type="button" className="btn" disabled={busy} onClick={() => void saveDraftEdit()}>
                  {actionLabel("saveChanges")}
                </button>
                <button type="button" className="btn" disabled={busy} onClick={() => void submitDraft()}>
                  {`${actionLabel("send")} pengajuan`}
                </button>
                <button type="button" className="btn" disabled={busy} onClick={() => void cancelDraft()}>
                  {`${actionLabel("cancel")} draft`}
                </button>
              </ButtonGroup>
            </section>
          )}
          <section className="card space-y-3">
            <h2 className="text-lg font-semibold">
              Detail penilaian {str(detail.assessment.reference)} (revisi {detail.signingRevision})
            </h2>

            <div className="space-y-2 border-t pt-3">
              <h3 className="font-semibold">Isi penilaian (baca sebelum menandatangani)</h3>
              {detail.hazards.length > 0 && (
                <div>
                  <p className="font-medium text-sm">Bahaya &amp; pengendalian</p>
                  <ul className="list-disc pl-5 text-sm">
                    {detail.hazards.map((h, i) => (
                      <li key={String(h.id ?? i)}>
                        {str(h.name ?? h.hazardName)}
                        {h.standardControls ? ` — ${str(h.standardControls)}` : ""}
                        {h.specificControls ? ` — ${str(h.specificControls)}` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {detail.tasks.length > 0 && (
                <div>
                  <p className="font-medium text-sm">Tugas pekerjaan</p>
                  <ul className="list-disc pl-5 text-sm">
                    {detail.tasks.map((t, i) => (
                      <li key={String(t.id ?? i)}>
                        {str(t.description)}
                        {t.controls ? ` — ${str(t.controls)}` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {detail.ppe.length > 0 && (
                <div>
                  <p className="font-medium text-sm">{termLabel("apd")}</p>
                  <ul className="list-disc pl-5 text-sm">
                    {detail.ppe.map((p, i) => (
                      <li key={String(p.id ?? i)}>{str(p.name)}{p.answer ? ` — jawaban: ${str(p.answer)}` : ""}</li>
                    ))}
                  </ul>
                </div>
              )}
              {detail.questions.length > 0 && (
                <div>
                  <p className="font-medium text-sm">Pertanyaan penilaian</p>
                  <ul className="list-disc pl-5 text-sm">
                    {detail.questions.map((q, i) => (
                      <li key={String(q.id ?? i)}>{str(q.question)}{q.answer ? ` — jawaban: ${str(q.answer)}` : ""}</li>
                    ))}
                  </ul>
                </div>
              )}
              {detail.hazards.length === 0 && detail.tasks.length === 0 && detail.ppe.length === 0 &&
                detail.questions.length === 0 && detail.snapshot ? (
                <pre className="overflow-x-auto text-xs">{JSON.stringify(detail.snapshot, null, 2).slice(0, 4000)}</pre>
              ) : null}
              {detail.hazards.length === 0 && detail.tasks.length === 0 && detail.ppe.length === 0 &&
                detail.questions.length === 0 && !detail.snapshot && (
                <p className="muted text-sm">Isi penilaian belum tersedia untuk ditampilkan.</p>
              )}
            </div>

            <div className="space-y-2 border-t pt-3">
              <h3 className="font-semibold">
                {`${termLabel("crewRoster")} (${detail.signed}/${detail.crewTotal} selesai)`}
              </h3>
              <ul className="divide-y text-sm">
                {detail.roster.map((entry) => (
                  <li key={entry.id} className="flex flex-wrap items-center gap-3 py-2">
                    <span className="font-medium">{entry.name}</span>
                    {entry.isMine && <span className="muted">(Anda)</span>}
                    <span className="muted">
                      {entry.signedAt ? `Sudah — ${formatIncidentDateTime(entry.signedAt)}` : "Belum"}
                    </span>
                  </li>
                ))}
              </ul>
              {detail.mySignature?.signedAt ? (
                <p className="text-sm font-medium text-teal-700 dark:text-teal-300">
                  Anda sudah menandatangani revisi ini.
                </p>
              ) : canSign ? (
                <button type="button" className="btn" onClick={() => { setSignError(null); setSigning(true); }}>
                  Tanda tangan sekarang
                </button>
              ) : !detail.mySignature ? (
                <p className="muted text-sm">Anda tidak terdaftar sebagai penandatangan pada penilaian ini.</p>
              ) : (
                <p className="muted text-sm">Tanda tangan dibuka setelah admin memulai pengumpulan tanda tangan.</p>
              )}
            </div>
          </section>
        </div>
      )}

      {signing && detail && (
        <SignaturePad
          title={`${termLabel("signature")} ${moduleLabel("hira")}`}
          saving={saving}
          error={signError}
          onCancel={() => setSigning(false)}
          onSave={(ink) => void saveSignature(ink)}
        />
      )}

      <HiraFormModal
        open={formOpen}
        title={`${actionLabel("submitHira")} baru`}
        values={form}
        onChange={(name, value) => setForm((prev) => ({ ...prev, [name]: value }))}
        onSubmit={(e) => void createDraft(e)}
        onClose={closeForm}
        saving={formSaving}
        submitDisabled={!mapped}
        triggerRef={formTriggerRef}
      />
    </div>
  );
}

/* --------------------------------- CAPA ----------------------------------- */
function CapaSection({ notify, mapped }: { notify: Notify; mapped: boolean }) {
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const { rows, total, reload } = useMineList<Row>(
    "capa", status, page, mapped, notify, `Gagal memuat daftar ${moduleLabel("capa").toLowerCase()} saya.`,
  );
  const [detail, setDetail] = useState<Row | null>(null);
  const [actionTaken, setActionTaken] = useState("");
  const [verificationNotes, setVerificationNotes] = useState("");
  const [busy, setBusy] = useState(false);

  async function openDetail(id: string) {
    const result = await apiFetch<{ data?: Row }>(`/general/capa/${id}`);
    if (!result.ok) {
      notify("error", errorText(result, `Gagal memuat detail ${moduleLabel("capa").toLowerCase()}.`));
      setDetail(null);
      return;
    }
    const data = result.data?.data ?? null;
    setDetail(data);
    setActionTaken(String(data?.actionTaken ?? ""));
    setVerificationNotes("");
  }

  async function patch(body: Record<string, unknown>, successText: string) {
    if (!detail) return;
    setBusy(true);
    const result = await apiFetch(`/general/capa/${detail.id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    setBusy(false);
    if (!result.ok) {
      notify("error", errorText(result, `Gagal memperbarui ${moduleLabel("capa").toLowerCase()}.`));
      return;
    }
    notify("success", successText);
    const updated = (result.data as any)?.data as Row | undefined;
    if (updated) {
      setDetail(updated);
      setActionTaken(String(updated.actionTaken ?? actionTaken));
    }
    void reload();
  }

  const statusValue = detail ? String(detail.status) : "";

  return (
    <div className="space-y-4">
      <MineListCard
        title={`${moduleLabel("capa")} saya`}
        options={CAPA_STATUS_OPTIONS}
        status={status}
        onStatusChange={(value) => { setStatus(value); setDetail(null); }}
        page={page}
        onPageChange={(value) => { setPage(value); setDetail(null); }}
        total={total}
        rows={rows}
        titleKey="title"
        statusKey="status"
        dateKey="createdAt"
        dateLabel={fieldLabelId("createdAt")}
        openLabel={actionLabel("viewDetail")}
        onOpen={(id) => void openDetail(id)}
        mapped={mapped}
        emptyText={`Tidak ada ${moduleLabel("capa")} yang ditugaskan kepada Anda.`}
      />

      {detail && (
        <div className="space-y-3">
          <DetailView fields={CAPA_DETAIL_FIELDS} row={detail} formatValue={formatCapaValue} />
          <section className="card space-y-3">
            <h2 className="text-lg font-semibold">Detail {str(detail.reference)}</h2>

            {statusValue === "open" && (
              <div className="border-t pt-3">
                <button type="button" className="btn" disabled={busy}
                  onClick={() => void patch({ status: "in_progress" }, `${moduleLabel("capa")} mulai dikerjakan.`)}>
                  {actionLabel("startWork")}
                </button>
              </div>
            )}

            {statusValue === "in_progress" && (
              <div className="space-y-3 border-t pt-3">
                <Field label={fieldLabelId("actionTaken")}>
                  <textarea className={inputClass} rows={4} maxLength={5000} value={actionTaken}
                    onChange={(e) => setActionTaken(e.target.value)}
                    placeholder="Tuliskan perbaikan yang sudah/sedang dilakukan" />
                </Field>
                <Field label="Catatan untuk pemeriksa (saat kirim verifikasi)">
                  <textarea className={inputClass} rows={3} maxLength={5000} value={verificationNotes}
                    onChange={(e) => setVerificationNotes(e.target.value)}
                    placeholder="Opsional — ringkasan bukti/perbaikan untuk pemeriksa" />
                </Field>
                <ButtonGroup>
                  <button type="button" className="btn" disabled={busy}
                    onClick={() => void patch({ actionTaken: actionTaken.trim() || null }, "Progres tersimpan.")}>
                    {actionLabel("saveProgress")}
                  </button>
                  <button type="button" className="btn" disabled={busy}
                    onClick={() => void patch(
                      {
                        status: "pending_verification",
                        actionTaken: actionTaken.trim() || null,
                        verificationNotes: verificationNotes.trim() || null,
                      },
                      "Dikirim untuk verifikasi admin/HSE.",
                    )}>
                    {actionLabel("sendVerification")}
                  </button>
                </ButtonGroup>
              </div>
            )}

            {statusValue === "pending_verification" && (
              <p className="muted border-t pt-3 text-sm">
                Menunggu verifikasi admin/HSE. Anda tidak bisa mengubah tindakan ini selama proses verifikasi.
              </p>
            )}
            {statusValue === "closed" && (
              <p className="muted border-t pt-3 text-sm">{`${moduleLabel("capa")} ini sudah selesai.`}</p>
            )}
            {statusValue === "cancelled" && (
              <p className="muted border-t pt-3 text-sm">{`${moduleLabel("capa")} ini dibatalkan.`}</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

/* ------------------------------- Inspeksi --------------------------------- */
/**
 * SA-HSE-0036 B2 — header + transisi owner (`draft→in_progress→submitted`)
 * + catatan/lokasi. D36-2=A: tidak ada create sendiri; D36-4=A: lock/close/
 * buka-lagi tetap admin/HSE. Checklist menyusul di Fase F (tidak dipura-pura).
 */
function InspectionSection({ notify, mapped }: { notify: Notify; mapped: boolean }) {
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const { rows, total, reload } = useMineList<Row>(
    "inspections", status, page, mapped, notify, "Gagal memuat daftar inspeksi saya.",
  );
  const [detail, setDetail] = useState<Row | null>(null);
  const [notes, setNotes] = useState("");
  const [locationOnSite, setLocationOnSite] = useState("");
  const [busy, setBusy] = useState(false);

  async function openDetail(id: string) {
    const result = await apiFetch<{ data?: Row }>(`/general/inspections/${id}`);
    if (!result.ok) {
      notify("error", errorText(result, "Gagal memuat detail inspeksi."));
      setDetail(null);
      return;
    }
    const data = result.data?.data ?? null;
    setDetail(data);
    if (data) {
      setNotes(String(data.notes ?? ""));
      setLocationOnSite(String(data.locationOnSite ?? ""));
    }
  }

  async function patch(body: Record<string, unknown>, success: string) {
    if (!detail) return;
    setBusy(true);
    const result = await apiFetch(`/general/inspections/${detail.id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    setBusy(false);
    if (!result.ok) {
      notify("error", errorText(result, "Gagal memperbarui inspeksi."));
      return;
    }
    notify("success", success);
    await openDetail(String(detail.id));
    void reload();
  }

  const statusValue = detail ? String(detail.status) : "";

  return (
    <div className="space-y-4">
      <MineListCard
        title={`${moduleLabel("inspections")} saya`}
        options={INSPECTION_STATUS_OPTIONS}
        status={status}
        onStatusChange={(value) => { setStatus(value); setDetail(null); }}
        page={page}
        onPageChange={(value) => { setPage(value); setDetail(null); }}
        total={total}
        rows={rows}
        titleKey="title"
        statusKey="status"
        dateKey="occurredAt"
        dateLabel={fieldLabelId("occurredAt")}
        openLabel={actionLabel("viewDetail")}
        onOpen={(id) => void openDetail(id)}
        mapped={mapped}
        emptyText={`Belum ada ${moduleLabel("inspections").toLowerCase()} yang ditugaskan kepada Anda.`}
      />

      {detail && (
        <div className="space-y-3">
          <DetailView fields={INSPECTION_DETAIL_FIELDS} row={detail} formatValue={formatInspectionValue} />
          <section className="card space-y-3">
            <h2 className="text-lg font-semibold">Detail {str(detail.reference)}</h2>
            <p className="muted text-sm">Isian daftar periksa menyusul pada pembaruan berikutnya.</p>
            {detail.locked && (
              <p className="text-sm">Inspeksi ini terkunci oleh admin/HSE; isi tidak dapat diubah.</p>
            )}

            {statusValue === "draft" && !detail.locked && (
              <div className="border-t pt-3">
                <button type="button" className="btn" disabled={busy}
                  onClick={() => void patch({ status: "in_progress" }, `${moduleLabel("inspections")} mulai dikerjakan.`)}>
                  {actionLabel("startWork")}
                </button>
              </div>
            )}

            {statusValue === "in_progress" && !detail.locked && (
              <div className="space-y-3 border-t pt-3">
                <Field label={fieldLabelId("locationOnSite")}>
                  <input className={inputClass} value={locationOnSite} maxLength={500}
                    onChange={(e) => setLocationOnSite(e.target.value)} />
                </Field>
                <Field label={fieldLabelId("notes")}>
                  <textarea className={inputClass} rows={4} maxLength={5000} value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Tuliskan hasil/catatan pemeriksaan" />
                </Field>
                <ButtonGroup>
                  <button type="button" className="btn" disabled={busy}
                    onClick={() => void patch(
                      { notes: notes.trim() || null, locationOnSite: locationOnSite.trim() || null },
                      "Progres tersimpan.",
                    )}>
                    {actionLabel("saveProgress")}
                  </button>
                  <button type="button" className="btn" disabled={busy}
                    onClick={() => void patch(
                      {
                        status: "submitted",
                        notes: notes.trim() || null,
                        locationOnSite: locationOnSite.trim() || null,
                      },
                      "Dikirim untuk penutupan admin/HSE.",
                    )}>
                    {actionLabel("send")}
                  </button>
                </ButtonGroup>
              </div>
            )}

            {statusValue === "submitted" && (
              <p className="muted border-t pt-3 text-sm">
                Sudah dikirim — menunggu penutupan admin/HSE.
              </p>
            )}
            {statusValue === "closed" && (
              <p className="muted border-t pt-3 text-sm">{`${moduleLabel("inspections")} ini sudah selesai.`}</p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

/* -------------------------------- Dokumen --------------------------------- */
/**
 * SA-HSE-0036 C (D36-8=A, D36-6 ditunda) — dokumen milik saya, BACA-SAJA:
 * tanpa tombol status/create, tanpa unduh versi/ack (Fase E).
 */
function DocumentSection({ notify, mapped }: { notify: Notify; mapped: boolean }) {
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const { rows, total } = useMineList<Row>(
    "documents", status, page, mapped, notify, "Gagal memuat daftar dokumen saya.",
  );
  const [detail, setDetail] = useState<Row | null>(null);

  async function openDetail(id: string) {
    const result = await apiFetch<{ data?: Row }>(`/general/documents/${id}`);
    if (!result.ok) {
      notify("error", errorText(result, "Gagal memuat detail dokumen."));
      setDetail(null);
      return;
    }
    setDetail(result.data?.data ?? null);
  }

  return (
    <div className="space-y-4">
      <MineListCard
        title={`${moduleLabel("documents")} saya`}
        options={DOCUMENT_STATUS_OPTIONS}
        status={status}
        onStatusChange={(value) => { setStatus(value); setDetail(null); }}
        page={page}
        onPageChange={(value) => { setPage(value); setDetail(null); }}
        total={total}
        rows={rows}
        titleKey="title"
        refKey="key"
        statusKey="status"
        dateKey="nextReviewOn"
        dateLabel="Tinjauan berikutnya"
        dateFormat="date"
        openLabel={actionLabel("viewDetail")}
        onOpen={(id) => void openDetail(id)}
        mapped={mapped}
        emptyText={`Belum ada ${moduleLabel("documents").toLowerCase()} yang ditugaskan kepada Anda.`}
      />
      {detail && (
        <div className="space-y-3">
          <DetailView fields={DOCUMENT_DETAIL_FIELDS} row={detail} formatValue={formatDocumentValue} />
          <section className="card space-y-2">
            <h2 className="text-lg font-semibold">Detail {str(detail.key)}</h2>
            <p className="muted text-sm">Dokumen terkendali dikelola admin/HSE. Unduhan versi dan tanda-terima menyusul.</p>
          </section>
        </div>
      )}
    </div>
  );
}

/* ------------------------------- Peralatan -------------------------------- */
/**
 * SA-HSE-0036 D (D36-9/D36-11 ditunda) — peralatan di tangan `people` saya,
 * BACA-SAJA: tanpa tombol status/create/lapor hilang/checkout/WO (Fase G).
 * Tanpa `people` tertaut sesi → daftar kosong + banner (fail-closed).
 */
function EquipmentSection({
  notify,
  mapped,
  personIds,
}: {
  notify: Notify;
  mapped: boolean;
  personIds: readonly string[];
}) {
  const [status, setStatus] = useState("all");
  const [page, setPage] = useState(1);
  const { rows, total } = useMineList<Row>(
    "equipment", status, page, mapped, notify, "Gagal memuat daftar peralatan saya.",
  );
  const [detail, setDetail] = useState<Row | null>(null);

  async function openDetail(id: string) {
    const result = await apiFetch<{ data?: Row }>(`/general/equipment/${id}`);
    if (!result.ok) {
      notify("error", errorText(result, "Gagal memuat detail peralatan."));
      setDetail(null);
      return;
    }
    setDetail(result.data?.data ?? null);
  }

  return (
    <div className="space-y-4">
      {mapped && personIds.length === 0 && (
        <section className="card space-y-2" role="alert">
          <p className="font-medium">Belum ada data orang (people) yang tertaut ke akun Anda. Hubungi admin HSE agar peralatan yang Anda pegang dapat ditampilkan.</p>
        </section>
      )}
      <MineListCard
        title={`${moduleLabel("equipment")} saya`}
        options={EQUIPMENT_STATUS_OPTIONS}
        status={status}
        onStatusChange={(value) => { setStatus(value); setDetail(null); }}
        page={page}
        onPageChange={(value) => { setPage(value); setDetail(null); }}
        total={total}
        rows={rows}
        titleKey="name"
        refKey="assetTag"
        statusKey="status"
        dateKey="createdAt"
        dateLabel={fieldLabelId("createdAt")}
        openLabel={actionLabel("viewDetail")}
        onOpen={(id) => void openDetail(id)}
        mapped={mapped}
        emptyText={`Belum ada ${moduleLabel("equipment").toLowerCase()} yang tercatat dipegang oleh Anda.`}
      />
      {detail && (
        <div className="space-y-3">
          <DetailView fields={EQUIPMENT_DETAIL_FIELDS} row={detail} formatValue={formatEquipmentValue} />
          <section className="card space-y-2">
            <h2 className="text-lg font-semibold">Detail {str(detail.assetTag)}</h2>
            <p className="muted text-sm">Peralatan terkendali dikelola admin/HSE. Pembaruan status dan pemegang dilakukan dari modul admin.</p>
          </section>
        </div>
      )}
    </div>
  );
}

/* --------------------------------- Halaman -------------------------------- */
/**
 * Satu shell bersama untuk ketiga rute seksi: header, banner mapping,
 * toast, dan admin-check (D-N12 B). Tab bar tidak lagi dirender di sini —
 * pemilihan seksi ada di nav atas (`AppNav`). Filter status tetap state lokal
 * tiap seksi (TANPA URL), sama seperti sebelumnya.
 */
function WorkspaceShell({
  renderSection,
}: {
  renderSection: (notify: Notify, mapped: boolean, personIds: readonly string[]) => React.ReactNode;
}) {
  const isAdmin = useIsAdmin();
  const [toast, setToast] = useState<Toast>(null);
  const [mapped, setMapped] = useState<boolean | null>(null);
  const [personIds, setPersonIds] = useState<readonly string[]>([]);
  // SA-HSE-0031 — bedakan banner: `inactive` (baris ada, nonaktif)
  // vs `unmapped` (belum ditambahkan admin). /me/mapping read-only.
  const [mappingStatus, setMappingStatus] = useState<string | null>(null);

  const notify = useCallback<Notify>((kind, text) => {
    setToast({ kind, text });
  }, []);

  useEffect(() => {
    let alive = true;
    void apiFetch<{ mapped?: boolean; status?: string; personIds?: string[] }>("/general/me/mapping").then((result) => {
      if (!alive) return;
      if (result.ok) {
        setMapped(result.data?.mapped === true);
        setPersonIds(Array.isArray(result.data?.personIds) ? result.data.personIds : []);
        setMappingStatus(
          typeof result.data?.status === "string" ? result.data.status : null,
        );
      } else {
        // Admin/HSE (403 D-N12) atau mapping nonaktif — banner di bawah.
        setMapped(false);
      }
    });
    return () => {
      alive = false;
    };
  }, []);

  if (isAdmin === true) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <PageHeader title="Ruang kerja saya" />
        <section className="card space-y-3">
          <p>
            Halaman ini khusus pengguna non-admin. Sebagai admin/HSE, gunakan modul
            {` ${moduleLabel("incidents")}, ${moduleLabel("hira")}, ${moduleLabel("inspections")}, ${moduleLabel("capa")}, ${moduleLabel("documents")}, dan ${moduleLabel("equipment")} `}dari menu utama.
          </p>
          <Link to={"/dashboard" as never} className="btn">Ke beranda</Link>
        </section>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader
        title="Ruang kerja saya"
        description={`${actionLabel("reportIncident")}, ${termLabel("signature")} ${moduleLabel("hira")}, kerjakan ${moduleLabel("inspections")} dan ${moduleLabel("capa")}, serta lihat ${moduleLabel("documents")} dan ${moduleLabel("equipment")} milik Anda.`}
      />

      {mapped === false && mappingStatus === "inactive" && (
        <section className="card space-y-2" role="alert">
          <p className="font-medium">Keanggotaan Anda di organisasi HSE tidak aktif. Hubungi admin HSE.</p>
        </section>
      )}

      {mapped === false && mappingStatus !== "inactive" && (
        <section className="card space-y-2" role="alert">
          <p className="font-medium">Akun Anda belum terhubung ke organisasi HSE. Hubungi admin HSE agar ditambahkan.</p>
        </section>
      )}

      <ToastCard toast={toast} />

      {mapped !== null
        ? renderSection(notify, mapped, personIds)
        : <EmptyState>Memuat…</EmptyState>}
    </div>
  );
}

export function WorkspaceIncidentPage() {
  return <WorkspaceShell renderSection={(notify, mapped) => <IncidentSection notify={notify} mapped={mapped} />} />;
}

export function WorkspaceHiraPage() {
  return <WorkspaceShell renderSection={(notify, mapped) => <HiraSection notify={notify} mapped={mapped} />} />;
}

export function WorkspaceCapaPage() {
  return <WorkspaceShell renderSection={(notify, mapped) => <CapaSection notify={notify} mapped={mapped} />} />;
}

export function WorkspaceInspectionPage() {
  return <WorkspaceShell renderSection={(notify, mapped) => <InspectionSection notify={notify} mapped={mapped} />} />;
}

export function WorkspaceDocumentPage() {
  return <WorkspaceShell renderSection={(notify, mapped) => <DocumentSection notify={notify} mapped={mapped} />} />;
}

export function WorkspaceEquipmentPage() {
  return <WorkspaceShell
    renderSection={(notify, mapped, personIds) => (
      <EquipmentSection notify={notify} mapped={mapped} personIds={personIds} />
    )}
  />;
}
