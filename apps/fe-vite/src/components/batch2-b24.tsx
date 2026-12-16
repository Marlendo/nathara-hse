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
              ) : column.key === "status" ? (
                <StatusBadge value={row.status} />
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
};

function DomainListPage({ spec }: { spec: ListSpec }) {
  const query = listQuery();
  const { rows, total, loading, reload } = useList(spec.entity, query);
  // Modal create lokal: URL tidak berubah (tetap /people dll).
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
    setMessage(result.ok ? `Status → ${statusLabelId(status)}` : "Gagal mengubah status.");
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

/* ================================= PEOPLE ================================= */
const PEOPLE_NAV = [
  { label: "Orang", href: "/people" },
  { label: "Regu", href: "/people/crews" },
  { label: "Departemen", href: "/people/departments" },
  { label: "Jabatan", href: "/people/titles" },
  { label: "Keahlian", href: "/people/trades" },
  { label: "Grup", href: "/people/groups" },
  { label: "Bagan organisasi", href: "/people/org-chart" },
  { label: "Desain badge", href: "/people/badges/design" },
  { label: "Kelola", href: "/people/manage" },
];
const PEOPLE_STATUSES = ["all", "active", "inactive", "terminated"] as const;
const PEOPLE_COLUMNS: Column[] = [
  { key: "employeeNo", label: "No. karyawan", link: true },
  { key: "firstName", label: "Nama depan" },
  { key: "lastName", label: "Nama belakang" },
  { key: "status", label: "Status" },
];

export function PeoplePage() {
  return <DomainListPage spec={{
    title: "Orang",
    entity: "people",
    basePath: "/people",
    statuses: PEOPLE_STATUSES,
    columns: PEOPLE_COLUMNS,
    nav: PEOPLE_NAV,
    createLabel: "Orang baru",
    createFields: [
      { name: "firstName", label: "Nama depan", required: true },
      { name: "lastName", label: "Nama belakang", required: true },
      { name: "employeeNo", label: "No. karyawan" },
      { name: "email", label: "Email", type: "email" },
    ],
  }} />;
}
export function PersonDetailPage() {
  return <DomainDetailPage
    entity="people" basePath="/people" title="Orang"
    fields={["firstName", "lastName", "formalName", "employeeNo", "externalEmployeeId", "dateOfBirth", "hireDate", "terminationDate", "departmentId", "tradeId", "crewId", "locationOrgUnitId", "email", "phone", "emergencyContactName", "emergencyContactPhone", "status", "notes"]}
    workflow={{ field: "status", statuses: PEOPLE_STATUSES.filter((s) => s !== "all") }}
  />;
}
export function PersonNewPage() { return <NewRedirect to="/people" />; }
export function PeopleBadgeDesignPage() {
  return <ModulePage title="Desain badge" description="Tata letak kartu identitas orang. Pratinjau data via GET /v1/people/:id/badge (JSON); cetak kartu/QR menyusul pada modul ekspor." back="/people" nav={PEOPLE_NAV} />;
}
export function PeopleCrewsPage() { return <ModulePage title="Regu" description="Kelompok kerja yang dipakai pada pendataan orang." back="/people" nav={PEOPLE_NAV} />; }
export function PeopleCustomFieldsPage() { return <ModulePage title="Field kustom" description="Field tambahan untuk data orang. Konfigurasi dikelola di modul admin." back="/people" nav={PEOPLE_NAV} />; }
export function PeopleDepartmentsPage() { return <ModulePage title="Departemen" description="Departemen untuk pengelompokan orang." back="/people" nav={PEOPLE_NAV} />; }
export function PeopleGroupsPage() { return <ModulePage title="Grup orang" description="Grup orang untuk audiens kepatuhan dan notifikasi." back="/people" nav={PEOPLE_NAV} />; }
export function PeopleGroupDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Grup orang" description={`Detail grup orang ${str(params.id)}.`} back="/people/groups" nav={PEOPLE_NAV} />;
}
export function PeopleManagePage() { return <ModulePage title="Administrasi orang" description="Pengelolaan modul orang tersedia di halaman admin Nathara HSE." back="/people" nav={PEOPLE_NAV} />; }
export function PeopleOrgChartPage() { return <ModulePage title="Bagan organisasi" description="Bagan pelaporan orang berdasarkan managerPersonId." back="/people" nav={PEOPLE_NAV} />; }
export function PeopleTitlesPage() { return <ModulePage title="Jabatan" description="Jabatan yang dapat ditetapkan pada orang." back="/people" nav={PEOPLE_NAV} />; }
export function PeopleTitleDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Jabatan" description={`Detail jabatan ${str(params.id)}.`} back="/people/titles" nav={PEOPLE_NAV} />;
}
export function PeopleTitlePdfPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="PDF jabatan" description={`Cetak PDF jabatan ${str(params.id)} menyusul pada modul ekspor (B2-6).`} back={`/people/titles/${params.id ?? ""}`} nav={PEOPLE_NAV} />;
}
export function PeopleTitleTasksPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Tugas jabatan" description={`Tugas terkait jabatan ${str(params.id)}.`} back={`/people/titles/${params.id ?? ""}`} nav={PEOPLE_NAV} />;
}
export function PeopleTitleNewPage() { return <NewRedirect to="/people/titles" />; }
export function PeopleTradesPage() { return <ModulePage title="Keahlian" description="Keahlian yang dipakai pada pendataan orang." back="/people" nav={PEOPLE_NAV} />; }

