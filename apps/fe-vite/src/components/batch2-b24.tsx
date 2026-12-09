/**
 * B2-4 — 60 halaman code-based: people (17) + training (30) + ppe (13)
 * (SA-HSE-0012 §6/§7.2). URL identik dengan page Next lama
 * (`[x]` → `$x`, group `(app)` → pathless layout + <Outlet/>).
 *
 * Sama seperti B2-2/B2-3: UI/UX mengikuti source lama (judul, card, sub-nav);
 * HANYA pengambilan data yang berubah RSC → fetch same-origin `/v1/*`.
 * Cetak PDF/badge/sertifikat sengaja NON-PDF (json) — menyusul B2-6.
 * NOL next/*, NOL "use client", NOL secret/kredensial di bundle, NOL dep baru.
 * Guard SEJATI tetap di BE Hono (`admin` + `HSE`); FE hanya redirect tipis.
 */
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { apiFetch } from "../lib/api";
import { listEntity } from "../lib/data";
import { DetailExport, ListExport, PostExportButton, SpecialExport } from "./batch2-b26";

type Row = Record<string, unknown>;
const EMPTY = "—";

function str(value: unknown, fallback = EMPTY): string {
  if (value === null || value === undefined || value === "") return fallback;
  return String(value);
}

function titleOf(row: Row): string {
  const person = [row.firstName, row.lastName].filter(Boolean).join(" ").trim();
  return str(
    row.title ?? row.name ?? row.formalName ?? person ?? row.employeeNo ?? row.serialNumber ?? row.id,
    EMPTY,
  );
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
                  ) : column.key === "status" ? (
                    <StatusBadge value={row.status} />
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
    const body: Record<string, unknown> = {};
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
}: {
  entity: string;
  basePath: string;
  title: string;
  fields: string[];
  workflow?: { field: string; statuses: readonly string[] };
  toggle?: { field: string; label: string };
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
    setMessage(result.ok ? `Status → ${status}` : "Gagal mengubah status.");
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
      <PageHead title={title} actions={<Link to={back as never} className="btn">Back</Link>} />
      {nav && <SubNav items={nav} />}
      <section className="card"><p>{description}</p></section>
    </div>
  );
}

/* ================================= PEOPLE ================================= */
const PEOPLE_NAV = [
  { label: "People", href: "/people" },
  { label: "Crews", href: "/people/crews" },
  { label: "Departments", href: "/people/departments" },
  { label: "Titles", href: "/people/titles" },
  { label: "Trades", href: "/people/trades" },
  { label: "Groups", href: "/people/groups" },
  { label: "Org chart", href: "/people/org-chart" },
  { label: "Badge design", href: "/people/badges/design" },
  { label: "Manage", href: "/people/manage" },
];
const PEOPLE_STATUSES = ["all", "active", "inactive", "terminated"] as const;
const PEOPLE_COLUMNS: Column[] = [
  { key: "employeeNo", label: "Employee no", link: true },
  { key: "firstName", label: "First name" },
  { key: "lastName", label: "Last name" },
  { key: "status", label: "Status" },
];

