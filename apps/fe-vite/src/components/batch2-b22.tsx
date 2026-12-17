/**
 * B2-2 — 32 halaman code-based: incidents (7) + corrective-actions (10) +
 * hazard-assessments (15) (SA-HSE-0012 §6/§7.2). SA-HSE-0011 §6: URL identik,
 * UI/UX mengikuti source Next lama (judulEnglish dari `en.json`, struktur card,
 * class name, sub-nav) — HANYA pengambilan data yang berubah RSC → fetch
 * same-origin `/v1/*`. NOL next/*, NOL "use client", NOL secret di bundle.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { apiFetch } from "../lib/api";
import { listEntity, type EntityPage } from "../lib/data";
import { DetailExport, ListExport } from "./batch2-b26";
import {
  INCIDENT_SEVERITIES,
  INCIDENT_TYPES,
  IncidentFormModal,
  emptyIncidentForm,
  formatIncidentDateTime,
  incidentFormBody,
  incidentFormIssue,
  incidentReporterLabel,
  type IncidentFormValues,
} from "./incident-form";
import { SignaturePad } from "./signature-pad";
import { HseCreateModal } from "./hse-create-modal";
import { HseSubNavTabs as SubNav } from "./hse-module-tabs";
import { ButtonGroup, DataTable, DetailField, EmptyState, FilterBar, Notice as SharedNotice, PageHeader, Pagination as SharedPagination, StatusBadge as SharedStatusBadge, fieldLabelId, statusLabelId } from "./ui/shared";

type Row = Record<string, unknown>;
type RosterRow = {
  id: string;
  name: string;
  signedAt: string | null;
  image: string | null;
  requestedAt: string | null;
  expiresAt: string | null;
  active: boolean;
  remoteAvailable: boolean;
};
type Roster = {
  rows: RosterRow[];
  total: number;
  crewTotal: number;
  signed: number;
  revision: number;
  locked: boolean;
  frozen: boolean;
  page: number;
  perPage: number;
};

const EMPTY = "—";

function str(value: unknown, fallback = EMPTY): string {
  if (value === null || value === undefined || value === "") return fallback;
  return String(value);
}

function titleOf(row: Row): string {
  return str(row.title ?? row.name ?? row.reference ?? row.jobScope ?? row.id, EMPTY);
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

function useSignatures(id: string) {
  const [roster, setRoster] = useState<Roster | null>(null);
  const [nonce, setNonce] = useState(0);
  const reload = useCallback(() => setNonce((n) => n + 1), []);
  useEffect(() => {
    let active = true;
    void apiFetch<Roster>(`/hazard-assessments/${id}/signatures`).then(({ data }) => {
      if (active) setRoster(data);
    });
    return () => {
      active = false;
    };
  }, [id, nonce]);
  return { roster, reload };
}

async function mutate(
  entity: string,
  id: string | null,
  body: Record<string, unknown>,
  method: "POST" | "PATCH" = "PATCH",
) {
  return apiFetch<{
    data: Row;
    error?: {
      code?: string;
      message?: string;
      details?: {
        allowed?: string[];
        reason?: string;
        crewTotal?: number;
        signed?: number;
        fields?: string[];
        current?: string;
      };
    };
  }>(id ? `/${entity}/${id}` : `/${entity}`, {
    method,
    body: JSON.stringify(body),
  });
}

/** Query-string state identik dengan halaman lama (server-driven filters). */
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

