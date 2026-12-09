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

type Row = Record<string, unknown>;
const EMPTY = "—";

function str(value: unknown, fallback = EMPTY): string {
  if (value === null || value === undefined || value === "") return fallback;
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
  return (
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="truncate text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">{title}</h1>
        {description && <p className="muted">{description}</p>}
      </div>
      {actions}
    </header>
  );
}

function SubNav({ items }: { items: { label: string; href: string }[] }) {
  return (
    <nav className="flex flex-wrap gap-3 text-sm">
      {items.map((item) => (
        <Link key={item.href} to={item.href as never} className="text-teal-700 underline dark:text-teal-300">
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

function StatusBadge({ value }: { value: unknown }) {
  if (!value) return null;
  return <span className="ml-2 rounded bg-slate-100 px-2 py-0.5 text-xs dark:bg-slate-800">{str(value)}</span>;
}

function Notice({ children }: { children: ReactNode }) {
  return <p role="status" className="muted">{children}</p>;
}

function FilterChips({ basePath, options, active }: { basePath: string; options: readonly string[]; active?: string }) {
  return (
    <div className="flex flex-wrap gap-2">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          className={option === (active ?? "all") ? "btn" : "btn opacity-70"}
          onClick={() => setQuery(basePath, { status: option === "all" ? undefined : option, page: undefined })}
        >
          {option === "all" ? "All" : option}
        </button>
      ))}
    </div>
  );
}

function Pagination({ basePath, page, total }: { basePath: string; page: number; total: number }) {
  return (
    <div className="flex items-center gap-3 text-sm">
      <button type="button" className="btn" disabled={page <= 1} onClick={() => setQuery(basePath, { page: String(page - 1) })}>
        Previous
      </button>
      <span className="muted">Page {page} · {total}</span>
      <button type="button" className="btn" disabled={page * 25 >= total} onClick={() => setQuery(basePath, { page: String(page + 1) })}>
        Next
      </button>
    </div>
  );
}

type Column = { key: string; label: string; link?: boolean };

function RecordTable({ rows, basePath, columns }: { rows: Row[]; basePath: string; columns: Column[] }) {
  if (rows.length === 0) return <p className="muted">Tidak ada data.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left">
            {columns.map((column) => <th key={column.key} className="py-2">{column.label}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row) => (
            <tr key={str(row.id, String(Math.random()))}>
              {columns.map((column) => (
                <td key={column.key} className="py-2">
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
        </tbody>
      </table>
    </div>
  );
}

function Field({ label, value }: { label: string; value: unknown }) {
  return (
    <div className="rounded-md border p-3">
      <div className="text-xs uppercase tracking-wide muted">{label}</div>
      <div className="mt-1 break-words">{str(value)}</div>
    </div>
  );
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
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const showCreate = search.drawer === "new";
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
    reload();
  }

  return (
    <div className="space-y-5">
      <PageHead
        title={spec.title}
        description={spec.description}
        actions={spec.createFields ? (
          <button type="button" className="btn" onClick={() => setQuery(spec.basePath, { drawer: showCreate ? undefined : "new" })}>
            {spec.createLabel ?? "New"}
          </button>
        ) : undefined}
      />
      <SubNav items={spec.nav} />
      <ListExport basePath={spec.basePath} />
      {showCreate && (
        <section className="card">
          <h2 className="text-lg font-semibold">{spec.createLabel ?? "New"} · {spec.title}</h2>
          <form className="mt-3 grid gap-3 md:grid-cols-2" onSubmit={submit}>
            {(spec.createFields ?? []).map((field) => (
              <label key={field.name} className="flex flex-col gap-1 text-sm">
                <span>{field.label}</span>
                <input
                  className="rounded-md border px-3 py-2"
                  type={field.type ?? "text"}
                  required={field.required}
                  value={form[field.name] ?? ""}
                  onChange={(event) => setForm((prev) => ({ ...prev, [field.name]: event.target.value }))}
                />
              </label>
            ))}
            <div className="md:col-span-2 flex items-center gap-3">
              <button type="submit" className="btn" disabled={saving}>{saving ? "Menyimpan…" : "Save"}</button>
              {message && <Notice>{message}</Notice>}
            </div>
          </form>
        </section>
      )}
      <section className="card space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="search"
            className="rounded-md border px-3 py-2"
            placeholder="Search…"
            aria-label="Search"
            defaultValue={query.q ?? ""}
            onKeyDown={(event) => {
              if (event.key === "Enter") setQuery(spec.basePath, { q: event.currentTarget.value || undefined, page: undefined });
            }}
          />
          {spec.statuses && <FilterChips basePath={spec.basePath} options={spec.statuses} active={query.status} />}
        </div>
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
    setMessage(result.ok ? `${workflow?.field ?? "status"} → ${status}` : "Gagal mengubah status.");
    if (result.ok) reload();
  }

  async function flip() {
    if (!toggle || !row) return;
    setBusy(true);
    setMessage("");
    const result = await mutate(entity, id, { [toggle.field]: !row[toggle.field] });
    setBusy(false);
    setMessage(result.ok ? `${toggle.label} → ${!row[toggle.field] ? "yes" : "no"}` : "Gagal menyimpan.");
    if (result.ok) reload();
  }

  return (
    <div className="space-y-5">
      <PageHead title={row ? titleOf(row) : title} actions={<Link to={basePath as never} className="btn">Back</Link>} />
      <DetailExport basePath={basePath} id={id} />
      {loading ? (
        <Notice>Memuat…</Notice>
      ) : !row ? (
        <Notice>Data tidak ditemukan.</Notice>
      ) : (
        <>
          <section className="card grid gap-3 md:grid-cols-3">
            {fields.map((field) => <Field key={field} label={field} value={row[field]} />)}
          </section>
          {extra}
          {workflow && (
            <section className="card space-y-3">
              <h2 className="text-lg font-semibold">Workflow · {str(row[workflow.field])}</h2>
              <div className="flex flex-wrap gap-2">
                {workflow.statuses.map((status) => (
                  <button key={status} type="button" className="btn" disabled={busy} onClick={() => void transition(status)}>
                    {status}
                  </button>
                ))}
              </div>
              {message && <Notice>{message}</Notice>}
            </section>
          )}
          {toggle && (
            <section className="card space-y-3">
              <h2 className="text-lg font-semibold">{toggle.label}</h2>
              <button type="button" className="btn" disabled={busy} onClick={() => void flip()}>
                {row[toggle.field] ? "Disable" : "Enable"}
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
      <PageHead title={title} actions={<Link to={back as never} className="btn">Back</Link>} />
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
        Download working master (DOCX)
      </a>
      {versionId && (
        <>
          <a className="text-teal-700 underline dark:text-teal-300" href={`/v1/documents/${id}/versions/${versionId}/download?kind=pdf`}>
            Download PDF versi
          </a>
          <a className="text-teal-700 underline dark:text-teal-300" href={`/v1/documents/${id}/versions/${versionId}/download?kind=docx`}>
            Download DOCX versi
          </a>
        </>
      )}
    </div>
  );
}

/* ================================= DOCUMENTS ============================== */
const DOC_NAV = [
  { label: "Documents", href: "/documents" },
  { label: "Books", href: "/documents/books" },
  { label: "Categories", href: "/documents/categories" },
  { label: "Types", href: "/documents/types" },
  { label: "Management reviews", href: "/documents/management-reviews" },
  { label: "Flows", href: "/documents/flows" },
  { label: "Manage", href: "/documents/manage" },
];
const DOC_STATUSES = ["all", "draft", "under_review", "published", "archived"] as const;
const DOC_COLUMNS: Column[] = [
  { key: "title", label: "Title", link: true },
  { key: "key", label: "Key" },
  { key: "status", label: "Status" },
  { key: "nextReviewOn", label: "Next review" },
];

function docListSpec(basePath = "/documents", title = "Documents"): ListSpec {
  return {
    title,
    description: "Dokumen terkendali Nathara HSE — siklus hidup draft, tinjau, terbit, arsip.",
    entity: "documents",
    basePath,
    statuses: DOC_STATUSES,
    columns: DOC_COLUMNS,
    nav: DOC_NAV,
    createLabel: "New document",
    createFields: [
      { name: "title", label: "Title", required: true },
      { name: "key", label: "Key", required: true },
      { name: "description", label: "Description" },
      { name: "nextReviewOn", label: "Next review", type: "date" },
    ],
  };
}

export function DocumentsPage() { return <DomainListPage spec={docListSpec()} />; }
export function DocumentManagePage() { return <DomainListPage spec={docListSpec("/documents/manage", "Document administration")} />; }

export function DocumentDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return (
    <DomainDetailPage
      entity="documents"
      basePath="/documents"
      title="Document"
      fields={["title", "key", "description", "typeId", "categoryId", "status", "ownerTenantUserId", "reviewFrequencyMonths", "nextReviewOn", "headerIssuedOn", "headerRevisedOn", "headerVersionLabel", "sourceAttachmentId"]}
      workflow={{ field: "status", statuses: DOC_STATUSES.filter((s) => s !== "all") }}
      extra={<section className="card space-y-3"><h2 className="text-lg font-semibold">Downloads</h2><DownloadLinks id={params.id ?? ""} /></section>}
    />
  );
}
export function DocumentEditorPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Document editor" description="Editor Collabora/WOPI memakai kredensial yang dibuat BE (server-side); master tetap dapat diunduh lewat BE." back={`/documents/${params.id ?? ""}`} nav={DOC_NAV} extra={<section className="card space-y-3"><a className="btn" href={`/wopi/files/${params.id ?? ""}`}>Buka editor</a><DownloadLinks id={params.id ?? ""} /></section>} />;
}
export function DocumentReadPage() {
  const params = useParams({ strict: false }) as { id?: string };
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const versionId = search.versionId ? String(search.versionId) : undefined;
  return <ModulePage title="Read document" description="Tampilan pembaca memakai attachment versi publish dari R2 via BE." back={`/documents/${params.id ?? ""}`} nav={DOC_NAV} extra={<DownloadLinks id={params.id ?? ""} versionId={versionId} />} />;
}
export function DocumentSignOffPage() {
  return <DomainDetailPage entity="documents" basePath="/documents" title="Sign-off" fields={["title", "key", "status", "headerApprovedBy", "headerVersionLabel"]} workflow={{ field: "status", statuses: DOC_STATUSES.filter((s) => s !== "all") }} />;
}
export function DocumentVersionChangesPage() {
  const params = useParams({ strict: false }) as { id?: string; versionId?: string };
  return <ModulePage title="Version changes" description={`Perbandingan perubahan versi ${str(params.versionId)} dari dokumen ${str(params.id)} — ringkasan teks menyusul pada modul ekspor.`} back={`/documents/${params.id ?? ""}`} nav={DOC_NAV} extra={<DownloadLinks id={params.id ?? ""} versionId={params.versionId} />} />;
}
export function DocumentBooksPage() { return <DomainListPage spec={{ title: "Document books", entity: "document-books", basePath: "/documents/books", columns: [{ key: "title", label: "Title", link: true }, { key: "status", label: "Status" }], nav: DOC_NAV }} />; }
export function DocumentBookDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Document book" description={`Buku dokumen ${str(params.id)} — cetak PDF menyusul pada modul ekspor (B2-6).`} back="/documents/books" nav={DOC_NAV} />;
}
export function DocumentCategoriesPage() { return <DomainListPage spec={{ title: "Document categories", entity: "document-categories", basePath: "/documents/categories", columns: [{ key: "name", label: "Name", link: true }, { key: "description", label: "Description" }], nav: DOC_NAV }} />; }
export function DocumentFlowsPage() { return <ModulePage title="Document flows" description="Alur otomasi dokumen. Konfigurasi alur dikelola di modul admin." back="/documents" nav={DOC_NAV} />; }
export function DocumentManagementReviewsPage() { return <DomainListPage spec={{ title: "Management reviews", entity: "documents", basePath: "/documents/management-reviews", columns: DOC_COLUMNS, nav: DOC_NAV }} />; }
export function DocumentManagementReviewDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Management review" description={`Detail tinjauan manajemen ${str(params.id)}. Cetak PDF menyusul pada modul ekspor (B2-6).`} back="/documents/management-reviews" nav={DOC_NAV} />;
}
export function DocumentManagementReviewFlowsPage() { return <ModulePage title="Management review flows" description="Alur otomasi tinjauan manajemen. Konfigurasi alur dikelola di modul admin." back="/documents/management-reviews" nav={DOC_NAV} />; }
export function DocumentSignOffSessionPage() {
  const params = useParams({ strict: false }) as { sessionId?: string };
  return <ModulePage title="Sign-off session" description={`Sesi tanda tangan ${str(params.sessionId)} — bukti tanda tangan dibaca dari dokumen terkait.`} back="/documents" nav={DOC_NAV} />;
}
export function DocumentTypesPage() { return <DomainListPage spec={{ title: "Document types", entity: "document-types", basePath: "/documents/types", columns: [{ key: "name", label: "Name", link: true }, { key: "key", label: "Key" }], nav: DOC_NAV }} />; }

/* =============================== COMPLIANCE =============================== */
const COMP_NAV = [
  { label: "Compliance", href: "/compliance" },
  { label: "Aging", href: "/compliance/aging" },
  { label: "Expiring", href: "/compliance/expiring" },
  { label: "By person", href: "/compliance/by-person" },
  { label: "Mine", href: "/compliance/mine" },
  { label: "Obligations", href: "/compliance/obligations" },
];
const COMP_STATUSES = ["all", "active", "paused", "archived"] as const;
const COMP_COLUMNS: Column[] = [
  { key: "title", label: "Obligation", link: true },
  { key: "sourceModule", label: "Source" },
  { key: "recurrenceKind", label: "Recurrence" },
  { key: "status", label: "Status" },
];

function compListSpec(basePath = "/compliance", title = "Compliance"): ListSpec {
  return {
    title,
    description: "Kewajiban kepatuhan dan status pemenuhannya di seluruh modul Nathara HSE.",
    entity: "compliance-obligations",
    basePath,
    statuses: COMP_STATUSES,
    columns: COMP_COLUMNS,
    nav: COMP_NAV,
    createLabel: "New obligation",
    createFields: [
      { name: "title", label: "Title", required: true },
      { name: "sourceModule", label: "Source module", required: true },
      { name: "recurrenceKind", label: "Recurrence kind", required: true },
      { name: "nextDueAt", label: "Next due (ISO)" },
    ],
    defaults: { subjectKind: "per_person", recurrence: { kind: "one_time" }, targetRef: {} },
  };
}

export function CompliancePage() { return <DomainListPage spec={compListSpec()} />; }
export function ComplianceObligationsPage() { return <DomainListPage spec={compListSpec("/compliance/obligations", "Compliance obligations")} />; }
export function ComplianceAgingPage() { return <DomainListPage spec={compListSpec("/compliance/aging", "Aging compliance")} />; }
export function ComplianceExpiringPage() { return <DomainListPage spec={compListSpec("/compliance/expiring", "Expiring compliance")} />; }
export function ComplianceByPersonPage() { return <ModulePage title="Compliance by person" description="Rekap kewajiban per people. Filter person memakai query `?q=` pada daftar kewajiban." back="/compliance" nav={COMP_NAV} />; }
export function ComplianceMinePage() { return <DomainListPage spec={compListSpec("/compliance/mine", "My compliance")} />; }
export function ComplianceObligationDetailPage() {
  return <DomainDetailPage entity="compliance-obligations" basePath="/compliance/obligations" title="Obligation" fields={["title", "sourceModule", "subjectKind", "workerType", "status", "recurrenceKind", "recurrence", "targetRef", "sourceKey", "lastScannedAt", "nextDueAt", "notes"]} workflow={{ field: "status", statuses: COMP_STATUSES.filter((s) => s !== "all") }} />;
}
export function ComplianceObligationHistoryPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Obligation history" description={`Riwayat evaluasi kewajiban ${str(params.id)}. Audit ditulis BE pada setiap mutasi.`} back={`/compliance/obligations/${params.id ?? ""}`} nav={COMP_NAV} />;
}

/* ================================= JOURNALS =============================== */
const JRN_NAV = [
  { label: "Journals", href: "/journals" },
  { label: "Records", href: "/journals/records" },
  { label: "Tags", href: "/journals/tags" },
  { label: "Flows", href: "/journals/flows" },
  { label: "Manage", href: "/journals/manage" },
];
const JRN_STATUSES = ["all", "draft", "submitted", "archived"] as const;
const JRN_COLUMNS: Column[] = [
  { key: "reference", label: "Reference", link: true },
  { key: "title", label: "Title" },
  { key: "entryDate", label: "Entry date" },
  { key: "status", label: "Status" },
];

function jrnListSpec(basePath = "/journals", title = "Journals"): ListSpec {
  return {
    title,
    description: "Jurnal harian lapangan K3: catatan, bukti foto, dan tag per pekerja.",
    entity: "journals",
    basePath,
    statuses: JRN_STATUSES,
    columns: JRN_COLUMNS,
    nav: JRN_NAV,
    createLabel: "New entry",
    createFields: [
      { name: "reference", label: "Reference", required: true },
      { name: "entryDate", label: "Entry date", type: "date", required: true },
      { name: "title", label: "Title" },
      { name: "personId", label: "Person id" },
    ],
    defaults: { definition: "worker", status: "draft", tagsCache: [], aiMeta: {}, metadata: {} },
  };
}

export function JournalsPage() { return <DomainListPage spec={jrnListSpec()} />; }
export function JournalRecordsPage() { return <DomainListPage spec={jrnListSpec("/journals/records", "Journal records")} />; }
export function JournalManagePage() { return <DomainListPage spec={jrnListSpec("/journals/manage", "Journal administration")} />; }
export function JournalDetailPage() {
  return <DomainDetailPage entity="journals" basePath="/journals" title="Journal entry" fields={["reference", "title", "entryDate", "definition", "personId", "supervisorPersonId", "siteOrgUnitId", "status", "bodyText", "summary", "tagsCache", "submittedAt", "lockedAt"]} workflow={{ field: "status", statuses: JRN_STATUSES.filter((s) => s !== "all") }} />;
}
export function JournalTagsPage() { return <ModulePage title="Journal tags" description="Kosakata tag jurnal yang terkurasi. Tag entri disimpan sebagai tagsCache via endpoint jurnal." back="/journals" nav={JRN_NAV} />; }
export function JournalFlowsPage() { return <ModulePage title="Journal flows" description="Alur otomasi jurnal. Konfigurasi alur dikelola di modul admin." back="/journals" nav={JRN_NAV} />; }

/* ================================= REPORTS ================================ */
const RPT_NAV = [
  { label: "Reports", href: "/reports" },
  { label: "Definitions", href: "/reports/definitions" },
  { label: "Schedules", href: "/reports/schedules" },
  { label: "Briefs", href: "/reports/briefs" },
];
const RPT_STATES = ["all", "draft", "published", "archived"] as const;
const RPT_COLUMNS: Column[] = [
  { key: "name", label: "Report", link: true },
  { key: "category", label: "Category" },
  { key: "state", label: "State" },
  { key: "slug", label: "Slug" },
];

function rptListSpec(basePath = "/reports", title = "Reports"): ListSpec {
  return {
    title,
    description: "Definisi laporan custom Nathara HSE — query/layout disimpan sebagai jsonb.",
    entity: "reports",
    basePath,
    statuses: RPT_STATES,
    columns: RPT_COLUMNS,
    nav: RPT_NAV,
    createLabel: "New definition",
    createFields: [
      { name: "name", label: "Name", required: true },
      { name: "slug", label: "Slug", required: true },
      { name: "category", label: "Category", required: true },
      { name: "description", label: "Description" },
    ],
    defaults: { query: {}, layout: {}, state: "draft", tags: [] },
  };
}

export function ReportsPage() { return <DomainListPage spec={rptListSpec()} />; }
export function ReportDefinitionsPage() { return <DomainListPage spec={rptListSpec("/reports/definitions", "Report definitions")} />; }
export function ReportDefinitionNewPage() { return <NewRedirect to="/reports/definitions?drawer=new" />; }
export function ReportDefinitionDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return (
    <div className="space-y-5">
      <DomainDetailPage entity="reports" basePath="/reports/definitions" title="Report definition" fields={["name", "slug", "category", "description", "state", "query", "layout", "tags", "seedKey"]} workflow={{ field: "state", statuses: RPT_STATES.filter((s) => s !== "all") }} />
      <SpecialExport title="Ekspor definisi laporan (via BE)" items={[
        { label: "CSV", href: `/reports/definitions/${params.id ?? ""}/export?format=csv` },
        { label: "XLSX", href: `/reports/definitions/${params.id ?? ""}/export?format=xlsx` },
        { label: "PDF", href: `/reports/definitions/${params.id ?? ""}/export?format=pdf` },
      ]} />
    </div>
  );
}
export function ReportDefinitionEditPage() { return <DomainDetailPage entity="reports" basePath="/reports/definitions" title="Edit report definition" fields={["name", "slug", "category", "description", "state", "query", "layout", "tags"]} workflow={{ field: "state", statuses: RPT_STATES.filter((s) => s !== "all") }} />; }
export function ReportSchedulesPage() {
  return <DomainListPage spec={{ title: "Report schedules", description: "Jadwal pengiriman laporan.", entity: "report-schedules", basePath: "/reports/schedules", columns: [{ key: "name", label: "Schedule", link: true }, { key: "cadence", label: "Cadence" }, { key: "nextRunAt", label: "Next run" }, { key: "active", label: "Active" }], nav: RPT_NAV }} />;
}
export function ReportScheduleDetailPage() {
  return <DomainDetailPage entity="report-schedules" basePath="/reports/schedules" title="Report schedule" fields={["name", "definitionId", "cadence", "repeatEvery", "hour", "minute", "timezone", "startsOn", "endsOn", "nextRunAt", "lastRunAt", "recipientEmails"]} toggle={{ field: "active", label: "Active" }} />;
}
export function ReportScheduleRunDetailPage() {
  const params = useParams({ strict: false }) as { id?: string; runId?: string };
  return <ModulePage title="Report run" description={`Run laporan ${str(params.runId)} — metadata dibaca same-origin dari /v1/report-runs.`} back="/reports/schedules" nav={RPT_NAV} extra={<div className="flex flex-wrap gap-3 text-sm">
    <a className="text-teal-700 underline dark:text-teal-300" href={`/v1/report-runs/${params.runId ?? ""}`}>Lihat metadata run (JSON)</a>
    <a className="text-teal-700 underline dark:text-teal-300" href={`/v1/reports/schedules/${params.id ?? ""}/runs/${params.runId ?? ""}/pdf`}>Unduh PDF run</a>
  </div>} />;
}
export function ReportBriefsPage() { return <ModulePage title="AI briefs" description="Ringkasan AI non-aktif sampai batch AI; tombol akan disabled bila AI_API_* tidak tersedia." back="/reports" nav={RPT_NAV} />; }
export function ReportBriefDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="AI brief" description={`Brief ${str(params.id)} menyusul pada batch AI (default non-aktif).`} back="/reports/briefs" nav={RPT_NAV} />;
}
export function ReportBriefNewPage() { return <ModulePage title="New AI brief" description="Pembuatan brief AI dinonaktifkan sampai konfigurasi AI disetujui." back="/reports/briefs" nav={RPT_NAV} />; }
export function ReportBriefRunDetailPage() {
  const params = useParams({ strict: false }) as { id?: string; runId?: string };
  return <ModulePage title="AI brief run" description={`Run ${str(params.runId)} untuk brief ${str(params.id)} menyusul pada batch AI.`} back="/reports/briefs" nav={RPT_NAV} />;
}
