/**
 * B2-3 — 30 halaman code-based: inspections (10) + equipment (14) +
 * locations (6) (SA-HSE-0012 §6/§7.2). URL identik dengan page Next lama
 * (`[x]` → `$x`, group `(app)` → pathless layout + <Outlet/>).
 *
 * Sama seperti B2-2: UI/UX mengikuti source lama (judul, card, sub-nav);
 * HANYA pengambilan data yang berubah RSC → fetch same-origin `/v1/*`.
 * NOL next/*, NOL "use client", NOL secret/kredensial di bundle, NOL dep baru.
 * Guard SEJATI tetap di BE Hono (`admin` + `HSE`); FE hanya redirect tipis.
 */
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { apiFetch } from "../lib/api";
import { listEntity } from "../lib/data";
import { DetailExport, ListExport, SpecialExport } from "./batch2-b26";
import { formatIncidentDateTime } from "./incident-form";
import { formatInspectionValue } from "./inspection-format";
import { formatEquipmentValue } from "./equipment-format";
import { HseCreateModal } from "./hse-create-modal";
import { HseSubNavTabs as SubNav } from "./hse-module-tabs";
import { ButtonGroup, DataTable, DetailField, EmptyState, FilterBar, Notice as SharedNotice, PageHeader, Pagination as SharedPagination, StatusBadge as SharedStatusBadge, StatusFilterSelect, actionLabel, fieldLabelId, statusLabelId, termLabel } from "./ui/shared";

type Row = Record<string, unknown>;
type WorkflowAction = { to: string; label: string; confirm?: string };
type ToggleSpec = {
  field: string;
  label: string;
  onLabel?: string;
  offLabel?: string;
  confirm?: (row: Row) => string | undefined;
  hint?: (row: Row) => string | null;
};
type ApiErrorBody = {
  error?: {
    message?: string;
    details?: { allowed?: unknown[]; reason?: string; fields?: string[]; issues?: string[] };
  };
};
const EMPTY = "—";

/** Pesan error server (409 locked_required / invalid_transition / 400 issues) terbaca di UI. */
function serverErrorMessage(result: { ok: boolean; data: unknown }, fallback: string): string {
  const err = (result.data as ApiErrorBody | null)?.error;
  if (!err?.message) return fallback;
  const allowed = err.details?.allowed;
  const parts: string[] = [];
  if (allowed && allowed.length > 0) parts.push(`allowed: ${allowed.join(", ")}`);
  if (err.details?.reason) parts.push(`reason: ${err.details.reason}`);
  if (err.details?.fields?.length) parts.push(err.details.fields.join(", "));
  if (err.details?.issues?.length) parts.push(err.details.issues.join(", "));
  return `${err.message}${parts.length > 0 ? ` (${parts.join("; ")})` : ""}`;
}

function str(value: unknown, fallback = EMPTY): string {
  if (value === null || value === undefined || value === "") return fallback;
  if (typeof value === "boolean") return value ? "Ya" : "Tidak";
  return String(value);
}

function titleOf(row: Row): string {
  return str(row.title ?? row.name ?? row.assetTag ?? row.reference ?? row.code ?? row.id, EMPTY);
}

