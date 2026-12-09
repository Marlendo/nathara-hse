/**
 * B2-3 — 49 halaman code-based: inspections (10) + equipment (33) +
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

type Row = Record<string, unknown>;
const EMPTY = "—";

function str(value: unknown, fallback = EMPTY): string {
  if (value === null || value === undefined || value === "") return fallback;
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
      <PageHead title="Equipment QR label" actions={<Link to={`/equipment/${id}` as never} className="btn">Back to equipment</Link>} />
      <SpecialExport title="Cetak label QR (via BE)" items={[
        { label: "Label PDF", href: `/equipment/qr/labels/pdf${sheetQuery}` },
        { label: "Label image", href: `/equipment/qr/labels/image${sheetQuery}` },
      ]} />
      <section className="card space-y-3">
        {loading ? <Notice>Memuat…</Notice> : !row ? <Notice>Data tidak ditemukan.</Notice> : (
          <>
            <div className="grid gap-3 md:grid-cols-3">
              <Field label="assetTag" value={row.assetTag} />
              <Field label="name" value={row.name} />
              <Field label="serialNumber" value={row.serialNumber} />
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
      <PageHead title="Scan peralatan" actions={<Link to="/equipment" className="btn">Back</Link>} />
      <section className="card space-y-3">
        <p className="muted">QR token: <span className="font-mono">{str(params.qrToken)}</span></p>
        <p>Verifikasi peralatan mengikuti alur inspeksi pra-pakai. Token dipakai tautan scan yang tercetak pada label.</p>
      </section>
    </div>
  );
}

/* =============================== INSPECTIONS ============================== */
const INSPECTION_NAV = [
  { label: "Inspections", href: "/inspections" },
  { label: "Records", href: "/inspections/records" },
  { label: "Types", href: "/inspections/types" },
  { label: "Banks", href: "/inspections/banks" },
  { label: "Flows", href: "/inspections/flows" },
  { label: "Manage", href: "/inspections/manage" },
];
const INSPECTION_STATUSES = ["all", "draft", "in_progress", "submitted", "closed"] as const;
const INSPECTION_COLUMNS: Column[] = [
  { key: "reference", label: "Reference", link: true },
  { key: "title", label: "Title" },
  { key: "status", label: "Status" },
  { key: "occurredAt", label: "Occurred" },
];

export function InspectionsPage() {
  return <DomainListPage spec={{
    title: "Inspections",
    entity: "inspections",
    basePath: "/inspections",
    statuses: INSPECTION_STATUSES,
    columns: INSPECTION_COLUMNS,
    nav: INSPECTION_NAV,
    createLabel: "Start inspection",
    createFields: [
      { name: "reference", label: "Reference", required: true },
      { name: "occurredAt", label: "Occurred at", type: "datetime-local" },
      { name: "locationOnSite", label: "Location" },
    ],
  }} />;
}

export function InspectionRecordsPage() {
  return <DomainListPage spec={{
    title: "Inspection records",
    entity: "inspections",
    basePath: "/inspections/records",
    statuses: INSPECTION_STATUSES,
    columns: INSPECTION_COLUMNS,
    nav: INSPECTION_NAV,
    createLabel: "New record",
    createFields: [
      { name: "reference", label: "Reference", required: true },
      { name: "occurredAt", label: "Occurred at", type: "datetime-local" },
    ],
  }} />;
}

export function InspectionRecordNewPage() {
  return <NewRedirect to="/inspections/records?drawer=new" />;
}

export function InspectionRecordDetailPage() {
  return <DomainDetailPage
    entity="inspections" basePath="/inspections/records" title="Inspection record"
    fields={["reference", "typeId", "status", "occurredAt", "siteOrgUnitId", "locationOnSite", "inspectorTenantUserId", "supervisorTenantUserId", "notes", "submittedAt", "closedAt", "locked"]}
    workflow={{ field: "status", statuses: INSPECTION_STATUSES.filter((s) => s !== "all") }}
  />;
}