export function PeoplePage() {
  return <DomainListPage spec={{
    title: "People",
    entity: "people",
    basePath: "/people",
    statuses: PEOPLE_STATUSES,
    columns: PEOPLE_COLUMNS,
    nav: PEOPLE_NAV,
    createLabel: "New person",
    createFields: [
      { name: "firstName", label: "First name", required: true },
      { name: "lastName", label: "Last name", required: true },
      { name: "employeeNo", label: "Employee no" },
      { name: "email", label: "Email", type: "email" },
    ],
  }} />;
}
export function PersonDetailPage() {
  return <DomainDetailPage
    entity="people" basePath="/people" title="Person"
    fields={["firstName", "lastName", "formalName", "employeeNo", "externalEmployeeId", "dateOfBirth", "hireDate", "terminationDate", "departmentId", "tradeId", "crewId", "locationOrgUnitId", "email", "phone", "emergencyContactName", "emergencyContactPhone", "status", "notes"]}
    workflow={{ field: "status", statuses: PEOPLE_STATUSES.filter((s) => s !== "all") }}
  />;
}
export function PersonNewPage() { return <NewRedirect to="/people?drawer=new" />; }
export function PeopleBadgeDesignPage() {
  return <ModulePage title="Badge design" description="Tata letak kartu identitas people. Pratinjau data via GET /v1/people/:id/badge (JSON); cetak kartu/QR menyusul pada modul ekspor." back="/people" nav={PEOPLE_NAV} />;
}
export function PeopleCrewsPage() { return <ModulePage title="Crews" description="Kelompok kerja yang dipakai pada pendataan people." back="/people" nav={PEOPLE_NAV} />; }
export function PeopleCustomFieldsPage() { return <ModulePage title="Custom fields" description="Field tambahan untuk data people. Konfigurasi dikelola di modul admin." back="/people" nav={PEOPLE_NAV} />; }
export function PeopleDepartmentsPage() { return <ModulePage title="Departments" description="Departemen untuk pengelompokan people." back="/people" nav={PEOPLE_NAV} />; }
export function PeopleGroupsPage() { return <ModulePage title="People groups" description="Grup people untuk audiens kepatuhan dan notifikasi." back="/people" nav={PEOPLE_NAV} />; }
export function PeopleGroupDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="People group" description={`Detail grup people ${str(params.id)}.`} back="/people/groups" nav={PEOPLE_NAV} />;
}
export function PeopleManagePage() { return <ModulePage title="People administration" description="Pengelolaan modul people tersedia di halaman admin Nathara HSE." back="/people" nav={PEOPLE_NAV} />; }
export function PeopleOrgChartPage() { return <ModulePage title="Organization chart" description="Bagan pelaporan people berdasarkan managerPersonId." back="/people" nav={PEOPLE_NAV} />; }
export function PeopleTitlesPage() { return <ModulePage title="Titles" description="Jabatan yang dapat ditetapkan pada people." back="/people" nav={PEOPLE_NAV} />; }
export function PeopleTitleDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Title" description={`Detail jabatan ${str(params.id)}.`} back="/people/titles" nav={PEOPLE_NAV} />;
}
export function PeopleTitlePdfPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Title PDF" description={`Cetak PDF jabatan ${str(params.id)} menyusul pada modul ekspor (B2-6).`} back={`/people/titles/${params.id ?? ""}`} nav={PEOPLE_NAV} />;
}
export function PeopleTitleTasksPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Title tasks" description={`Tugas terkait jabatan ${str(params.id)}.`} back={`/people/titles/${params.id ?? ""}`} nav={PEOPLE_NAV} />;
}
export function PeopleTitleNewPage() { return <NewRedirect to="/people/titles" />; }
export function PeopleTradesPage() { return <ModulePage title="Trades" description="Keahlian/Trade yang dipakai pada pendataan people." back="/people" nav={PEOPLE_NAV} />; }

/* ================================= TRAINING =============================== */
const TRAINING_NAV = [
  { label: "Training", href: "/training" },
  { label: "Records", href: "/training/records" },
  { label: "Courses", href: "/training/courses" },
  { label: "Classes", href: "/training/classes" },
  { label: "Assessments", href: "/training/assessments" },
  { label: "Skills", href: "/training/skills" },
  { label: "Authorities", href: "/training/authorities" },
  { label: "Library", href: "/training/library" },
  { label: "Learn", href: "/training/learn" },
  { label: "Credential designs", href: "/training/credential-designs" },
  { label: "Manage", href: "/training/manage" },
];
const TRAINING_COLUMNS: Column[] = [
  { key: "personId", label: "Person", link: true },
  { key: "courseId", label: "Course" },
  { key: "source", label: "Source" },
  { key: "completedOn", label: "Completed" },
];