/* ------------------------------ data hooks -------------------------------- */
function useList(entity: string, query: { q?: string; status?: string; page?: number } = {}) {
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    void listEntity(entity, {
      limit: 25,
      offset: ((query.page ?? 1) - 1) * 25,
      q: query.q,
      status: query.status,
    }).then(({ data }) => {
      if (!active) return;
      setRows(data?.data ?? []);
      setTotal(data?.total ?? 0);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [entity, query.q, query.page, query.status, nonce]);
  return { rows, total, loading, reload };
}

function useDetail(entity: string, id: string) {
  const [row, setRow] = useState<Row | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  useEffect(() => {
    let active = true;
    setLoading(true);
    void apiFetch<{ data: Row }>(`/${entity}/${id}`).then(({ data }) => {
      if (!active) return;
      setRow(data?.data ?? null);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [entity, id, nonce]);
  return { row, loading, reload };
}

async function mutate(
  entity: string,
  id: string | null,
  body: Record<string, unknown>,
  method: "POST" | "PATCH" = "PATCH",
) {
  return apiFetch<{ data: Row }>(id ? `/${entity}/${id}` : `/${entity}`, {
    method,
    body: JSON.stringify(body),
  });
}

// Status tidak dibaca dari URL — state lokal halaman, param request saat fetch.
function listQuery() {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  return {
    q: search.q ? String(search.q) : undefined,
    page: search.page ? Number(search.page) || 1 : 1,
  };
}

function setQuery(basePath: string, patch: Record<string, string | undefined>) {
  const params = new URLSearchParams(window.location.search);
  for (const [key, value] of Object.entries(patch)) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  const qs = params.toString();
  window.location.assign(`${basePath}${qs ? `?${qs}` : ""}`);
}

/* ----------------------------- shared UI --------------------------------- */
function PageHead({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return <PageHeader title={title} description={description} actions={actions} />;
}

function StatusBadge({ value }: { value: unknown }) {
  if (!value) return null;
  return <SharedStatusBadge value={value} />;
}

function Notice({ children }: { children: ReactNode }) {
  return <SharedNotice>{children}</SharedNotice>;
}

function Pagination({ basePath, page, total }: { basePath: string; page: number; total: number }) {
  return (
    <SharedPagination
      pageLabel={`Halaman ${page} · ${total}`}
      prevLabel="Sebelumnya"
      nextLabel="Berikutnya"
      prevDisabled={page <= 1}
      nextDisabled={page * 25 >= total}
      onPrev={() => setQuery(basePath, { page: String(page - 1) })}
      onNext={() => setQuery(basePath, { page: String(page + 1) })}
    />
  );
}

type Column = { key: string; label: string; link?: boolean; format?: (row: Row) => unknown };

function RecordTable({ rows, basePath, detailBasePath, columns }: {
  rows: Row[];
  basePath: string;
  detailBasePath?: string;
  columns: Column[];
}) {
  const linkBase = detailBasePath ?? basePath;
  if (rows.length === 0) return <EmptyState>Tidak ada data.</EmptyState>;
  return (
    <DataTable columns={columns}>
      {rows.map((row) => (
        <tr key={str(row.id, String(Math.random()))}>
          {columns.map((column) => (
            <td key={column.key} className={column.key === "email" ? "hse-table-cell-email" : undefined}>
              {column.link ? (
                <Link to={`${linkBase}/${str(row.id)}` as never} className="text-teal-700 underline dark:text-teal-300">
                  {str(row[column.key])}
                </Link>
              ) : column.key === "status" ? (
                <StatusBadge value={row.status} />
              ) : (
                <span className="muted">{str(column.format ? column.format(row) : row[column.key])}</span>
              )}
            </td>
          ))}
        </tr>
      ))}
    </DataTable>
  );
}

function Field({ label, value }: { label: string; value: unknown }) {
  return <DetailField label={label} value={value} />;
}

/* ------------------------------- list page -------------------------------- */
type ListSpec = {
  title: string;
  description?: string;
  entity: string;
  basePath: string;
  // SA-HSE-0036 Fase A — opsional: base link detail bila beda dari basePath list.
  detailBasePath?: string;
  statuses?: readonly string[];
  columns: Column[];
  nav: { label: string; href: string }[];
  createLabel?: string;
  createFields?: {
    name: string;
    label: string;
    required?: boolean;
    type?: string;
    options?: readonly { value: string; label: string }[];
  }[];
};

function DomainListPage({ spec }: { spec: ListSpec }) {
  const query = listQuery();
  const [status, setStatus] = useState("all");
  const { rows, total, loading, reload } = useList(spec.entity, { ...query, status });
  // Modal create lokal: URL tidak berubah (tetap /inspections dll).
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    const body: Record<string, unknown> = {};
    for (const field of spec.createFields ?? []) {
      const value = form[field.name]?.trim();
      if (value) body[field.name] = value;
    }
    const result = await mutate(spec.entity, null, body, "POST");
    setSaving(false);
    if (!result.ok) {
      setMessage(serverErrorMessage(result, "Gagal menyimpan. Periksa isian dan coba lagi."));
      return;
    }
    setForm({});
    setMessage("Tersimpan.");
    setCreateOpen(false);
    reload();
  }

  return (
    <div className="space-y-5">
      <PageHead
        title={spec.title}
        description={spec.description}
        actions={spec.createFields ? (
          <button type="button" className="btn" onClick={() => setCreateOpen(true)}>
            {spec.createLabel ?? "Baru"}
          </button>
        ) : undefined}
      />
      <SubNav items={spec.nav} />
      <ListExport basePath={spec.basePath} />
      {createOpen && (
        <HseCreateModal
          title={`${spec.createLabel ?? "Baru"} · ${spec.title}`}
          fields={spec.createFields ?? []}
          values={form}
          onChange={(name, value) => setForm((prev) => ({ ...prev, [name]: value }))}
          onSubmit={submit}
          onClose={() => setCreateOpen(false)}
          saving={saving}
          message={message}
        />
      )}
      <section className="card space-y-4">
        <FilterBar>
          <input
            type="search"
            className="flex-1 rounded-md border px-3 py-2"
            placeholder="Cari…"
            aria-label="Cari"
            defaultValue={query.q ?? ""}
            onKeyDown={(event) => {
              if (event.key === "Enter") setQuery(spec.basePath, { q: event.currentTarget.value || undefined, page: undefined });
            }}
          />
          {spec.statuses && <StatusFilterSelect value={status} options={spec.statuses} onChange={setStatus} />}
        </FilterBar>
        {loading ? <Notice>Memuat…</Notice> : <RecordTable rows={rows} basePath={spec.basePath} detailBasePath={spec.detailBasePath} columns={spec.columns} />}
        <Pagination basePath={spec.basePath} page={query.page} total={total} />
      </section>
    </div>
  );
}

/* ------------------------------ detail page ------------------------------- */
/**
 * SA-HSE-0034 §8 — `actions` aditif (equipment tetap memakai `statuses`);
 * pesan error server (409 `invalid_transition` / `locked_required` / `locked`)
 * ditampilkan apa adanya supaya pengguna tahu tindakan yang dibutuhkan.
 */
function DomainDetailPage({
  entity,
  basePath,
  title,
  fields,
  workflow,
  toggle,
  formatValue,
}: {
  entity: string;
  basePath: string;
  title: string;
  fields: string[];
  formatValue?: (field: string, value: unknown, row: Row) => unknown;
  workflow?: {
    field: string;
    statuses?: readonly string[];
    actions?: Record<string, readonly WorkflowAction[]>;
  };
  toggle?: ToggleSpec;
}) {
  const params = useParams({ strict: false }) as { id?: string };
  const id = params.id ?? "";
  const { row, loading, reload } = useDetail(entity, id);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function transition(status: string) {
    setBusy(true);
    setMessage("");
    const result = await mutate(entity, id, { [workflow?.field ?? "status"]: status });
    setBusy(false);
    setMessage(result.ok ? `Status → ${statusLabelId(status)}` : serverErrorMessage(result, "Gagal mengubah status."));
    if (result.ok) reload();
  }

  async function flip() {
    if (!toggle || !row) return;
    const confirm = toggle.confirm?.(row);
    if (confirm && !window.confirm(confirm)) return;
    setBusy(true);
    setMessage("");
    const result = await mutate(entity, id, { [toggle.field]: !row[toggle.field] });
    setBusy(false);
    setMessage(result.ok ? `${toggle.label} → ${!row[toggle.field] ? "ya" : "tidak"}` : serverErrorMessage(result, "Gagal menyimpan."));
    if (result.ok) reload();
  }

  const toggleHint = toggle && row ? toggle.hint?.(row) ?? null : null;

  return (
    <div className="space-y-5">
      <PageHead title={row ? titleOf(row) : title} actions={<Link to={basePath as never} className="btn">Kembali</Link>} />
      <DetailExport basePath={basePath} id={id} />
      {loading ? (
        <Notice>Memuat…</Notice>
      ) : !row ? (
        <Notice>Data tidak ditemukan.</Notice>
      ) : (
        <>
          <section className="card grid gap-3 md:grid-cols-3">
            {fields.map((field) => (
              <Field
                key={field}
                label={fieldLabelId(field)}
                value={formatValue ? formatValue(field, row[field], row) : row[field]}
              />
            ))}
          </section>
          {workflow && (
            <section className="card space-y-3">
              <h2 className="text-lg font-semibold">Alur kerja · {statusLabelId(row[workflow.field])}</h2>
              <ButtonGroup>
                {workflow.actions ? (
                  (workflow.actions[String(row[workflow.field])] ?? []).map((action) => (
                    <button
                      key={action.to}
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => {
                        if (action.confirm && !window.confirm(action.confirm)) return;
                        void transition(action.to);
                      }}
                    >
                      {action.label}
                    </button>
                  ))
                ) : (
                  (workflow.statuses ?? []).map((status) => (
                    <button key={status} type="button" className="btn" disabled={busy} onClick={() => void transition(status)}>
                      {statusLabelId(status)}
                    </button>
                  ))
                )}
              </ButtonGroup>
            </section>
          )}
          {toggle && (
            <section className="card space-y-3">
              <h2 className="text-lg font-semibold">{toggle.label}</h2>
              {toggleHint ? (
                <p className="muted">{toggleHint}</p>
              ) : (
                <button type="button" className="btn" disabled={busy} onClick={() => void flip()}>
                  {row[toggle.field]
                    ? toggle.onLabel ?? "Nonaktifkan"
                    : toggle.offLabel ?? "Aktifkan"}
                </button>
              )}
            </section>
          )}
          {message && <Notice>{message}</Notice>}
        </>
      )}
    </div>
  );
}

/* -------------------------- new redirect (kompat) ------------------------- */
function NewRedirect({ to }: { to: string }) {
  useEffect(() => {
    window.location.replace(to);
  }, [to]);
  return (
    <div className="page">
      <div className="card"><h1>Nathara HSE</h1><p className="muted">Membuka formulir…</p></div>
    </div>
  );
}

/* ----------------------------- module stub -------------------------------- */
function ModulePage({ title, description, nav, back }: { title: string; description: string; nav?: { label: string; href: string }[]; back: string }) {
  return (
    <div className="space-y-5">
      <PageHead title={title} actions={<Link to={back as never} className="btn">Kembali</Link>} />
      {nav && <SubNav items={nav} />}
      <section className="card"><p>{description}</p></section>
    </div>
  );
}

/* --------------------------- QR / scan pages ------------------------------ */
function EquipmentQrPage() {
  const params = useParams({ strict: false }) as { id?: string };
  const id = params.id ?? "";
  const { row, loading } = useDetail("equipment", id);
  // Token/ids dari sheet bulk-QR diteruskan apa adanya ke BE; FE tidak
  // membuat QR/PDF — hanya meneruskan query same-origin.
  const sheetQuery = typeof window === "undefined" ? "" : window.location.search;
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHead title="Label QR peralatan" actions={<Link to={`/equipment/${id}` as never} className="btn">Kembali ke peralatan</Link>} />
      <SpecialExport title="Cetak label QR (via BE)" items={[
        { label: "Label PDF", href: `/equipment/qr/labels/pdf${sheetQuery}` },
        { label: "Label gambar", href: `/equipment/qr/labels/image${sheetQuery}` },
      ]} />
      <section className="card space-y-3">
        {loading ? <Notice>Memuat…</Notice> : !row ? <Notice>Data tidak ditemukan.</Notice> : (
          <>
            <div className="grid gap-3 md:grid-cols-3">
              <Field label="Tag aset" value={row.assetTag} />
              <Field label="Nama" value={row.name} />
              <Field label="Nomor seri" value={row.serialNumber} />
            </div>
            <p className="muted">
              Data label terbaca via GET /v1/equipment/qr/labels (JSON, non-PDF). Cetak QR/PDF menyusul pada batch ekspor.
            </p>
          </>
        )}
      </section>
    </div>
  );
}

function EquipmentScanPage() {
  const params = useParams({ strict: false }) as { qrToken?: string };
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <PageHead title="Scan peralatan" actions={<Link to="/equipment" className="btn">Kembali</Link>} />
      <section className="card space-y-3">
        <p className="muted">Token QR: <span className="font-mono">{str(params.qrToken)}</span></p>
        <p>Verifikasi peralatan mengikuti alur inspeksi pra-pakai. Token dipakai tautan scan yang tercetak pada label.</p>
      </section>
    </div>
  );
}

/* =============================== INSPECTIONS ============================== */
const INSPECTION_NAV = [
  { label: "Inspeksi", href: "/inspections" },
  { label: "Catatan", href: "/inspections/records" },
  { label: "Jenis", href: "/inspections/types" },
  { label: "Pustaka", href: "/inspections/banks" },
  { label: "Alur", href: "/inspections/flows" },
  { label: "Kelola", href: "/inspections/manage" },
];
const INSPECTION_STATUSES = ["all", "draft", "in_progress", "submitted", "closed"] as const;
const INSPECTION_COLUMNS: Column[] = [
  { key: "reference", label: "Referensi", link: true },
  { key: "title", label: "Judul" },
  { key: "status", label: "Status" },
  {
    key: "occurredAt",
    label: fieldLabelId("occurredAt"),
    format: (row) => formatIncidentDateTime(row.occurredAt),
  },
];

type PickerOption = { value: string; label: string };

/** Lookup picker sekali per mount halaman (pola SA-HSE-0034/0035). */
function usePickerOptions(lookup: string): PickerOption[] {
  const [options, setOptions] = useState<PickerOption[]>([]);
  useEffect(() => {
    let active = true;
    void apiFetch<{ options: PickerOption[] }>(`/picker-options?lookup=${lookup}`).then((result) => {
      if (active) setOptions(result.data?.options ?? []);
    });
    return () => {
      active = false;
    };
  }, [lookup]);
  return options;
}

/** SA-HSE-0034 Fase B (D6) — lookup jenis inspeksi sekali per mount halaman. */
function useInspectionTypes(): PickerOption[] {
  return usePickerOptions("inspection-types");
}

/** SA-HSE-0036 B1 (D36-3=A) — pemeriksa opsional, anggota aktif tenant sesi. */
function useInspectionInspectors(): PickerOption[] {
  return usePickerOptions("inspection-inspectors");
}

/** `reference` selalu server-generated; form memilih `typeId` + `occurredAt` wajib + pemeriksa opsional. */
function inspectionCreateFields(types: PickerOption[], inspectors: PickerOption[]): NonNullable<ListSpec["createFields"]> {
  return [
    {
      name: "typeId",
      label: termLabel("inspectionType"),
      type: "select",
      required: true,
      options: [{ value: "", label: "Pilih jenis inspeksi…" }, ...types],
    },
    { name: "occurredAt", label: fieldLabelId("occurredAt"), type: "datetime-local", required: true },
    { name: "locationOnSite", label: fieldLabelId("locationOnSite") },
    {
      name: "inspectorTenantUserId",
      label: "Pemeriksa",
      type: "select",
      options: [{ value: "", label: "Belum ditugaskan" }, ...inspectors],
    },
  ];
}

export function InspectionsPage() {
  const types = useInspectionTypes();
  const inspectors = useInspectionInspectors();
  return <DomainListPage spec={{
    title: "Inspeksi",
    entity: "inspections",
    basePath: "/inspections",
    detailBasePath: "/inspections/records",
    statuses: INSPECTION_STATUSES,
    columns: INSPECTION_COLUMNS,
    nav: INSPECTION_NAV,
    createLabel: "Mulai inspeksi",
    createFields: inspectionCreateFields(types, inspectors),
  }} />;
}

export function InspectionRecordsPage() {
  const types = useInspectionTypes();
  const inspectors = useInspectionInspectors();
  return <DomainListPage spec={{
    title: "Catatan inspeksi",
    entity: "inspections",
    basePath: "/inspections/records",
    statuses: INSPECTION_STATUSES,
    columns: INSPECTION_COLUMNS,
    nav: INSPECTION_NAV,
    createLabel: "Catatan baru",
    createFields: inspectionCreateFields(types, inspectors),
  }} />;
}

export function InspectionRecordNewPage() {
  return <NewRedirect to="/inspections/records" />;
}

/** SA-HSE-0034 §2/§8 (D1 Ya, D2 Tidak) — aksi sah per status inspeksi. */
const INSPECTION_ACTIONS: Record<string, readonly WorkflowAction[]> = {
  draft: [{ to: "in_progress", label: actionLabel("startWork") }],
  in_progress: [{ to: "submitted", label: actionLabel("send") }],
  submitted: [
    {
      to: "closed",
      label: actionLabel("closeRecord"),
      confirm: "Tutup inspeksi ini? Inspeksi harus terkunci dulu.",
    },
  ],
  closed: [
    {
      to: "in_progress",
      label: actionLabel("reopen"),
      confirm: "Buka lagi inspeksi ini? Inspeksi tetap terkunci sampai Anda membuka kuncinya.",
    },
  ],
};

export function InspectionRecordDetailPage() {
  return <DomainDetailPage
    entity="inspections" basePath="/inspections/records" title="Catatan inspeksi"
    fields={["reference", "typeId", "status", "occurredAt", "siteOrgUnitId", "locationOnSite", "inspectorTenantUserId", "supervisorTenantUserId", "notes", "submittedAt", "closedAt", "locked"]}
    formatValue={formatInspectionValue}
    workflow={{ field: "status", actions: INSPECTION_ACTIONS }}
    toggle={{
      field: "locked",
      label: termLabel("locked"),
      onLabel: actionLabel("unlock"),
      offLabel: actionLabel("lock"),
      confirm: (row) => row.locked
        ? "Buka kunci inspeksi ini? Isi inspeksi dapat diubah kembali."
        : "Kunci inspeksi ini? Isi tidak dapat diubah sampai dibuka kuncinya.",
      hint: (row) => row.status === "closed" && row.locked
        ? "Buka lagi inspeksi untuk membuka kunci."
        : null,
    }}
  />;
}

export function InspectionTypesPage() {
  return <ModulePage title="Jenis inspeksi" description="Jenis-jenis inspeksi yang dipakai sebagai templat catatan." back="/inspections" nav={INSPECTION_NAV} />;
}
export function InspectionTypeDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Jenis inspeksi" description={`Detail jenis inspeksi ${str(params.id)}.`} back="/inspections/types" nav={INSPECTION_NAV} />;
}
export function InspectionBanksPage() {
  return <ModulePage title="Pustaka inspeksi" description="Pustaka kriteria inspeksi yang dapat dipakai ulang." back="/inspections" nav={INSPECTION_NAV} />;
}
export function InspectionBankDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Pustaka inspeksi" description={`Detail pustaka kriteria ${str(params.id)}.`} back="/inspections/banks" nav={INSPECTION_NAV} />;
}
export function InspectionFlowsPage() {
  return <ModulePage title="Otomasi inspeksi" description="Alur otomasi inspeksi. Konfigurasi alur dikelola di modul admin." back="/inspections" nav={INSPECTION_NAV} />;
}
export function InspectionManagePage() {
  return <ModulePage title="Administrasi inspeksi" description="Pengelolaan modul inspeksi tersedia di halaman admin Nathara HSE." back="/inspections" nav={INSPECTION_NAV} />;
}