export function InspectionTypesPage() {
  return <ModulePage title="Inspection types" description="Jenis-jenis inspeksi yang dipakai sebagai templat record." back="/inspections" nav={INSPECTION_NAV} />;
}
export function InspectionTypeDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Inspection type" description={`Detail jenis inspeksi ${str(params.id)}.`} back="/inspections/types" nav={INSPECTION_NAV} />;
}
export function InspectionBanksPage() {
  return <ModulePage title="Inspection banks" description="Pustaka kriteria inspeksi yang dapat dipakai ulang." back="/inspections" nav={INSPECTION_NAV} />;
}
export function InspectionBankDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Inspection bank" description={`Detail pustaka kriteria ${str(params.id)}.`} back="/inspections/banks" nav={INSPECTION_NAV} />;
}
export function InspectionFlowsPage() {
  return <ModulePage title="Inspection automations" description="Alur otomasi inspeksi. Konfigurasi alur dikelola di modul admin." back="/inspections" nav={INSPECTION_NAV} />;
}
export function InspectionManagePage() {
  return <ModulePage title="Inspection administration" description="Pengelolaan modul inspeksi tersedia di halaman admin Nathara HSE." back="/inspections" nav={INSPECTION_NAV} />;
}

/* ================================ EQUIPMENT =============================== */
const EQUIPMENT_NAV = [
  { label: "Equipment", href: "/equipment" },
  { label: "Inspections", href: "/equipment/inspections" },
  { label: "Maintenance", href: "/equipment/maintenance" },
  { label: "Vehicle log", href: "/equipment/vehicle-log" },
  { label: "Work orders", href: "/equipment/work-orders" },
  { label: "Map", href: "/equipment/map" },
  { label: "Types", href: "/equipment/types" },
  { label: "Categories", href: "/equipment/categories" },
  { label: "Station", href: "/equipment/station" },
  { label: "Manage", href: "/equipment/manage" },
];
const EQUIPMENT_STATUSES = ["all", "in_service", "out_of_service", "in_repair", "lost", "retired"] as const;
const EQUIPMENT_COLUMNS: Column[] = [
  { key: "assetTag", label: "Asset tag", link: true },
  { key: "name", label: "Name" },
  { key: "serialNumber", label: "Serial" },
  { key: "status", label: "Status" },
];

export function EquipmentPage() {
  return <DomainListPage spec={{
    title: "Equipment",
    entity: "equipment",
    basePath: "/equipment",
    statuses: EQUIPMENT_STATUSES,
    columns: EQUIPMENT_COLUMNS,
    nav: EQUIPMENT_NAV,
    createLabel: "New equipment",
    createFields: [
      { name: "assetTag", label: "Asset tag", required: true },
      { name: "name", label: "Name", required: true },
      { name: "serialNumber", label: "Serial number" },
    ],
  }} />;
}

export function EquipmentNewPage() {
  return <NewRedirect to="/equipment?drawer=new" />;
}

export function EquipmentDetailPage() {
  return <DomainDetailPage
    entity="equipment" basePath="/equipment" title="Equipment"
    fields={["assetTag", "name", "serialNumber", "status", "typeId", "categoryId", "departmentId", "manufacturer", "model", "ownership", "currentSiteOrgUnitId", "isMissing", "notes"]}
    workflow={{ field: "status", statuses: EQUIPMENT_STATUSES.filter((s) => s !== "all") }}
    toggle={{ field: "isMissing", label: "Report missing" }}
  />;
}

export function EquipmentQrPageRoute() { return <EquipmentQrPage />; }

export function EquipmentLabelDesignPage() {
  return <ModulePage
    title="Label design"
    description="Tata letak label peralatan. Cetak QR/label tersedia pada modul ekspor (batch berikutnya)."
    back="/equipment" nav={EQUIPMENT_NAV}
  />;
}

export function EquipmentScanPageRoute() { return <EquipmentScanPage />; }

