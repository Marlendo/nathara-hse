/**
 * B2-5 — 42 halaman code-based: documents (16) + compliance (8) + journals (6)
 * + reports (12) (SA-HSE-0012 §6/§7.2). URL identik dengan page Next lama
 * (`[x]` → `$x`, group `(app)` → pathless layout + <Outlet/>).
 *
 * Sama seperti B2-2..B2-4: UI/UX mengikuti source lama (judul, card, sub-nav);
 * HANYA pengambilan data yang berubah RSC → fetch same-origin `/v1/*`.
 * Master DOCX / unduh versi = anchor same-origin ke handler BE (R2 via BE).
 * NOL next/*, NOL "use client", NOL secret/kredensial di bundle, NOL dep baru.
 * Guard SEJATI tetap di BE Hono (`admin` + `HSE`); FE hanya redirect tipis.
 */
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { apiFetch } from "../lib/api";
import { listEntity } from "../lib/data";
import { DetailExport, ListExport, SpecialExport } from "./batch2-b26";
import { HseCreateModal } from "./hse-create-modal";
import { HseSubNavTabs as SubNav } from "./hse-module-tabs";
import { ButtonGroup, DataTable, DetailField, EmptyState, FilterBar, Notice as SharedNotice, PageHeader, Pagination as SharedPagination, StatusBadge as SharedStatusBadge, fieldLabelId, statusLabelId } from "./ui/shared";

type Row = Record<string, unknown>;
const EMPTY = "—";

function str(value: unknown, fallback = EMPTY): string {
  if (value === null || value === undefined || value === "") return fallback;
  if (typeof value === "boolean") return value ? "Ya" : "Tidak";
  return String(value);
}

function titleOf(row: Row): string {
  return str(
    row.title ?? row.name ?? row.formalName ?? row.slug ?? row.reference ?? row.key ?? row.id,
    EMPTY,
  );
}