/* ================================ EQUIPMENT =============================== */
// Nav equipment hanya memuat "Peralatan" dan "Pemeliharaan" — entri lain dilepas dari nav.
// Rute/view sub-halaman tetap terdaftar di router (dipakai di tempat lain).
const EQUIPMENT_NAV = [
  { label: "Peralatan", href: "/equipment" },
  { label: "Pemeliharaan", href: "/equipment/maintenance" },
];
const EQUIPMENT_STATUSES = ["all", "in_service", "out_of_service", "in_repair", "lost", "retired"] as const;
const EQUIPMENT_COLUMNS: Column[] = [
  { key: "assetTag", label: "Tag aset", link: true },
  { key: "name", label: "Nama" },
  { key: "serialNumber", label: "Nomor seri" },
  { key: "status", label: "Status" },
];

/** SA-HSE-0037 — lookup `equipment-holders` (anggota aktif), nilai = tenant_users.id. */
function useEquipmentHolders(): PickerOption[] {
  return usePickerOptions("equipment-holders");
}

export function EquipmentPage() {
  const holders = useEquipmentHolders();
  return <DomainListPage spec={{
    title: "Peralatan",
    entity: "equipment",
    basePath: "/equipment",
    statuses: EQUIPMENT_STATUSES,
    columns: EQUIPMENT_COLUMNS,
    nav: EQUIPMENT_NAV,
    createLabel: "Peralatan baru",
    createFields: [
      { name: "assetTag", label: "Tag aset", required: true },
      { name: "name", label: "Nama", required: true },
      { name: "serialNumber", label: "Nomor seri" },
      {
        name: "currentHolderTenantUserId",
        label: "Pemegang",
        type: "select",
        options: [{ value: "", label: "Belum dipegang" }, ...holders],
      },
    ],
  }} />;
}