export function EquipmentTypesPage() {
  return <ModulePage title="Equipment types" description="Jenis peralatan yang dipakai saat pendataan aset." back="/equipment" nav={EQUIPMENT_NAV} />;
}
export function EquipmentCategoriesPage() {
  return <ModulePage title="Equipment categories" description="Kategori peralatan untuk pengelompokan aset." back="/equipment" nav={EQUIPMENT_NAV} />;
}
export function EquipmentCustomFieldsPage() {
  return <ModulePage title="Custom fields" description="Field tambahan untuk data peralatan. Konfigurasi dikelola di modul admin." back="/equipment" nav={EQUIPMENT_NAV} />;
}
export function EquipmentFlowsPage() {
  return <ModulePage title="Equipment automations" description="Alur otomasi peralatan. Konfigurasi alur dikelola di modul admin." back="/equipment" nav={EQUIPMENT_NAV} />;
}
export function EquipmentManagePage() {
  return <ModulePage title="Equipment administration" description="Pengelolaan modul peralatan tersedia di halaman admin Nathara HSE." back="/equipment" nav={EQUIPMENT_NAV} />;
}
export function EquipmentMapPage() {
  return <ModulePage title="Equipment map" description="Peta sebaran peralatan berdasarkan lokasi/site saat ini." back="/equipment" nav={EQUIPMENT_NAV} />;
}
export function EquipmentStationPage() {
  return <ModulePage title="Equipment station" description="Stasiun check-in/out peralatan." back="/equipment" nav={EQUIPMENT_NAV} />;
}
export function EquipmentStationSettingsPage() {
  return <ModulePage title="Station settings" description="Pengaturan mode pindai stasiun peralatan." back="/equipment/station" nav={EQUIPMENT_NAV} />;
}
export function EquipmentInspectionTypesPage() {
  return <ModulePage title="Equipment inspection types" description="Templat inspeksi pra-pakai dan berkala peralatan." back="/equipment" nav={EQUIPMENT_NAV} />;
}
export function EquipmentInspectionTypeDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Equipment inspection type" description={`Detail templat inspeksi ${str(params.id)}.`} back="/equipment/inspection-types" nav={EQUIPMENT_NAV} />;
}
export function EquipmentInspectionsPage() {
  return <DomainListPage spec={{
    title: "Equipment inspections",
    entity: "inspections",
    basePath: "/equipment/inspections",
    statuses: INSPECTION_STATUSES,
    columns: INSPECTION_COLUMNS,
    nav: EQUIPMENT_NAV,
  }} />;
}
export function EquipmentInspectionNewPage() {
  return <NewRedirect to="/equipment/inspections?drawer=new" />;
}
export function EquipmentInspectionDetailPage() {
  return <DomainDetailPage
    entity="inspections" basePath="/equipment/inspections" title="Equipment inspection"
    fields={["reference", "typeId", "status", "occurredAt", "siteOrgUnitId", "locationOnSite", "notes", "closedAt"]}
    workflow={{ field: "status", statuses: INSPECTION_STATUSES.filter((s) => s !== "all") }}
  />;
}
export function EquipmentInspectionFlowsPage() {
  return <ModulePage title="Inspection automations" description="Alur otomasi inspeksi peralatan. Konfigurasi alur dikelola di modul admin." back="/equipment/inspections" nav={EQUIPMENT_NAV} />;
}
export function EquipmentMaintenancePage() {
  return <ModulePage title="Maintenance" description="Jadwal dan catatan pemeliharaan peralatan." back="/equipment" nav={EQUIPMENT_NAV} />;
}
export function EquipmentMaintenanceInspectionStatusPage() {
  return <ModulePage title="Inspection status" description="Ringkasan status inspeksi berkala setiap peralatan." back="/equipment/maintenance" nav={EQUIPMENT_NAV} />;
}
export function EquipmentMaintenanceSettingsPage() {
  return <ModulePage title="Maintenance settings" description="Pengaturan jadwal dan pengingat pemeliharaan." back="/equipment/maintenance" nav={EQUIPMENT_NAV} />;
}
export function EquipmentAssetsFlowsPage() {
  return <ModulePage title="Asset automations" description="Alur otomasi aset. Konfigurasi alur dikelola di modul admin." back="/equipment" nav={EQUIPMENT_NAV} />;
}
export function EquipmentVehicleLogPage() {
  return <ModulePage title="Vehicle log" description="Catatan pemakaian kendaraan: km, jam, dan operator." back="/equipment" nav={EQUIPMENT_NAV} />;
}
export function EquipmentVehicleLogNewPage() {
  return <NewRedirect to="/equipment/vehicle-log" />;
}
export function EquipmentVehicleLogDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Vehicle log entry" description={`Detail catatan kendaraan ${str(params.id)}.`} back="/equipment/vehicle-log" nav={EQUIPMENT_NAV} />;
}
export function EquipmentVehicleLogFlowsPage() {
  return <ModulePage title="Vehicle log automations" description="Alur otomasi catatan kendaraan. Konfigurasi alur dikelola di modul admin." back="/equipment/vehicle-log" nav={EQUIPMENT_NAV} />;
}
export function EquipmentVehicleLogSettingsPage() {
  return <ModulePage title="Vehicle log settings" description="Pengaturan pencatatan kendaraan." back="/equipment/vehicle-log" nav={EQUIPMENT_NAV} />;
}
export function EquipmentVehicleLogSummaryPage() {
  return <ModulePage title="Vehicle log summary" description="Rekap pemakaian kendaraan per periode." back="/equipment/vehicle-log" nav={EQUIPMENT_NAV} />;
}
export function EquipmentWorkOrdersPage() {
  return <ModulePage title="Work orders" description="Perintah kerja peralatan dan status penyelesaiannya." back="/equipment" nav={EQUIPMENT_NAV} />;
}
export function EquipmentWorkOrderNewPage() {
  return <NewRedirect to="/equipment/work-orders" />;
}
export function EquipmentWorkOrderDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Work order" description={`Detail perintah kerja ${str(params.id)}.`} back="/equipment/work-orders" nav={EQUIPMENT_NAV} />;
}