/* ================================= TRAINING =============================== */
const TRAINING_NAV = [
  { label: "Pelatihan", href: "/training" },
  { label: "Catatan", href: "/training/records" },
  { label: "Kursus", href: "/training/courses" },
  { label: "Kelas", href: "/training/classes" },
  { label: "Penilaian", href: "/training/assessments" },
  { label: "Kemampuan", href: "/training/skills" },
  { label: "Otoritas", href: "/training/authorities" },
  { label: "Pustaka", href: "/training/library" },
  { label: "Pembelajaran", href: "/training/learn" },
  { label: "Desain kredensial", href: "/training/credential-designs" },
  { label: "Kelola", href: "/training/manage" },
];
const TRAINING_COLUMNS: Column[] = [
  { key: "personId", label: "Orang", link: true },
  { key: "courseId", label: "Kursus" },
  { key: "source", label: "Sumber" },
  { key: "completedOn", label: "Selesai" },
];

export function TrainingPage() {
  return <DomainListPage spec={{
    title: "Pelatihan",
    description: "Ringkasan catatan pelatihan dan sertifikat Nathara HSE.",
    entity: "training",
    basePath: "/training",
    columns: TRAINING_COLUMNS,
    nav: TRAINING_NAV,
    createLabel: "Catatan baru",
    createFields: [
      { name: "personId", label: "ID orang" },
      { name: "courseId", label: "ID kursus" },
      { name: "source", label: "Sumber" },
      { name: "completedOn", label: "Tanggal selesai", type: "date" },
      { name: "expiresOn", label: "Tanggal kedaluwarsa", type: "date" },
    ],
  }} />;
}
export function TrainingRecordsPage() {
  return <DomainListPage spec={{
    title: "Catatan pelatihan",
    entity: "training",
    basePath: "/training/records",
    columns: TRAINING_COLUMNS,
    nav: TRAINING_NAV,
    createLabel: "Catatan baru",
    createFields: [
      { name: "personId", label: "ID orang" },
      { name: "courseId", label: "ID kursus" },
      { name: "source", label: "Sumber" },
      { name: "completedOn", label: "Tanggal selesai", type: "date" },
    ],
  }} />;
}
export function TrainingRecordDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  const id = params.id ?? "";
  return (
    <div className="space-y-5">
      <DomainDetailPage
        entity="training" basePath="/training/records" title="Catatan pelatihan"
        fields={["personId", "courseId", "classId", "source", "score", "grade", "completedOn", "expiresOn", "instructor", "evaluatorPersonId", "certificateType", "issuedByTenantUserId", "details", "notes"]}
      />
      <SpecialExport title="Sertifikat & kartu kredensial (via BE)" items={[
        { label: "Sertifikat PDF", href: `/training/records/${id}/certificate` },
      ]} />
      <PostExportButton path="/training/records/wallet-cards" label="Cetak kartu kredensial" body={{ recordIds: id ? [id] : [] }} />
    </div>
  );
}
export function TrainingAssessmentsPage() { return <ModulePage title="Penilaian pelatihan" description="Penilaian kompetensi peserta pelatihan." back="/training" nav={TRAINING_NAV} />; }
export function TrainingAssessmentDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Penilaian pelatihan" description={`Detail penilaian ${str(params.id)}.`} back="/training/assessments" nav={TRAINING_NAV} />;
}
export function TrainingAssessmentCertificatePage() {
  const params = useParams({ strict: false }) as { id?: string };
  return (
    <div className="space-y-5">
      <ModulePage title="Sertifikat penilaian" description={`Sertifikat penilaian ${str(params.id)} dicetak oleh BE.`} back={`/training/assessments/${params.id ?? ""}`} nav={TRAINING_NAV} />
      <SpecialExport title="Cetak (via BE)" items={[
        { label: "PDF penilaian", href: `/training/assessments/${params.id ?? ""}/pdf` },
      ]} />
    </div>
  );
}
export function TrainingAssessmentTypesPage() { return <ModulePage title="Jenis penilaian" description="Jenis-jenis penilaian pelatihan." back="/training/assessments" nav={TRAINING_NAV} />; }
export function TrainingAssessmentTypeDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Jenis penilaian" description={`Detail jenis penilaian ${str(params.id)}.`} back="/training/assessments/types" nav={TRAINING_NAV} />;
}
export function TrainingAuthoritiesPage() { return <ModulePage title="Otoritas" description="Otoritas penerbit sertifikat dan pelatihan." back="/training" nav={TRAINING_NAV} />; }
export function TrainingAuthorityDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Otoritas" description={`Detail otoritas ${str(params.id)}.`} back="/training/authorities" nav={TRAINING_NAV} />;
}
export function TrainingClassesPage() { return <ModulePage title="Kelas" description="Kelas pelatihan yang dijadwalkan." back="/training" nav={TRAINING_NAV} />; }
export function TrainingClassDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Kelas pelatihan" description={`Detail kelas ${str(params.id)}.`} back="/training/classes" nav={TRAINING_NAV} />;
}
export function TrainingClassCalendarPage() { return <ModulePage title="Kalender kelas" description="Kalender jadwal kelas pelatihan." back="/training/classes" nav={TRAINING_NAV} />; }
export function TrainingClassFlowsPage() { return <ModulePage title="Otomasi kelas" description="Alur otomasi kelas pelatihan. Konfigurasi alur dikelola di modul admin." back="/training/classes" nav={TRAINING_NAV} />; }
export function TrainingCoursesPage() { return <ModulePage title="Kursus" description="Kursus dan materinya." back="/training" nav={TRAINING_NAV} />; }
export function TrainingCourseDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Kursus" description={`Detail kursus ${str(params.id)}.`} back="/training/courses" nav={TRAINING_NAV} />;
}
export function TrainingCourseCompletionsPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Penyelesaian kursus" description={`Peserta yang menyelesaikan kursus ${str(params.id)}.`} back={`/training/courses/${params.id ?? ""}`} nav={TRAINING_NAV} />;
}
export function TrainingCourseEvaluationsPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Evaluasi kursus" description={`Evaluasi kursus ${str(params.id)}.`} back={`/training/courses/${params.id ?? ""}`} nav={TRAINING_NAV} />;
}
export function TrainingCoursePresentPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Kehadiran kursus" description={`Kehadiran kursus ${str(params.id)}.`} back={`/training/courses/${params.id ?? ""}`} nav={TRAINING_NAV} />;
}
export function TrainingCredentialDesignsPage() { return <ModulePage title="Desain kredensial" description="Tata letak sertifikat dan kartu kredensial. Pratinjau/unduh menyusul pada modul ekspor (B2-6)." back="/training" nav={TRAINING_NAV} />; }
export function TrainingFlowsPage() { return <ModulePage title="Otomasi pelatihan" description="Alur otomasi pelatihan. Konfigurasi alur dikelola di modul admin." back="/training" nav={TRAINING_NAV} />; }
export function TrainingLearnPage() { return <ModulePage title="Pembelajaran" description="Daftar pembelajaran mandiri yang tersedia." back="/training" nav={TRAINING_NAV} />; }
export function TrainingLearnCoursePage() {
  const params = useParams({ strict: false }) as { courseId?: string };
  return <ModulePage title="Kursus pembelajaran" description={`Materi kursus ${str(params.courseId)}.`} back="/training/learn" nav={TRAINING_NAV} />;
}
export function TrainingLibraryPage() { return <ModulePage title="Pustaka" description="Pustaka materi pelatihan." back="/training" nav={TRAINING_NAV} />; }
export function TrainingLibraryDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Materi pustaka" description={`Detail materi ${str(params.id)}.`} back="/training/library" nav={TRAINING_NAV} />;
}
export function TrainingManagePage() { return <ModulePage title="Administrasi pelatihan" description="Pengelolaan modul pelatihan tersedia di halaman admin Nathara HSE." back="/training" nav={TRAINING_NAV} />; }
export function TrainingSkillsPage() { return <ModulePage title="Kemampuan" description="Kemampuan yang terdaftar pada orang." back="/training" nav={TRAINING_NAV} />; }
export function TrainingSkillDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Kemampuan" description={`Detail kemampuan ${str(params.id)}.`} back="/training/skills" nav={TRAINING_NAV} />;
}
export function TrainingSkillTypesPage() { return <ModulePage title="Jenis kemampuan" description="Kategori kemampuan." back="/training/skills" nav={TRAINING_NAV} />; }
export function TrainingSkillTypeDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Jenis kemampuan" description={`Detail kategori kemampuan ${str(params.id)}.`} back="/training/skills/types" nav={TRAINING_NAV} />;
}