function StatusBadge({ value, children }: { value: unknown; children?: ReactNode }) {
  if (!value && !children) return null;
  return <SharedStatusBadge value={value}>{children}</SharedStatusBadge>;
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

function RecordTable({ rows, basePath, dateKey }: { rows: Row[]; basePath: string; dateKey: string }) {
  if (rows.length === 0) return <EmptyState>Tidak ada data.</EmptyState>;
  return (
    <DataTable
      columns={[
        { key: "reference", label: "Referensi" },
        { key: "title", label: "Judul" },
        { key: "status", label: "Status" },
        { key: "date", label: dateKey === "occurredAt" ? "Terjadi" : "Dibuat" },
      ]}
    >
      {rows.map((row) => (
        <tr key={str(row.id, String(Math.random()))}>
          <td>
            <Link to={`${basePath}/${str(row.id)}` as never} className="text-teal-700 underline dark:text-teal-300">
              {str(row.reference ?? row.id)}
            </Link>
          </td>
          <td>{titleOf(row)}</td>
          <td><StatusBadge value={row.status ?? row.reviewStatus} /></td>
          <td className="muted">{str(row[dateKey] ?? row.createdAt)}</td>
        </tr>
      ))}
    </DataTable>
  );
}

function Field({ label, value }: { label: string; value: unknown }) {
  return <DetailField label={label} value={value} />;
}

function Notice({ children }: { children: ReactNode }) {
  return <SharedNotice>{children}</SharedNotice>;
}

/* ------------------------------- list page -------------------------------- */
type ListSpec = {
  title: string;
  description?: string;
  entity: string;
  basePath: string;
  statuses: readonly string[];
  dateKey: string;
  nav: { label: string; href: string }[];
  createLabel?: string;
  createFields?: { name: string; label: string; required?: boolean; type?: string }[];
  // SA-HSE-0027 P1-ADM-1: insiden memakai form shared yang sama dengan
  // /workspace (field wajib lengkap); entity lain tetap HseCreateModal lama.
  createKind?: "incident";
};

function DomainListPage({ spec }: { spec: ListSpec }) {
  const query = listQuery();
  const { rows, total, loading, reload } = useList(spec.entity, query);
  // Modal create lokal: URL tidak berubah (tetap /incidents dll).
  const [createOpen, setCreateOpen] = useState(false);
  const createTriggerRef = useRef<HTMLButtonElement>(null);
  const formInitial = (): Record<string, string> =>
    spec.createKind === "incident" ? { ...emptyIncidentForm() } : {};
  const [form, setForm] = useState<Record<string, string>>(formInitial);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  // SA-HSE-0026 §6 (D3 bentuk A): prefill CAPA dari insiden via ?incident_id=.
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const [hidden, setHidden] = useState<Record<string, string>>({});
  const [prefillHandled, setPrefillHandled] = useState(false);
  useEffect(() => {
    const incidentId =
      spec.entity === "corrective-actions" && typeof search.incident_id === "string"
        ? search.incident_id
        : undefined;
    if (!incidentId || prefillHandled) return;
    setPrefillHandled(true);
    void apiFetch<{ data: Row }>(`/incidents/${incidentId}`).then(({ data }) => {
      const incident = data?.data;
      if (!incident?.id) return; // 404/soft-deleted: diam, tanpa crash
      setForm({
        title: [incident.reference, incident.title]
          .filter((v): v is string => typeof v === "string" && v !== "")
          .join(" · "),
        description: typeof incident.rootCause === "string" ? incident.rootCause : "",
      });
      setHidden({ source: "incident", sourceEntityType: "incident", sourceEntityId: String(incident.id) });
      setCreateOpen(true);
    });
  }, [spec.entity, search.incident_id, prefillHandled]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    let body: Record<string, unknown> = { ...hidden };
    if (spec.createKind === "incident") {
      // Validasi + body SAMA dengan /workspace; `reference` tidak dikirim
      // FE — server yang menghasilkan (P1-ADM-1).
      const issue = incidentFormIssue(form as IncidentFormValues);
      if (issue) {
        setSaving(false);
        setMessage(issue);
        return;
      }
      body = { ...body, ...incidentFormBody(form as IncidentFormValues) };
    } else {
      for (const field of spec.createFields ?? []) {
        const value = form[field.name]?.trim();
        if (value) body[field.name] = field.type === "date" ? value : value;
      }
    }
    const result = await mutate(spec.entity, null, body, "POST");
    setSaving(false);
    if (!result.ok) {
      setMessage("Gagal menyimpan. Periksa isian dan coba lagi.");
      return;
    }
    const newId = result.data?.data?.id;
    setForm(formInitial());
    if (hidden.sourceEntityId && newId) {
      window.location.assign(`${spec.basePath}/${String(newId)}`);
      return;
    }
    setHidden({});
    setMessage("Tersimpan.");
    setCreateOpen(false);
    reload();
  }

  return (
    <div className="space-y-5">
      <PageHead
        title={spec.title}
        description={spec.description}
        actions={
          <button
            ref={createTriggerRef}
            type="button"
            className="btn"
            onClick={() => {
              setForm(formInitial());
              setCreateOpen(true);
            }}
          >
            {spec.createLabel ?? "Baru"}
          </button>
        }
      />
      <SubNav items={spec.nav} />
      <ListExport basePath={spec.basePath} />
      {createOpen && (spec.createKind === "incident" ? (
        <IncidentFormModal
          open
          title={`${spec.createLabel ?? "Baru"} · ${spec.title}`}
          values={form as IncidentFormValues}
          onChange={(name, value) => setForm((prev) => ({ ...prev, [name]: value }))}
          onSubmit={submit}
          onClose={() => {
            setCreateOpen(false);
            setHidden({});
            setForm(formInitial());
          }}
          saving={saving}
          message={message}
          submitLabel="Simpan"
          submittingLabel="Menyimpan…"
          triggerRef={createTriggerRef}
        />
      ) : (
        <HseCreateModal
          title={`${spec.createLabel ?? "Baru"} · ${spec.title}`}
          fields={spec.createFields ?? [{ name: "title", label: "Judul", required: true }]}
          values={form}
          onChange={(name, value) => setForm((prev) => ({ ...prev, [name]: value }))}
          onSubmit={submit}
          onClose={() => {
            setCreateOpen(false);
            setHidden({});
          }}
          saving={saving}
          message={message}
        />
      ))}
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
          <FilterChips basePath={spec.basePath} options={spec.statuses} active={query.status} />
        </FilterBar>
        {loading ? <Notice>Memuat…</Notice> : <RecordTable rows={rows} basePath={spec.basePath} dateKey={spec.dateKey} />}
        <Pagination basePath={spec.basePath} page={query.page} total={total} />
      </section>
    </div>
  );
}

/* ------------------------------ detail page ------------------------------- */
type WorkflowAction = { to: string; label: string; confirm?: string; notePrompt?: string; noteField?: string };

function DomainDetailPage({
  entity,
  basePath,
  title,
  fields,
  workflow,
  externalReloadNonce,
  extraActions,
  formatValue,
  extraSections,
}: {
  entity: string;
  basePath: string;
  title: string;
  fields: string[];
  workflow?: {
    field: string;
    statuses?: readonly string[];
    actions?: Record<string, readonly WorkflowAction[]>;
  };
  externalReloadNonce?: number;
  extraActions?: (row: Row) => ReactNode;
  // Display-only: lookup/query tetap memakai `row[field]` asli.
  formatValue?: (field: string, value: unknown, row: Row) => unknown;
  extraSections?: (row: Row) => ReactNode;
}) {
  const params = useParams({ strict: false }) as { id?: string };
  const id = params.id ?? "";
  const { row, loading, reload } = useDetail(entity, id);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  // SA-HSE-0025: muat ulang detail setelah aksi tanda tangan di panel roster.
  useEffect(() => {
    if (externalReloadNonce) reload();
  }, [externalReloadNonce, reload]);

  async function transition(status: string, note?: string, noteField?: string) {
    setBusy(true);
    setMessage("");
    const result = await mutate(entity, id, {
      [workflow?.field ?? "status"]: status,
      ...(note !== undefined && note.trim() !== ""
        ? { [noteField ?? "reviewNote"]: note }
        : {}),
    });
    setBusy(false);
    if (result.ok) {
      setMessage(`Status → ${statusLabelId(status)}`);
      reload();
      return;
    }
    // SA-HSE-0024/0025: tampilkan pesan server (mis. 409 invalid_transition /
    // signatures_incomplete) beserta details bila server mengirimkannya.
    const serverError = result.data?.error;
    const allowed = serverError?.details?.allowed;
    const details = serverError?.details;
    const extra = details?.reason
      ? typeof details.crewTotal === "number"
        ? ` (reason: ${details.reason}, signed ${details.signed ?? "?"}/${details.crewTotal})`
        : ` (reason: ${details.reason})`
      : details?.fields && details.fields.length > 0
        ? ` (${details.fields.join(", ")})`
        : details?.current
          ? ` (sekarang: ${details.current})`
          : "";
    setMessage(
      serverError?.message
        ? `${serverError.message}${allowed && allowed.length > 0 ? ` (allowed: ${allowed.join(", ")})` : ""}${extra}`
        : "Gagal mengubah status.",
    );
  }

  return (
    <div className="space-y-5">
      <PageHead
        title={row ? titleOf(row) : title}
        actions={
          <>
            {row ? extraActions?.(row) : null}
            <Link to={basePath as never} className="btn">Kembali</Link>
          </>
        }
      />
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
          {extraSections?.(row)}
          {workflow && (
            <section className="card space-y-3">
              <h2 className="text-lg font-semibold">Alur kerja · {statusLabelId(row[workflow.field])}</h2>
              <ButtonGroup>
                {workflow.actions ? (
                  (workflow.actions[String(row[workflow.field] ?? "")] ?? []).map((action) => (
                    <button
                      key={action.to}
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => {
                        if (action.confirm && !window.confirm(action.confirm)) return;
                        if (action.notePrompt) {
                          const note = window.prompt(action.notePrompt);
                          if (note === null) return;
                          void transition(action.to, note, action.noteField);
                          return;
                        }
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
      <section className="card">
        <p>{description}</p>
      </section>
    </div>
  );
}

/* --------------------------- report pages --------------------------------- */
type ReportSpec = { title: string; basePath: string; entity: string; groupBy: string; nav: { label: string; href: string }[] };

function DomainReportPage({ spec }: { spec: ReportSpec }) {
  const { rows, loading } = useList(spec.entity);
  const groups = new Map<string, number>();
  for (const row of rows) {
    const key = str(row[spec.groupBy], "Tidak diketahui");
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  return (
    <div className="space-y-5">
      <PageHead title={spec.title} actions={<Link to={spec.basePath as never} className="btn">Kembali</Link>} />
      <SubNav items={spec.nav} />
      <ListExport basePath={spec.basePath} />
      <section className="card">
        {loading ? <Notice>Memuat…</Notice> : groups.size === 0 ? <Notice>Tidak ada data.</Notice> : (
          <DataTable columns={[{ key: "groupBy", label: fieldLabelId(spec.groupBy) }, { key: "count", label: "Jumlah" }]}>
            {[...groups.entries()].map(([key, count]) => (
              <tr key={key}><td>{key}</td><td>{count}</td></tr>
            ))}
          </DataTable>
        )}
      </section>
    </div>
  );
}

/* ----------------------------- signature pages ---------------------------- */
type PickerOption = { value: string; label: string; hint?: string };

/**
 * SA-HSE-0025 Step 2 — panel tanda tangan HIRA:
 * tambah roster (A) → mulai tanda tangan / freeze (B) → tanda tangan per
 * baris (C). Tombol hanya tampil sesuai status (`frozen`/`locked`/signed);
 * pesan error server (409 dsb) selalu ditampilkan.
 */
function SignatureRosterPage({ id, onChanged }: { id: string; onChanged?: () => void }) {
  const { roster, reload } = useSignatures(id);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<PickerOption[]>([]);
  const [externalName, setExternalName] = useState("");
  const [signingRow, setSigningRow] = useState<RosterRow | null>(null);
  const [signError, setSignError] = useState<string | null>(null);
  const [signingSaving, setSigningSaving] = useState(false);

  const frozen = Boolean(roster?.frozen);
  const locked = Boolean(roster?.locked);
  const canAdd = Boolean(roster) && !frozen && !locked;
  const canStart = canAdd && (roster?.crewTotal ?? 0) > 0;

  function clearMessages() {
    setNotice("");
    setError("");
  }

  async function searchPeople() {
    clearMessages();
    const result = await apiFetch<{ options: PickerOption[]; hasMore: boolean }>(
      `/picker-options?lookup=people&query=${encodeURIComponent(query.trim())}`,
    );
    if (!result.ok) {
      setError("Gagal mencari penandatangan.");
      return;
    }
    setOptions(result.data?.options ?? []);
  }

  async function addCrew(body: Record<string, unknown>, successText: string) {
    setBusy(true);
    clearMessages();
    const result = await apiFetch<{ error?: { message?: string } }>(
      `/hazard-assessments/${id}/signatures`,
      { method: "POST", body: JSON.stringify(body) },
    );
    setBusy(false);
    if (!result.ok) {
      setError(result.data?.error?.message ?? "Gagal menambah penandatangan.");
      return;
    }
    setNotice(successText);
    setOptions([]);
    reload();
  }

  function addExternal() {
    const name = externalName.trim();
    if (!name) return;
    setExternalName("");
    void addCrew({ externalNames: [name] }, "Penandatangan tamu ditambahkan.");
  }

  async function startSigning() {
    if (
      !window.confirm(
        "Mulai pengumpulan tanda tangan? Roster tidak bisa diubah setelah ini; perubahan isi akan membuat revisi baru.",
      )
    ) {
      return;
    }
    setBusy(true);
    clearMessages();
    const result = await apiFetch<{ error?: { message?: string } }>(
      `/hazard-assessments/${id}/signing/start`,
      { method: "POST", body: JSON.stringify({}) },
    );
    setBusy(false);
    if (!result.ok) {
      setError(result.data?.error?.message ?? "Gagal memulai pengumpulan tanda tangan.");
      return;
    }
    setNotice("Pengumpulan tanda tangan dimulai.");
    reload();
    onChanged?.();
  }

  async function saveSignature(ink: string) {
    if (!signingRow || !roster) return;
    setSigningSaving(true);
    setSignError(null);
    const result = await apiFetch<{ error?: { message?: string } }>(
      `/hazard-assessments/${id}/signatures/${signingRow.id}/sign`,
      {
        method: "POST",
        body: JSON.stringify({ revision: roster.revision, ink, reviewed: true }),
      },
    );
    setSigningSaving(false);
    if (!result.ok) {
      setSignError(result.data?.error?.message ?? "Gagal menyimpan tanda tangan.");
      return;
    }
    setSigningRow(null);
    setNotice("Tanda tangan tersimpan.");
    reload();
    onChanged?.();
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHead title="Tanda tangan regu" actions={<Link to={`/hazard-assessments/${id}` as never} className="btn">Kembali ke penilaian</Link>} />
      <section className="card space-y-3">
        <p className="muted">
          Revisi {roster ? roster.revision : EMPTY} · {roster ? `${roster.signed}/${roster.crewTotal} ditandatangani` : EMPTY}
          {frozen && <StatusBadge value="Frozen">Dibekukan</StatusBadge>}
          {locked && <StatusBadge value="Locked">Terkunci</StatusBadge>}
        </p>
        {notice && <Notice>{notice}</Notice>}
        {error && (
          <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-300">
            {error}
          </p>
        )}
        {!roster ? <Notice>Memuat…</Notice> : roster.rows.length === 0 ? <Notice>Tidak ada data.</Notice> : (
          <ul className="divide-y">
            {roster.rows.map((row) => (
              <li key={row.id} className="flex items-center gap-3 py-2">
                <span className="font-medium">{row.name}</span>
                <StatusBadge value={row.signedAt ? "Signed" : row.requestedAt ? "Requested" : "Pending"}>
                  {row.signedAt ? "Ditandatangani" : row.requestedAt ? "Diminta" : "Menunggu"}
                </StatusBadge>
                {row.active ? null : <span className="muted">Nonaktif</span>}
                {frozen && !row.signedAt && row.active && !locked && (
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => {
                      setSignError(null);
                      setSigningRow(row);
                    }}
                  >
                    Tanda tangan
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {canAdd && (
          <div className="space-y-2 border-t pt-3">
            <h3 className="font-semibold">Tambah penandatangan</h3>
            <FilterBar>
              <input
                type="search"
                className="flex-1 rounded-md border px-3 py-2"
                placeholder="Cari nama pekerja…"
                aria-label="Cari nama pekerja"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void searchPeople();
                }}
              />
              <button type="button" className="btn" disabled={busy || !query.trim()} onClick={() => void searchPeople()}>
                Cari
              </button>
            </FilterBar>
            {options.length > 0 && (
              <ul className="divide-y">
                {options.map((option) => (
                  <li key={option.value} className="flex items-center justify-between gap-3 py-2">
                    <span>
                      {option.label}
                      {option.hint ? <span className="muted"> · {option.hint}</span> : null}
                    </span>
                    <button
                      type="button"
                      className="btn"
                      disabled={busy}
                      onClick={() => void addCrew({ personIds: [option.value] }, "Penandatangan ditambahkan.")}
                    >
                      Tambah
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <FilterBar>
              <input
                type="text"
                className="flex-1 rounded-md border px-3 py-2"
                placeholder="Nama tamu (eksternal)"
                aria-label="Nama tamu"
                value={externalName}
                onChange={(event) => setExternalName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") addExternal();
                }}
              />
              <button type="button" className="btn" disabled={busy || !externalName.trim()} onClick={addExternal}>
                Tambah tamu
              </button>
            </FilterBar>
          </div>
        )}
        {canStart && (
          <div className="border-t pt-3">
            <button type="button" className="btn" disabled={busy} onClick={() => void startSigning()}>
              Mulai tanda tangan
            </button>
          </div>
        )}
      </section>
      {signingRow && roster && (
        <SignaturePad
          title={`Tanda tangan — ${signingRow.name}`}
          saving={signingSaving}
          error={signError}
          onCancel={() => setSigningRow(null)}
          onSave={(ink) => void saveSignature(ink)}
        />
      )}
    </div>
  );
}

function OwnSignaturePage() {
  const params = useParams({ strict: false }) as { signatureId?: string };
  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <h1 className="text-2xl font-semibold">Tinjau dan tanda tangan</h1>
      <section className="card">
        <p className="muted">Permintaan tanda tangan {str(params.signatureId)}</p>
        <p>Tanda tangan dikelola melalui tautan undangan yang dikirim supervisor. Permintaan lain mengarah ke halaman ini.</p>
      </section>
    </div>
  );
}

function SignedVersionPage() {
  const params = useParams({ strict: false }) as { id?: string; revision?: string };
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <Link to={`/hazard-assessments/${str(params.id)}` as never} className="text-sm text-teal-700 underline dark:text-teal-300">
        Back to assessment
      </Link>
      <h1 className="text-xl font-semibold">Versi tanda tangan {str(params.revision)}</h1>
      <section className="card">
        <p className="muted">Salinan baca-saja dari isi yang ditinjau untuk versi tanda tangan ini. Isi penilaian saat ini tidak berubah.</p>
      </section>
    </div>
  );
}

/* ================================ INCIDENTS =============================== */
const INCIDENT_NAV = [
  { label: "Insiden", href: "/incidents" },
  { label: "Klasifikasi", href: "/incidents/classifications" },
  { label: "Jenis cedera", href: "/incidents/injury-types" },
  { label: "Jam", href: "/incidents/hours" },
  { label: "Alur", href: "/incidents/flows" },
  { label: "Kelola", href: "/incidents/manage" },
];
const INCIDENT_STATUSES = ["all", "reported", "under_investigation", "pending_review", "closed", "reopened"] as const;

export function IncidentsPage() {
  return <DomainListPage spec={{
    title: "Insiden",
    entity: "incidents",
    basePath: "/incidents",
    statuses: INCIDENT_STATUSES,
    dateKey: "occurredAt",
    nav: INCIDENT_NAV,
    createLabel: "Mulai insiden",
    createKind: "incident",
  }} />;
}

/** SA-HSE-0024 Step 1 — tombol workflow insiden per status (hanya edge sah). */
const INCIDENT_ACTIONS: Record<string, readonly WorkflowAction[]> = {
  reported: [{ to: "under_investigation", label: "Mulai investigasi" }],
  under_investigation: [{ to: "pending_review", label: "Kirim review" }],
  pending_review: [
    {
      to: "closed",
      label: "Tutup",
      confirm: "Tutup insiden ini? Gunakan Buka lagi bila perlu dibuka lagi.",
    },
  ],
  closed: [{ to: "reopened", label: "Buka lagi", confirm: "Buka lagi insiden ini?" }],
  reopened: [{ to: "under_investigation", label: "Mulai investigasi lagi" }],
};

/**
 * Hanya tampilan: enum/ISO mentah → label Indonesia. Kunci lookup tetap nilai
 * asli DB (type/severity/status/occurredAt tidak diubah di query maupun body).
 */
const INCIDENT_DETAIL_LABELS: Record<string, (value: unknown) => unknown> = {
  type: (value) => INCIDENT_TYPES[String(value)] ?? str(value),
  severity: (value) => INCIDENT_SEVERITIES[String(value)] ?? str(value),
  status: (value) => statusLabelId(value),
  occurredAt: (value) => formatIncidentDateTime(value),
};

export function IncidentDetailPage() {
  return <DomainDetailPage
    entity="incidents" basePath="/incidents" title="Insiden"
    fields={["reference", "type", "severity", "status", "title", "description", "occurredAt", "location", "rootCause", "locked"]}
    workflow={{ field: "status", actions: INCIDENT_ACTIONS }}
    formatValue={(field, value) => INCIDENT_DETAIL_LABELS[field]?.(value) ?? value}
    extraSections={(row) => (
      <section className="card space-y-1">
        <h2 className="text-lg font-semibold">Dilaporkan oleh</h2>
        <p className="text-sm">{incidentReporterLabel(row)}</p>
      </section>
    )}
    extraActions={(row) => (
      <Link
        to="/corrective-actions" search={{ incident_id: String(row.id) } as never}
        className="btn"
      >Buat CAPA</Link>
    )}
  />;
}

export function IncidentClassificationsPage() {
  return <ModulePage title="Klasifikasi insiden" description="Daftar klasifikasi insiden yang dipakai saat pelaporan." back="/incidents" nav={INCIDENT_NAV} />;
}
export function IncidentInjuryTypesPage() {
  return <ModulePage title="Jenis cedera" description="Daftar jenis cedera untuk pelaporan insiden." back="/incidents" nav={INCIDENT_NAV} />;
}
export function IncidentHoursPage() {
  return <ModulePage title="Jam insiden" description="Rekap jam insiden menurut shift dan periode." back="/incidents" nav={INCIDENT_NAV} />;
}
export function IncidentFlowsPage() {
  return <ModulePage title="Otomasi insiden" description="Alur otomasi insiden. Konfigurasi alur dikelola di modul admin." back="/incidents" nav={INCIDENT_NAV} />;
}
export function IncidentManagePage() {
  return <ModulePage title="Administrasi insiden" description="Pengelolaan modul insiden tersedia di halaman admin Nathara HSE." back="/incidents" nav={INCIDENT_NAV} />;
}

/* ============================ CORRECTIVE ACTIONS ========================== */
const CA_NAV = [
  { label: "Tindakan korektif", href: "/corrective-actions" },
  { label: "Laporan", href: "/corrective-actions/reports/aging" },
  { label: "Alur", href: "/corrective-actions/flows" },
  { label: "Kelola", href: "/corrective-actions/manage" },
];
const CA_STATUSES = ["all", "open", "in_progress", "pending_verification", "closed", "cancelled"] as const;

export function CorrectiveActionsPage() {
  return <DomainListPage spec={{
    title: "Tindakan korektif",
    entity: "corrective-actions",
    basePath: "/corrective-actions",
    statuses: CA_STATUSES,
    dateKey: "createdAt",
    nav: CA_NAV,
    createLabel: "Tindakan korektif baru",
    createFields: [
      { name: "title", label: "Judul", required: true },
      { name: "description", label: "Deskripsi" },
      { name: "dueOn", label: "Jatuh tempo", type: "date" },
    ],
  }} />;
}

/** SA-HSE-0026 Step 3 — tombol workflow CAPA per status (matrix 8 edge incl. D1). */
const CAPA_ACTIONS: Record<string, readonly WorkflowAction[]> = {
  open: [
    { to: "in_progress", label: "Mulai" },
    { to: "cancelled", label: "Batalkan", confirm: "Batalkan CAPA ini?" },
  ],
  in_progress: [
    { to: "pending_verification", label: "Kirim verifikasi", confirm: "Kirim CAPA ini untuk pemeriksaan?" },
    { to: "cancelled", label: "Batalkan", confirm: "Batalkan CAPA ini?" },
  ],
  pending_verification: [
    {
      to: "closed", label: "Verifikasi & tutup", confirm: "Tutup CAPA ini setelah pemeriksaan?",
      notePrompt: "Catatan pemeriksaan (opsional):", noteField: "verificationNotes",
    },
    {
      to: "in_progress", label: "Kembalikan",
      notePrompt: "Catatan perbaikan yang diperlukan:", noteField: "verificationNotes",
    },
    { to: "cancelled", label: "Batalkan", confirm: "Batalkan CAPA ini?" },
  ],
  closed: [
    { to: "open", label: "Buka lagi", confirm: "Buka lagi CAPA ini? Data verifikasi akan direset." },
  ],
  cancelled: [],
};

export function CorrectiveActionDetailPage() {
  return <DomainDetailPage
    entity="corrective-actions" basePath="/corrective-actions" title="Tindakan korektif"
    fields={["reference", "title", "description", "severity", "status", "source", "assignedOn", "dueOn", "rootCause", "actionTaken", "verificationRequired", "verifiedAt", "verificationNotes", "closedAt", "locked"]}
    workflow={{ field: "status", actions: CAPA_ACTIONS }}
  />;
}

export function CorrectiveActionPrintPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHead title="Tindakan korektif" actions={<Link to={`/corrective-actions/${str(params.id)}` as never} className="btn">Kembali</Link>} />
      <section className="card"><p className="muted">Tampilan cetak · {str(params.id)}</p></section>
    </div>
  );
}

export function CorrectiveActionNewPage() {
  return <NewRedirect to="/corrective-actions" />;
}
export function CorrectiveActionFlowsPage() {
  return <ModulePage title="Otomasi tindakan korektif" description="Alur otomasi tindakan korektif. Konfigurasi alur dikelola di modul admin." back="/corrective-actions" nav={CA_NAV} />;
}
export function CorrectiveActionManagePage() {
  return <ModulePage title="Administrasi tindakan korektif" description="Pengelolaan modul tindakan korektif tersedia di halaman admin Nathara HSE." back="/corrective-actions" nav={CA_NAV} />;
}
export function CorrectiveAgingReportPage() {
  return <DomainReportPage spec={{ title: "Laporan umur", basePath: "/corrective-actions", entity: "corrective-actions", groupBy: "status", nav: CA_NAV }} />;
}
export function CorrectiveByAssigneeReportPage() {
  return <DomainReportPage spec={{ title: "Per penanggung jawab", basePath: "/corrective-actions", entity: "corrective-actions", groupBy: "ownerTenantUserId", nav: CA_NAV }} />;
}
export function CorrectiveBySourceReportPage() {
  return <DomainReportPage spec={{ title: "Per sumber", basePath: "/corrective-actions", entity: "corrective-actions", groupBy: "source", nav: CA_NAV }} />;
}
export function CorrectiveOverdueReportPage() {
  return <DomainReportPage spec={{ title: "Terlambat", basePath: "/corrective-actions", entity: "corrective-actions", groupBy: "dueOn", nav: CA_NAV }} />;
}

/* ============================ HAZARD ASSESSMENTS ========================== */
const HAZID_NAV = [
  { label: "Penilaian bahaya", href: "/hazard-assessments" },
  { label: "Tugas", href: "/hazard-assessments/tasks" },
  { label: "Bahaya", href: "/hazard-assessments/hazards" },
  { label: "Jenis", href: "/hazard-assessments/types" },
  { label: "Matriks risiko", href: "/hazard-assessments/risk-matrix" },
  { label: "Alur", href: "/hazard-assessments/flows" },
  { label: "Kelola", href: "/hazard-assessments/manage" },
];
const HAZID_STATUSES = ["all", "pending", "approved", "rejected"] as const;

export function HazardAssessmentsPage() {
  return <DomainListPage spec={{
    title: "Penilaian bahaya",
    entity: "hazard-assessments",
    basePath: "/hazard-assessments",
    statuses: HAZID_STATUSES,
    dateKey: "occurredAt",
    nav: HAZID_NAV,
    createLabel: "Penilaian baru",
    createFields: [
      { name: "reference", label: "Referensi", required: true },
      { name: "jobScope", label: "Ruang lingkup pekerjaan" },
      { name: "occurredAt", label: "Waktu kejadian", type: "datetime-local" },
    ],
  }} />;
}

/** SA-HSE-0025 Step 2 — aksi review HIRA per status (matrix §2). */
const HAZID_REVIEW_ACTIONS: Record<string, readonly WorkflowAction[]> = {
  pending: [
    { to: "approved", label: "Setujui", confirm: "Setujui penilaian ini? Semua penandatangan harus sudah tanda tangan." },
    { to: "rejected", label: "Tolak", notePrompt: "Alasan penolakan (opsional):" },
  ],
  approved: [
    { to: "pending", label: "Tarik persetujuan", confirm: "Tarik persetujuan dan kembalikan ke menunggu?" },
    { to: "rejected", label: "Tolak", notePrompt: "Alasan penolakan (opsional):" },
  ],
  rejected: [
    { to: "pending", label: "Buka lagi tinjauan" },
    { to: "approved", label: "Setujui", confirm: "Setujui penilaian ini? Semua penandatangan harus sudah tanda tangan." },
  ],
};

export function HazardAssessmentDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  const [detailNonce, setDetailNonce] = useState(0);
  return (
    <div className="space-y-5">
      <DomainDetailPage
        entity="hazard-assessments" basePath="/hazard-assessments" title="Penilaian bahaya"
        fields={["reference", "jobScope", "occurredAt", "locationOnSite", "reviewStatus", "signingRevision", "locked"]}
        workflow={{ field: "reviewStatus", actions: HAZID_REVIEW_ACTIONS }}
        externalReloadNonce={detailNonce}
      />
      <section className="card space-y-3">
        <h2 className="text-lg font-semibold">Tanda tangan</h2>
        <SignatureRosterPage
          id={str(params.id)}
          onChanged={() => setDetailNonce((n) => n + 1)}
        />
      </section>
    </div>
  );
}

export function HazardOwnSignaturePage() { return <OwnSignaturePage />; }
export function HazardSignedVersionPage() { return <SignedVersionPage />; }
export function HazardAssessmentNewPage() { return <NewRedirect to="/hazard-assessments" />; }
export function HazardAssessmentFlowsPage() {
  return <ModulePage title="Otomasi bahaya" description="Alur otomasi penilaian bahaya. Konfigurasi alur dikelola di modul admin." back="/hazard-assessments" nav={HAZID_NAV} />;
}
export function HazardAssessmentManagePage() {
  return <ModulePage title="Administrasi bahaya" description="Pengelolaan modul penilaian bahaya tersedia di halaman admin Nathara HSE." back="/hazard-assessments" nav={HAZID_NAV} />;
}
export function HazardAssessmentHazardsPage() {
  return <ModulePage title="Bahaya" description="Pustaka bahaya yang dipakai saat menyusun penilaian." back="/hazard-assessments" nav={HAZID_NAV} />;
}
export function HazardAssessmentHazardSetsPage() {
  return <ModulePage title="Kumpulan bahaya" description="Kumpulan bahaya yang dikelola per jenis pekerjaan." back="/hazard-assessments" nav={HAZID_NAV} />;
}
export function HazardAssessmentHazardTypesPage() {
  return <ModulePage title="Jenis bahaya" description="Klasifikasi bahaya pada pustaka bahaya." back="/hazard-assessments" nav={HAZID_NAV} />;
}
export function HazardAssessmentTasksPage() {
  return <ModulePage title="Tugas" description="Daftar tugas pekerjaan dalam penilaian." back="/hazard-assessments" nav={HAZID_NAV} />;
}
export function HazardAssessmentTypesPage() {
  return <ModulePage title="Jenis penilaian" description="Jenis-jenis penilaian yang tersedia." back="/hazard-assessments" nav={HAZID_NAV} />;
}
export function HazardAssessmentTypeDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Jenis penilaian" description={`Detail jenis penilaian ${str(params.id)}.`} back="/hazard-assessments/types" nav={HAZID_NAV} />;
}
export function HazardAssessmentTypeNewPage() {
  return <ModulePage title="Jenis penilaian baru" description="Buat jenis penilaian baru dari halaman Kelola." back="/hazard-assessments/types" nav={HAZID_NAV} />;
}
export function HazardRiskMatrixPage() {
  return <ModulePage
    title="Matriks risiko"
    description="Skala keparahan × kemungkinan, pita, dan warna yang digunakan untuk menilai setiap penilaian bahaya."
    back="/hazard-assessments" nav={HAZID_NAV}
  />;
}

/* --------------------------------- exports -------------------------------- */
export type { Row as Batch2Row, EntityPage as Batch2EntityPage };