/* ------------------------------ data hooks -------------------------------- */
function useList(entity: string, query: { q?: string; page?: number } = {}) {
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
    }).then(({ data }) => {
      if (!active) return;
      setRows(data?.data ?? []);
      setTotal(data?.total ?? 0);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [entity, query.q, query.page, nonce]);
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

function listQuery() {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  return {
    q: search.q ? String(search.q) : undefined,
    status: search.status ? String(search.status) : undefined,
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

function FilterChips({ basePath, options, active }: { basePath: string; options: readonly string[]; active?: string }) {
  return (
    <div className="hse-filter-chips">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          className="hse-filter-chip"
          aria-pressed={option === (active ?? "all")}
          onClick={() => setQuery(basePath, { status: option === "all" ? undefined : option, page: undefined })}
        >
          {statusLabelId(option)}
        </button>
      ))}
    </div>
  );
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

type Column = { key: string; label: string; link?: boolean };

function RecordTable({ rows, basePath, columns }: { rows: Row[]; basePath: string; columns: Column[] }) {
  if (rows.length === 0) return <EmptyState>Tidak ada data.</EmptyState>;
  return (
    <DataTable columns={columns}>
      {rows.map((row) => (
        <tr key={str(row.id, String(Math.random()))}>
          {columns.map((column) => (
            <td key={column.key} className={column.key === "email" ? "hse-table-cell-email" : undefined}>
              {column.link ? (
                <Link to={`${basePath}/${str(row.id)}` as never} className="text-teal-700 underline dark:text-teal-300">
                  {str(row[column.key])}
                </Link>
              ) : column.key === "status" || column.key === "state" ? (
                <StatusBadge value={row[column.key]} />
              ) : (
                <span className="muted">{str(row[column.key])}</span>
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
  statuses?: readonly string[];
  columns: Column[];
  nav: { label: string; href: string }[];
  createLabel?: string;
  createFields?: { name: string; label: string; required?: boolean; type?: string }[];
  defaults?: Record<string, unknown>;
};

function DomainListPage({ spec }: { spec: ListSpec }) {
  const query = listQuery();
  const { rows, total, loading, reload } = useList(spec.entity, query);
  // Modal create lokal: URL tidak berubah (tetap /documents dll).
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    const body: Record<string, unknown> = { ...(spec.defaults ?? {}) };
    for (const field of spec.createFields ?? []) {
      const value = form[field.name]?.trim();
      if (value) body[field.name] = value;
    }
    const result = await mutate(spec.entity, null, body, "POST");
    setSaving(false);
    if (!result.ok) {
      setMessage("Gagal menyimpan. Periksa isian dan coba lagi.");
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
          {spec.statuses && <FilterChips basePath={spec.basePath} options={spec.statuses} active={query.status} />}
        </FilterBar>
        {loading ? <Notice>Memuat…</Notice> : <RecordTable rows={rows} basePath={spec.basePath} columns={spec.columns} />}
        <Pagination basePath={spec.basePath} page={query.page} total={total} />
      </section>
    </div>
  );
}

/* ------------------------------ detail page ------------------------------- */
function DomainDetailPage({
  entity,
  basePath,
  title,
  fields,
  workflow,
  toggle,
  extra,
}: {
  entity: string;
  basePath: string;
  title: string;
  fields: string[];
  workflow?: { field: string; statuses: readonly string[] };
  toggle?: { field: string; label: string };
  extra?: ReactNode;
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
    setMessage(result.ok ? `${fieldLabelId(workflow?.field ?? "status")} → ${statusLabelId(status)}` : "Gagal mengubah status.");
    if (result.ok) reload();
  }

  async function flip() {
    if (!toggle || !row) return;
    setBusy(true);
    setMessage("");
    const result = await mutate(entity, id, { [toggle.field]: !row[toggle.field] });
    setBusy(false);
    setMessage(result.ok ? `${toggle.label} → ${!row[toggle.field] ? "ya" : "tidak"}` : "Gagal menyimpan.");
    if (result.ok) reload();
  }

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
            {fields.map((field) => <Field key={field} label={fieldLabelId(field)} value={row[field]} />)}
          </section>
          {extra}
          {workflow && (
            <section className="card space-y-3">
              <h2 className="text-lg font-semibold">Alur kerja · {statusLabelId(row[workflow.field])}</h2>
              <ButtonGroup>
                {workflow.statuses.map((status) => (
                  <button key={status} type="button" className="btn" disabled={busy} onClick={() => void transition(status)}>
                    {statusLabelId(status)}
                  </button>
                ))}
              </ButtonGroup>
              {message && <Notice>{message}</Notice>}
            </section>
          )}
          {toggle && (
            <section className="card space-y-3">
              <h2 className="text-lg font-semibold">{toggle.label}</h2>
              <button type="button" className="btn" disabled={busy} onClick={() => void flip()}>
                {row[toggle.field] ? "Nonaktifkan" : "Aktifkan"}
              </button>
              {message && <Notice>{message}</Notice>}
            </section>
          )}
        </>
      )}
    </div>
  );
}

/* -------------------------- new redirect / module ------------------------- */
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

/** Dipakai ulang B2-7 untuk halaman konfigurasi/modul tanpa endpoint entity baru. */
export function ModulePage({ title, description, nav, back, extra }: {
  title: string;
  description: string;
  nav?: { label: string; href: string }[];
  back: string;
  extra?: ReactNode;
}) {
  return (
    <div className="space-y-5">
      <PageHead title={title} actions={<Link to={back as never} className="btn">Kembali</Link>} />
      {nav && <SubNav items={nav} />}
      <section className="card space-y-3"><p>{description}</p>{extra}</section>
    </div>
  );
}

/** Anchor same-origin → BE (R2 via BE, NOL URL presigned di bundle). */
function DownloadLinks({ id, versionId }: { id: string; versionId?: string }) {
  return (
    <div className="flex flex-wrap gap-3 text-sm">
      <a className="text-teal-700 underline dark:text-teal-300" href={`/v1/documents/${id}/master`}>
        Unduh master kerja (DOCX)
      </a>
      {versionId && (
        <>
          <a className="text-teal-700 underline dark:text-teal-300" href={`/v1/documents/${id}/versions/${versionId}/download?kind=pdf`}>
            Unduh PDF versi
          </a>
          <a className="text-teal-700 underline dark:text-teal-300" href={`/v1/documents/${id}/versions/${versionId}/download?kind=docx`}>
            Unduh DOCX versi
          </a>
        </>
      )}
    </div>
  );
}

/* ================================= DOCUMENTS ============================== */
const DOC_NAV = [
  { label: "Dokumen", href: "/documents" },
  { label: "Buku", href: "/documents/books" },
  { label: "Kategori", href: "/documents/categories" },
  { label: "Jenis", href: "/documents/types" },
  { label: "Tinjauan manajemen", href: "/documents/management-reviews" },
  { label: "Alur", href: "/documents/flows" },
  { label: "Kelola", href: "/documents/manage" },
];
const DOC_STATUSES = ["all", "draft", "under_review", "published", "archived"] as const;
const DOC_COLUMNS: Column[] = [
  { key: "title", label: "Judul", link: true },
  { key: "key", label: "Kunci" },
  { key: "status", label: "Status" },
  { key: "nextReviewOn", label: "Tinjauan berikutnya" },
];

function docListSpec(basePath = "/documents", title = "Dokumen"): ListSpec {
  return {
    title,
    description: "Dokumen terkendali Nathara HSE — siklus hidup draft, tinjau, terbit, arsip.",
    entity: "documents",
    basePath,
    statuses: DOC_STATUSES,
    columns: DOC_COLUMNS,
    nav: DOC_NAV,
    createLabel: "Dokumen baru",
    createFields: [
      { name: "title", label: "Judul", required: true },
      { name: "key", label: "Kunci", required: true },
      { name: "description", label: "Deskripsi" },
      { name: "nextReviewOn", label: "Tinjauan berikutnya", type: "date" },
    ],
  };
}

export function DocumentsPage() { return <DomainListPage spec={docListSpec()} />; }
export function DocumentManagePage() { return <DomainListPage spec={docListSpec("/documents/manage", "Administrasi dokumen")} />; }

export function DocumentDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return (
    <DomainDetailPage
      entity="documents"
      basePath="/documents"
      title="Dokumen"
      fields={["title", "key", "description", "typeId", "categoryId", "status", "ownerTenantUserId", "reviewFrequencyMonths", "nextReviewOn", "headerIssuedOn", "headerRevisedOn", "headerVersionLabel", "sourceAttachmentId"]}
      workflow={{ field: "status", statuses: DOC_STATUSES.filter((s) => s !== "all") }}
      extra={<section className="card space-y-3"><h2 className="text-lg font-semibold">Unduhan</h2><DownloadLinks id={params.id ?? ""} /></section>}
    />
  );
}
export function DocumentEditorPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Editor dokumen" description="Editor Collabora/WOPI memakai kredensial yang dibuat BE (server-side); master tetap dapat diunduh lewat BE." back={`/documents/${params.id ?? ""}`} nav={DOC_NAV} extra={<section className="card space-y-3"><a className="btn" href={`/wopi/files/${params.id ?? ""}`}>Buka editor</a><DownloadLinks id={params.id ?? ""} /></section>} />;
}
export function DocumentReadPage() {
  const params = useParams({ strict: false }) as { id?: string };
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const versionId = search.versionId ? String(search.versionId) : undefined;
  return <ModulePage title="Baca dokumen" description="Tampilan pembaca memakai attachment versi publish dari R2 via BE." back={`/documents/${params.id ?? ""}`} nav={DOC_NAV} extra={<DownloadLinks id={params.id ?? ""} versionId={versionId} />} />;
}
export function DocumentSignOffPage() {
  return <DomainDetailPage entity="documents" basePath="/documents" title="Persetujuan" fields={["title", "key", "status", "headerApprovedBy", "headerVersionLabel"]} workflow={{ field: "status", statuses: DOC_STATUSES.filter((s) => s !== "all") }} />;
}
export function DocumentVersionChangesPage() {
  const params = useParams({ strict: false }) as { id?: string; versionId?: string };
  return <ModulePage title="Perubahan versi" description={`Perbandingan perubahan versi ${str(params.versionId)} dari dokumen ${str(params.id)} — ringkasan teks menyusul pada modul ekspor.`} back={`/documents/${params.id ?? ""}`} nav={DOC_NAV} extra={<DownloadLinks id={params.id ?? ""} versionId={params.versionId} />} />;
}
export function DocumentBooksPage() { return <DomainListPage spec={{ title: "Buku dokumen", entity: "document-books", basePath: "/documents/books", columns: [{ key: "title", label: "Judul", link: true }, { key: "status", label: "Status" }], nav: DOC_NAV }} />; }
export function DocumentBookDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Buku dokumen" description={`Buku dokumen ${str(params.id)} — cetak PDF menyusul pada modul ekspor (B2-6).`} back="/documents/books" nav={DOC_NAV} />;
}
export function DocumentCategoriesPage() { return <DomainListPage spec={{ title: "Kategori dokumen", entity: "document-categories", basePath: "/documents/categories", columns: [{ key: "name", label: "Nama", link: true }, { key: "description", label: "Deskripsi" }], nav: DOC_NAV }} />; }
export function DocumentFlowsPage() { return <ModulePage title="Alur dokumen" description="Alur otomasi dokumen. Konfigurasi alur dikelola di modul admin." back="/documents" nav={DOC_NAV} />; }
export function DocumentManagementReviewsPage() { return <DomainListPage spec={{ title: "Tinjauan manajemen", entity: "documents", basePath: "/documents/management-reviews", columns: DOC_COLUMNS, nav: DOC_NAV }} />; }
export function DocumentManagementReviewDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Tinjauan manajemen" description={`Detail tinjauan manajemen ${str(params.id)}. Cetak PDF menyusul pada modul ekspor (B2-6).`} back="/documents/management-reviews" nav={DOC_NAV} />;
}
export function DocumentManagementReviewFlowsPage() { return <ModulePage title="Alur tinjauan manajemen" description="Alur otomasi tinjauan manajemen. Konfigurasi alur dikelola di modul admin." back="/documents/management-reviews" nav={DOC_NAV} />; }
export function DocumentSignOffSessionPage() {
  const params = useParams({ strict: false }) as { sessionId?: string };
  return <ModulePage title="Sesi persetujuan" description={`Sesi tanda tangan ${str(params.sessionId)} — bukti tanda tangan dibaca dari dokumen terkait.`} back="/documents" nav={DOC_NAV} />;
}
export function DocumentTypesPage() { return <DomainListPage spec={{ title: "Jenis dokumen", entity: "document-types", basePath: "/documents/types", columns: [{ key: "name", label: "Nama", link: true }, { key: "key", label: "Kunci" }], nav: DOC_NAV }} />; }

/* =============================== COMPLIANCE =============================== */
const COMP_NAV = [
  { label: "Kepatuhan", href: "/compliance" },
  { label: "Umur", href: "/compliance/aging" },
  { label: "Segera kedaluwarsa", href: "/compliance/expiring" },
  { label: "Per orang", href: "/compliance/by-person" },
  { label: "Saya", href: "/compliance/mine" },
  { label: "Kewajiban", href: "/compliance/obligations" },
];
const COMP_STATUSES = ["all", "active", "paused", "archived"] as const;
const COMP_COLUMNS: Column[] = [
  { key: "title", label: "Kewajiban", link: true },
  { key: "sourceModule", label: "Sumber" },
  { key: "recurrenceKind", label: "Pengulangan" },
  { key: "status", label: "Status" },
];

function compListSpec(basePath = "/compliance", title = "Kepatuhan"): ListSpec {
  return {
    title,
    description: "Kewajiban kepatuhan dan status pemenuhannya di seluruh modul Nathara HSE.",
    entity: "compliance-obligations",
    basePath,
    statuses: COMP_STATUSES,
    columns: COMP_COLUMNS,
    nav: COMP_NAV,
    createLabel: "Kewajiban baru",
    createFields: [
      { name: "title", label: "Judul", required: true },
      { name: "sourceModule", label: "Modul sumber", required: true },
      { name: "recurrenceKind", label: "Jenis pengulangan", required: true },
      { name: "nextDueAt", label: "Jatuh tempo berikutnya (ISO)" },
    ],
    defaults: { subjectKind: "per_person", recurrence: { kind: "one_time" }, targetRef: {} },
  };
}

export function CompliancePage() { return <DomainListPage spec={compListSpec()} />; }
export function ComplianceObligationsPage() { return <DomainListPage spec={compListSpec("/compliance/obligations", "Kewajiban kepatuhan")} />; }
export function ComplianceAgingPage() { return <DomainListPage spec={compListSpec("/compliance/aging", "Umur kepatuhan")} />; }
export function ComplianceExpiringPage() { return <DomainListPage spec={compListSpec("/compliance/expiring", "Kepatuhan segera kedaluwarsa")} />; }
export function ComplianceByPersonPage() { return <ModulePage title="Kepatuhan per orang" description="Rekap kewajiban per orang. Filter orang memakai kueri `?q=` pada daftar kewajiban." back="/compliance" nav={COMP_NAV} />; }
export function ComplianceMinePage() { return <DomainListPage spec={compListSpec("/compliance/mine", "Kepatuhan saya")} />; }
export function ComplianceObligationDetailPage() {
  return <DomainDetailPage entity="compliance-obligations" basePath="/compliance/obligations" title="Kewajiban" fields={["title", "sourceModule", "subjectKind", "workerType", "status", "recurrenceKind", "recurrence", "targetRef", "sourceKey", "lastScannedAt", "nextDueAt", "notes"]} workflow={{ field: "status", statuses: COMP_STATUSES.filter((s) => s !== "all") }} />;
}
export function ComplianceObligationHistoryPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Riwayat kewajiban" description={`Riwayat evaluasi kewajiban ${str(params.id)}. Audit ditulis BE pada setiap mutasi.`} back={`/compliance/obligations/${params.id ?? ""}`} nav={COMP_NAV} />;
}

/* ================================= JOURNALS =============================== */
const JRN_NAV = [
  { label: "Jurnal", href: "/journals" },
  { label: "Catatan", href: "/journals/records" },
  { label: "Tag", href: "/journals/tags" },
  { label: "Alur", href: "/journals/flows" },
  { label: "Kelola", href: "/journals/manage" },
];
const JRN_STATUSES = ["all", "draft", "submitted", "archived"] as const;
const JRN_COLUMNS: Column[] = [
  { key: "reference", label: "Referensi", link: true },
  { key: "title", label: "Judul" },
  { key: "entryDate", label: "Tanggal entri" },
  { key: "status", label: "Status" },
];

function jrnListSpec(basePath = "/journals", title = "Jurnal"): ListSpec {
  return {
    title,
    description: "Jurnal harian lapangan K3: catatan, bukti foto, dan tag per pekerja.",
    entity: "journals",
    basePath,
    statuses: JRN_STATUSES,
    columns: JRN_COLUMNS,
    nav: JRN_NAV,
    createLabel: "Entri baru",
    createFields: [
      { name: "reference", label: "Referensi", required: true },
      { name: "entryDate", label: "Tanggal entri", type: "date", required: true },
      { name: "title", label: "Judul" },
      { name: "personId", label: "ID orang" },
    ],
    defaults: { definition: "worker", status: "draft", tagsCache: [], aiMeta: {}, metadata: {} },
  };
}

export function JournalsPage() { return <DomainListPage spec={jrnListSpec()} />; }
export function JournalRecordsPage() { return <DomainListPage spec={jrnListSpec("/journals/records", "Catatan jurnal")} />; }
export function JournalManagePage() { return <DomainListPage spec={jrnListSpec("/journals/manage", "Administrasi jurnal")} />; }
export function JournalDetailPage() {
  return <DomainDetailPage entity="journals" basePath="/journals" title="Entri jurnal" fields={["reference", "title", "entryDate", "definition", "personId", "supervisorPersonId", "siteOrgUnitId", "status", "bodyText", "summary", "tagsCache", "submittedAt", "lockedAt"]} workflow={{ field: "status", statuses: JRN_STATUSES.filter((s) => s !== "all") }} />;
}
export function JournalTagsPage() { return <ModulePage title="Tag jurnal" description="Kosakata tag jurnal yang terkurasi. Tag entri disimpan sebagai tagsCache via endpoint jurnal." back="/journals" nav={JRN_NAV} />; }
export function JournalFlowsPage() { return <ModulePage title="Alur jurnal" description="Alur otomasi jurnal. Konfigurasi alur dikelola di modul admin." back="/journals" nav={JRN_NAV} />; }

/* ================================= REPORTS ================================ */
const RPT_NAV = [
  { label: "Laporan", href: "/reports" },
  { label: "Definisi", href: "/reports/definitions" },
  { label: "Jadwal", href: "/reports/schedules" },
  { label: "Ringkasan", href: "/reports/briefs" },
];
const RPT_STATES = ["all", "draft", "published", "archived"] as const;
const RPT_COLUMNS: Column[] = [
  { key: "name", label: "Laporan", link: true },
  { key: "category", label: "Kategori" },
  { key: "state", label: "Status" },
  { key: "slug", label: "Slug" },
];

function rptListSpec(basePath = "/reports", title = "Laporan"): ListSpec {
  return {
    title,
    description: "Definisi laporan khusus Nathara HSE — kueri/tata letak disimpan sebagai jsonb.",
    entity: "reports",
    basePath,
    statuses: RPT_STATES,
    columns: RPT_COLUMNS,
    nav: RPT_NAV,
    createLabel: "Definisi baru",
    createFields: [
      { name: "name", label: "Nama", required: true },
      { name: "slug", label: "Slug", required: true },
      { name: "category", label: "Kategori", required: true },
      { name: "description", label: "Deskripsi" },
    ],
    defaults: { query: {}, layout: {}, state: "draft", tags: [] },
  };
}

export function ReportsPage() { return <DomainListPage spec={rptListSpec()} />; }
export function ReportDefinitionsPage() { return <DomainListPage spec={rptListSpec("/reports/definitions", "Definisi laporan")} />; }
export function ReportDefinitionNewPage() { return <NewRedirect to="/reports/definitions" />; }
export function ReportDefinitionDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return (
    <div className="space-y-5">
      <DomainDetailPage entity="reports" basePath="/reports/definitions" title="Definisi laporan" fields={["name", "slug", "category", "description", "state", "query", "layout", "tags", "seedKey"]} workflow={{ field: "state", statuses: RPT_STATES.filter((s) => s !== "all") }} />
      <SpecialExport title="Ekspor definisi laporan (via BE)" items={[
        { label: "CSV", href: `/reports/definitions/${params.id ?? ""}/export?format=csv` },
        { label: "XLSX", href: `/reports/definitions/${params.id ?? ""}/export?format=xlsx` },
        { label: "PDF", href: `/reports/definitions/${params.id ?? ""}/export?format=pdf` },
      ]} />
    </div>
  );
}
export function ReportDefinitionEditPage() { return <DomainDetailPage entity="reports" basePath="/reports/definitions" title="Ubah definisi laporan" fields={["name", "slug", "category", "description", "state", "query", "layout", "tags"]} workflow={{ field: "state", statuses: RPT_STATES.filter((s) => s !== "all") }} />; }
export function ReportSchedulesPage() {
  return <DomainListPage spec={{ title: "Jadwal laporan", description: "Jadwal pengiriman laporan.", entity: "report-schedules", basePath: "/reports/schedules", columns: [{ key: "name", label: "Jadwal", link: true }, { key: "cadence", label: "Frekuensi" }, { key: "nextRunAt", label: "Eksekusi berikutnya" }, { key: "active", label: "Aktif" }], nav: RPT_NAV }} />;
}
export function ReportScheduleDetailPage() {
  return <DomainDetailPage entity="report-schedules" basePath="/reports/schedules" title="Jadwal laporan" fields={["name", "definitionId", "cadence", "repeatEvery", "hour", "minute", "timezone", "startsOn", "endsOn", "nextRunAt", "lastRunAt", "recipientEmails"]} toggle={{ field: "active", label: "Aktif" }} />;
}
export function ReportScheduleRunDetailPage() {
  const params = useParams({ strict: false }) as { id?: string; runId?: string };
  return <ModulePage title="Eksekusi laporan" description={`Eksekusi laporan ${str(params.runId)} — metadata dibaca same-origin dari /v1/report-runs.`} back="/reports/schedules" nav={RPT_NAV} extra={<div className="flex flex-wrap gap-3 text-sm">
    <a className="text-teal-700 underline dark:text-teal-300" href={`/v1/report-runs/${params.runId ?? ""}`}>Lihat metadata eksekusi (JSON)</a>
    <a className="text-teal-700 underline dark:text-teal-300" href={`/v1/reports/schedules/${params.id ?? ""}/runs/${params.runId ?? ""}/pdf`}>Unduh PDF eksekusi</a>
  </div>} />;
}
export function ReportBriefsPage() { return <ModulePage title="Ringkasan AI" description="Ringkasan AI non-aktif sampai batch AI; tombol akan dinonaktifkan bila AI_API_* tidak tersedia." back="/reports" nav={RPT_NAV} />; }
export function ReportBriefDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Ringkasan AI" description={`Ringkasan ${str(params.id)} menyusul pada batch AI (default non-aktif).`} back="/reports/briefs" nav={RPT_NAV} />;
}
export function ReportBriefNewPage() { return <ModulePage title="Ringkasan AI baru" description="Pembuatan ringkasan AI dinonaktifkan sampai konfigurasi AI disetujui." back="/reports/briefs" nav={RPT_NAV} />; }
export function ReportBriefRunDetailPage() {
  const params = useParams({ strict: false }) as { id?: string; runId?: string };
  return <ModulePage title="Eksekusi ringkasan AI" description={`Eksekusi ${str(params.runId)} untuk ringkasan ${str(params.id)} menyusul pada batch AI.`} back="/reports/briefs" nav={RPT_NAV} />;
}