/* =================================== PPE ================================== */
const PPE_NAV = [
  { label: "APD", href: "/ppe" },
  { label: "Jenis", href: "/ppe/types" },
  { label: "Pustaka", href: "/ppe/banks" },
  { label: "Inspeksi", href: "/ppe/inspections" },
  { label: "Penerbitan", href: "/ppe/issue" },
  { label: "Kelola", href: "/ppe/manage" },
];
const PPE_STATUSES = ["all", "in_stock", "issued", "returned", "out_of_service", "discarded", "expired"] as const;
const PPE_COLUMNS: Column[] = [
  { key: "serialNumber", label: "Serial", link: true },
  { key: "size", label: "Ukuran" },
  { key: "status", label: "Status" },
  { key: "expiresOn", label: "Kedaluwarsa" },
];

export function PpePage() {
  return <DomainListPage spec={{
    title: "APD",
    entity: "ppe",
    basePath: "/ppe",
    statuses: PPE_STATUSES,
    columns: PPE_COLUMNS,
    nav: PPE_NAV,
    createLabel: "APD baru",
    createFields: [
      { name: "typeId", label: "ID jenis", required: true },
      { name: "serialNumber", label: "Nomor seri" },
      { name: "size", label: "Ukuran" },
      { name: "currentHolderPersonId", label: "ID pemegang" },
    ],
  }} />;
}
export function PpeNewPage() { return <NewRedirect to="/ppe" />; }
export function PpeDetailPage() {
  return <DomainDetailPage
    entity="ppe" basePath="/ppe" title="Item APD"
    fields={["typeId", "serialNumber", "size", "status", "isDraft", "currentHolderPersonId", "purchaseDate", "expiresOn", "lastInspectionOn", "nextInspectionDue", "lastAnnualInspectionOn", "nextAnnualInspectionDue", "notes"]}
    workflow={{ field: "status", statuses: PPE_STATUSES.filter((s) => s !== "all") }}
    toggle={{ field: "isDraft", label: "Draf" }}
  />;
}
export function PpeBanksPage() { return <ModulePage title="Pustaka APD" description="Pustaka kriteria inspeksi APD yang dapat dipakai ulang." back="/ppe" nav={PPE_NAV} />; }
export function PpeBankDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Pustaka APD" description={`Detail pustaka kriteria ${str(params.id)}.`} back="/ppe/banks" nav={PPE_NAV} />;
}
export function PpeCustomFieldsPage() { return <ModulePage title="Field kustom" description="Field tambahan untuk data APD. Konfigurasi dikelola di modul admin." back="/ppe" nav={PPE_NAV} />; }
export function PpeFlowsPage() { return <ModulePage title="Otomasi APD" description="Alur otomasi APD. Konfigurasi alur dikelola di modul admin." back="/ppe" nav={PPE_NAV} />; }
export function PpeInspectionsPage() { return <ModulePage title="Inspeksi APD" description="Inspeksi pra-pakai dan tahunan APD." back="/ppe" nav={PPE_NAV} />; }
export function PpeIssuePage() { return <ModulePage title="Penerbitan APD" description="Buku besar penerbitan, pengembalian, dan penggantian APD." back="/ppe" nav={PPE_NAV} />; }
export function PpeManagePage() { return <ModulePage title="Administrasi APD" description="Pengelolaan modul APD tersedia di halaman admin Nathara HSE." back="/ppe" nav={PPE_NAV} />; }
export function PpeTypesPage() { return <ModulePage title="Jenis APD" description="Jenis-jenis APD yang dipakai saat pendataan." back="/ppe" nav={PPE_NAV} />; }
export function PpeTypeDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Jenis APD" description={`Detail jenis APD ${str(params.id)}.`} back="/ppe/types" nav={PPE_NAV} />;
}
export function PpeTypeNewPage() { return <NewRedirect to="/ppe/types" />; }