export function EquipmentNewPage() {
  return <NewRedirect to="/equipment" />;
}

export function EquipmentDetailPage() {
  return <DomainDetailPage
    entity="equipment" basePath="/equipment" title="Peralatan"
    fields={["assetTag", "name", "serialNumber", "status", "typeId", "categoryId", "departmentId", "manufacturer", "model", "ownership", "currentSiteOrgUnitId", "currentHolderTenantUserId", "isMissing", "notes"]}
    formatValue={formatEquipmentValue}
    workflow={{ field: "status", statuses: EQUIPMENT_STATUSES.filter((s) => s !== "all") }}
    toggle={{ field: "isMissing", label: "Laporkan hilang" }}
  />;
}

export function EquipmentQrPageRoute() { return <EquipmentQrPage />; }

export function EquipmentLabelDesignPage() {
  return <ModulePage
    title="Desain label"
    description="Tata letak label peralatan. Cetak QR/label tersedia pada modul ekspor (batch berikutnya)."
    back="/equipment" nav={EQUIPMENT_NAV}
  />;
}

export function EquipmentScanPageRoute() { return <EquipmentScanPage />; }

export function EquipmentCustomFieldsPage() {
  return <ModulePage title="Field kustom" description="Field tambahan untuk data peralatan. Konfigurasi dikelola di modul admin." back="/equipment" nav={EQUIPMENT_NAV} />;
}
export function EquipmentFlowsPage() {
  return <ModulePage title="Otomasi peralatan" description="Alur otomasi peralatan. Konfigurasi alur dikelola di modul admin." back="/equipment" nav={EQUIPMENT_NAV} />;
}
export function EquipmentInspectionTypesPage() {
  return <ModulePage title="Jenis inspeksi peralatan" description="Templat inspeksi pra-pakai dan berkala peralatan." back="/equipment" nav={EQUIPMENT_NAV} />;
}
export function EquipmentInspectionTypeDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Jenis inspeksi peralatan" description={`Detail templat inspeksi ${str(params.id)}.`} back="/equipment/inspection-types" nav={EQUIPMENT_NAV} />;
}
export function EquipmentMaintenancePage() {
  return <ModulePage title="Pemeliharaan" description="Jadwal dan catatan pemeliharaan peralatan." back="/equipment" nav={EQUIPMENT_NAV} />;
}
export function EquipmentMaintenanceInspectionStatusPage() {
  return <ModulePage title="Status inspeksi" description="Ringkasan status inspeksi berkala setiap peralatan." back="/equipment/maintenance" nav={EQUIPMENT_NAV} />;
}
export function EquipmentMaintenanceSettingsPage() {
  return <ModulePage title="Pengaturan pemeliharaan" description="Pengaturan jadwal dan pengingat pemeliharaan." back="/equipment/maintenance" nav={EQUIPMENT_NAV} />;
}
export function EquipmentAssetsFlowsPage() {
  return <ModulePage title="Otomasi aset" description="Alur otomasi aset. Konfigurasi alur dikelola di modul admin." back="/equipment" nav={EQUIPMENT_NAV} />;
}
/* ================================ LOCATIONS =============================== */
const LOCATION_NAV = [
  { label: "Lokasi", href: "/locations" },
  { label: "Unit", href: "/locations/units" },
  { label: "Field kustom", href: "/locations/custom-fields" },
  { label: "Kelola", href: "/locations/manage" },
];
const LOCATION_COLUMNS: Column[] = [
  { key: "name", label: "Nama", link: true },
  { key: "code", label: "Kode" },
  { key: "level", label: "Tingkat" },
];