/* ================================ LOCATIONS =============================== */
const LOCATION_NAV = [
  { label: "Locations", href: "/locations" },
  { label: "Units", href: "/locations/units" },
  { label: "Custom fields", href: "/locations/custom-fields" },
  { label: "Manage", href: "/locations/manage" },
];
const LOCATION_COLUMNS: Column[] = [
  { key: "name", label: "Name", link: true },
  { key: "code", label: "Code" },
  { key: "level", label: "Level" },
];

export function LocationsPage() {
  return <DomainListPage spec={{
    title: "Locations",
    entity: "locations",
    basePath: "/locations",
    columns: LOCATION_COLUMNS,
    nav: LOCATION_NAV,
    createLabel: "New location",
    createFields: [
      { name: "name", label: "Name", required: true },
      { name: "code", label: "Code" },
    ],
  }} />;
}

export function LocationDetailPage() {
  return <DomainDetailPage
    entity="locations" basePath="/locations" title="Location"
    fields={["name", "code", "level", "parentId", "lat", "lng", "geofenceMeters", "isEquipmentBase", "address"]}
    toggle={{ field: "isEquipmentBase", label: "Equipment base" }}
  />;
}

export function LocationNewPage() {
  return <NewRedirect to="/locations?drawer=new" />;
}

export function LocationUnitsPage() {
  return <DomainListPage spec={{
    title: "Organization units",
    entity: "org-units",
    basePath: "/locations/units",
    columns: LOCATION_COLUMNS,
    nav: LOCATION_NAV,
  }} />;
}

export function LocationCustomFieldsPage() {
  return <ModulePage title="Custom fields" description="Field tambahan untuk data lokasi. Konfigurasi dikelola di modul admin." back="/locations" nav={LOCATION_NAV} />;
}
export function LocationManagePage() {
  return <ModulePage title="Location administration" description="Pengelolaan modul lokasi tersedia di halaman admin Nathara HSE." back="/locations" nav={LOCATION_NAV} />;
}