export function TrainingPage() {
  return <DomainListPage spec={{
    title: "Training",
    description: "Ringkasan catatan pelatihan dan sertifikat Nathara HSE.",
    entity: "training",
    basePath: "/training",
    columns: TRAINING_COLUMNS,
    nav: TRAINING_NAV,
    createLabel: "New record",
    createFields: [
      { name: "personId", label: "Person id" },
      { name: "courseId", label: "Course id" },
      { name: "source", label: "Source" },
      { name: "completedOn", label: "Completed on", type: "date" },
      { name: "expiresOn", label: "Expires on", type: "date" },
    ],
  }} />;
}
export function TrainingRecordsPage() {
  return <DomainListPage spec={{
    title: "Training records",
    entity: "training",
    basePath: "/training/records",
    columns: TRAINING_COLUMNS,
    nav: TRAINING_NAV,
    createLabel: "New record",
    createFields: [
      { name: "personId", label: "Person id" },
      { name: "courseId", label: "Course id" },
      { name: "source", label: "Source" },
      { name: "completedOn", label: "Completed on", type: "date" },
    ],
  }} />;
}
export function TrainingRecordDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  const id = params.id ?? "";
  return (
    <div className="space-y-5">
      <DomainDetailPage
        entity="training" basePath="/training/records" title="Training record"
        fields={["personId", "courseId", "classId", "source", "score", "grade", "completedOn", "expiresOn", "instructor", "evaluatorPersonId", "certificateType", "issuedByTenantUserId", "details", "notes"]}
      />
      <SpecialExport title="Sertifikat & kartu kredensial (via BE)" items={[
        { label: "Sertifikat PDF", href: `/training/records/${id}/certificate` },
      ]} />
      <PostExportButton path="/training/records/wallet-cards" label="Cetak wallet card" body={{ recordIds: id ? [id] : [] }} />
    </div>
  );
}
export function TrainingAssessmentsPage() { return <ModulePage title="Training assessments" description="Penilaian kompetensi peserta pelatihan." back="/training" nav={TRAINING_NAV} />; }
export function TrainingAssessmentDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Training assessment" description={`Detail penilaian ${str(params.id)}.`} back="/training/assessments" nav={TRAINING_NAV} />;
}
export function TrainingAssessmentCertificatePage() {
  const params = useParams({ strict: false }) as { id?: string };
  return (
    <div className="space-y-5">
      <ModulePage title="Assessment certificate" description={`Sertifikat penilaian ${str(params.id)} dicetak oleh BE.`} back={`/training/assessments/${params.id ?? ""}`} nav={TRAINING_NAV} />
      <SpecialExport title="Cetak (via BE)" items={[
        { label: "Assessment PDF", href: `/training/assessments/${params.id ?? ""}/pdf` },
      ]} />
    </div>
  );
}
export function TrainingAssessmentTypesPage() { return <ModulePage title="Assessment types" description="Jenis-jenis penilaian pelatihan." back="/training/assessments" nav={TRAINING_NAV} />; }
export function TrainingAssessmentTypeDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Assessment type" description={`Detail jenis penilaian ${str(params.id)}.`} back="/training/assessments/types" nav={TRAINING_NAV} />;
}
export function TrainingAuthoritiesPage() { return <ModulePage title="Authorities" description="Otoritas penerbit sertifikat dan pelatihan." back="/training" nav={TRAINING_NAV} />; }
export function TrainingAuthorityDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Authority" description={`Detail otoritas ${str(params.id)}.`} back="/training/authorities" nav={TRAINING_NAV} />;
}
export function TrainingClassesPage() { return <ModulePage title="Classes" description="Kelas pelatihan yang dijadwalkan." back="/training" nav={TRAINING_NAV} />; }
export function TrainingClassDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Training class" description={`Detail kelas ${str(params.id)}.`} back="/training/classes" nav={TRAINING_NAV} />;
}
export function TrainingClassCalendarPage() { return <ModulePage title="Class calendar" description="Kalender jadwal kelas pelatihan." back="/training/classes" nav={TRAINING_NAV} />; }
export function TrainingClassFlowsPage() { return <ModulePage title="Class automations" description="Alur otomasi kelas pelatihan. Konfigurasi alur dikelola di modul admin." back="/training/classes" nav={TRAINING_NAV} />; }
export function TrainingCoursesPage() { return <ModulePage title="Courses" description="Kursus dan materinya." back="/training" nav={TRAINING_NAV} />; }
export function TrainingCourseDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Course" description={`Detail kursus ${str(params.id)}.`} back="/training/courses" nav={TRAINING_NAV} />;
}
export function TrainingCourseCompletionsPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Course completions" description={`Peserta yang menyelesaikan kursus ${str(params.id)}.`} back={`/training/courses/${params.id ?? ""}`} nav={TRAINING_NAV} />;
}
export function TrainingCourseEvaluationsPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Course evaluations" description={`Evaluasi kursus ${str(params.id)}.`} back={`/training/courses/${params.id ?? ""}`} nav={TRAINING_NAV} />;
}
export function TrainingCoursePresentPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Course attendance" description={`Kehadiran kursus ${str(params.id)}.`} back={`/training/courses/${params.id ?? ""}`} nav={TRAINING_NAV} />;
}
export function TrainingCredentialDesignsPage() { return <ModulePage title="Credential designs" description="Tata letak sertifikat dan kartu kredensial. Pratinjau/unduh menyusul pada modul ekspor (B2-6)." back="/training" nav={TRAINING_NAV} />; }
export function TrainingFlowsPage() { return <ModulePage title="Training automations" description="Alur otomasi pelatihan. Konfigurasi alur dikelola di modul admin." back="/training" nav={TRAINING_NAV} />; }
export function TrainingLearnPage() { return <ModulePage title="Learn" description="Daftar pembelajaran mandiri yang tersedia." back="/training" nav={TRAINING_NAV} />; }
export function TrainingLearnCoursePage() {
  const params = useParams({ strict: false }) as { courseId?: string };
  return <ModulePage title="Learn course" description={`Materi kursus ${str(params.courseId)}.`} back="/training/learn" nav={TRAINING_NAV} />;
}
export function TrainingLibraryPage() { return <ModulePage title="Library" description="Pustaka materi pelatihan." back="/training" nav={TRAINING_NAV} />; }
export function TrainingLibraryDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Library item" description={`Detail materi ${str(params.id)}.`} back="/training/library" nav={TRAINING_NAV} />;
}
export function TrainingManagePage() { return <ModulePage title="Training administration" description="Pengelolaan modul pelatihan tersedia di halaman admin Nathara HSE." back="/training" nav={TRAINING_NAV} />; }
export function TrainingSkillsPage() { return <ModulePage title="Skills" description="Kemampuan yang terdaftar pada people." back="/training" nav={TRAINING_NAV} />; }
export function TrainingSkillDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Skill" description={`Detail kemampuan ${str(params.id)}.`} back="/training/skills" nav={TRAINING_NAV} />;
}
export function TrainingSkillTypesPage() { return <ModulePage title="Skill types" description="Kategori kemampuan." back="/training/skills" nav={TRAINING_NAV} />; }
export function TrainingSkillTypeDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Skill type" description={`Detail kategori kemampuan ${str(params.id)}.`} back="/training/skills/types" nav={TRAINING_NAV} />;
}