export function LocationsPage() {
  return <DomainListPage spec={{
    title: "Lokasi",
    entity: "locations",
    basePath: "/locations",
    columns: LOCATION_COLUMNS,
    nav: LOCATION_NAV,
    createLabel: "Lokasi baru",
    createFields: [
      { name: "name", label: "Nama", required: true },
      { name: "code", label: "Kode" },
    ],
  }} />;
}

export function LocationDetailPage() {
  return <DomainDetailPage
    entity="locations" basePath="/locations" title="Lokasi"
    fields={["name", "code", "level", "parentId", "lat", "lng", "geofenceMeters", "isEquipmentBase", "address"]}
    toggle={{ field: "isEquipmentBase", label: "Basis peralatan" }}
  />;
}

export function LocationNewPage() {
  return <NewRedirect to="/locations" />;
}

export function LocationUnitsPage() {
  return <DomainListPage spec={{
    title: "Unit organisasi",
    entity: "org-units",
    basePath: "/locations/units",
    columns: LOCATION_COLUMNS,
    nav: LOCATION_NAV,
  }} />;
}

export function LocationCustomFieldsPage() {
  return <ModulePage title="Field kustom" description="Field tambahan untuk data lokasi. Konfigurasi dikelola di modul admin." back="/locations" nav={LOCATION_NAV} />;
}
export function LocationManagePage() {
  return <ModulePage title="Administrasi lokasi" description="Pengelolaan modul lokasi tersedia di halaman admin Nathara HSE." back="/locations" nav={LOCATION_NAV} />;
}