/* =================================== PPE ================================== */
const PPE_NAV = [
  { label: "PPE", href: "/ppe" },
  { label: "Types", href: "/ppe/types" },
  { label: "Banks", href: "/ppe/banks" },
  { label: "Inspections", href: "/ppe/inspections" },
  { label: "Issue", href: "/ppe/issue" },
  { label: "Manage", href: "/ppe/manage" },
];
const PPE_STATUSES = ["all", "in_stock", "issued", "returned", "out_of_service", "discarded", "expired"] as const;
const PPE_COLUMNS: Column[] = [
  { key: "serialNumber", label: "Serial", link: true },
  { key: "size", label: "Size" },
  { key: "status", label: "Status" },
  { key: "expiresOn", label: "Expires" },
];

export function PpePage() {
  return <DomainListPage spec={{
    title: "PPE",
    entity: "ppe",
    basePath: "/ppe",
    statuses: PPE_STATUSES,
    columns: PPE_COLUMNS,
    nav: PPE_NAV,
    createLabel: "New item",
    createFields: [
      { name: "typeId", label: "Type id", required: true },
      { name: "serialNumber", label: "Serial number" },
      { name: "size", label: "Size" },
      { name: "currentHolderPersonId", label: "Holder person id" },
    ],
  }} />;
}
export function PpeNewPage() { return <NewRedirect to="/ppe?drawer=new" />; }
export function PpeDetailPage() {
  return <DomainDetailPage
    entity="ppe" basePath="/ppe" title="PPE item"
    fields={["typeId", "serialNumber", "size", "status", "isDraft", "currentHolderPersonId", "purchaseDate", "expiresOn", "lastInspectionOn", "nextInspectionDue", "lastAnnualInspectionOn", "nextAnnualInspectionDue", "notes"]}
    workflow={{ field: "status", statuses: PPE_STATUSES.filter((s) => s !== "all") }}
    toggle={{ field: "isDraft", label: "Draft" }}
  />;
}
export function PpeBanksPage() { return <ModulePage title="PPE banks" description="Pustaka kriteria inspeksi APD yang dapat dipakai ulang." back="/ppe" nav={PPE_NAV} />; }
export function PpeBankDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="PPE bank" description={`Detail pustaka kriteria ${str(params.id)}.`} back="/ppe/banks" nav={PPE_NAV} />;
}
export function PpeCustomFieldsPage() { return <ModulePage title="Custom fields" description="Field tambahan untuk data APD. Konfigurasi dikelola di modul admin." back="/ppe" nav={PPE_NAV} />; }
export function PpeFlowsPage() { return <ModulePage title="PPE automations" description="Alur otomasi APD. Konfigurasi alur dikelola di modul admin." back="/ppe" nav={PPE_NAV} />; }
export function PpeInspectionsPage() { return <ModulePage title="PPE inspections" description="Inspeksi pra-pakai dan tahunan APD." back="/ppe" nav={PPE_NAV} />; }
export function PpeIssuePage() { return <ModulePage title="PPE issue" description="Buku besar penerbitan, pengembalian, dan penggantian APD." back="/ppe" nav={PPE_NAV} />; }
export function PpeManagePage() { return <ModulePage title="PPE administration" description="Pengelolaan modul APD tersedia di halaman admin Nathara HSE." back="/ppe" nav={PPE_NAV} />; }
export function PpeTypesPage() { return <ModulePage title="PPE types" description="Jenis-jenis APD yang dipakai saat pendataan." back="/ppe" nav={PPE_NAV} />; }
export function PpeTypeDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="PPE type" description={`Detail jenis APD ${str(params.id)}.`} back="/ppe/types" nav={PPE_NAV} />;
}
export function PpeTypeNewPage() { return <NewRedirect to="/ppe/types" />; }
