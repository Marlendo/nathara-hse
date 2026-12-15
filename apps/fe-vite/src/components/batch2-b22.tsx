/**
 * B2-2 — 32 halaman code-based: incidents (7) + corrective-actions (10) +
 * hazard-assessments (15) (SA-HSE-0012 §6/§7.2). SA-HSE-0011 §6: URL identik,
 * UI/UX mengikuti source Next lama (judulEnglish dari `en.json`, struktur card,
 * class name, sub-nav) — HANYA pengambilan data yang berubah RSC → fetch
 * same-origin `/v1/*`. NOL next/*, NOL "use client", NOL secret di bundle.
 */
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams, useSearch } from "@tanstack/react-router";
import { apiFetch } from "../lib/api";
import { listEntity, type EntityPage } from "../lib/data";
import { DetailExport, ListExport } from "./batch2-b26";
import { SignaturePad } from "./signature-pad";
import { HseCreateModal } from "./hse-create-modal";
import { HseSubNavTabs as SubNav } from "./hse-module-tabs";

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

function StatusBadge({ value }: { value: unknown }) {
  if (!value) return null;
  return <span className="ml-2 rounded bg-slate-100 px-2 py-0.5 text-xs dark:bg-slate-800">{str(value)}</span>;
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

function RecordTable({ rows, basePath, dateKey }: { rows: Row[]; basePath: string; dateKey: string }) {
  if (rows.length === 0) return <p className="muted">Tidak ada data.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left">
            <th className="py-2">Reference</th>
            <th className="py-2">Title</th>
            <th className="py-2">Status</th>
            <th className="py-2">{dateKey === "occurredAt" ? "Occurred" : "Created"}</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row) => (
            <tr key={str(row.id, String(Math.random()))}>
              <td className="py-2">
                <Link to={`${basePath}/${str(row.id)}` as never} className="text-teal-700 underline dark:text-teal-300">
                  {str(row.reference ?? row.id)}
                </Link>
              </td>
              <td className="py-2">{titleOf(row)}</td>
              <td className="py-2"><StatusBadge value={row.status ?? row.reviewStatus} /></td>
              <td className="py-2 muted">{str(row[dateKey] ?? row.createdAt)}</td>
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

function Notice({ children }: { children: ReactNode }) {
  return <p role="status" className="muted">{children}</p>;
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
};

function DomainListPage({ spec }: { spec: ListSpec }) {
  const query = listQuery();
  const { rows, total, loading, reload } = useList(spec.entity, query);
  // Modal create lokal: URL tidak berubah (tetap /incidents dll).
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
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
    const body: Record<string, unknown> = { ...hidden };
    for (const field of spec.createFields ?? []) {
      const value = form[field.name]?.trim();
      if (value) body[field.name] = field.type === "date" ? value : value;
    }
    const result = await mutate(spec.entity, null, body, "POST");
    setSaving(false);
    if (!result.ok) {
      setMessage("Gagal menyimpan. Periksa isian dan coba lagi.");
      return;
    }
    const newId = result.data?.data?.id;
    setForm({});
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
          <button type="button" className="btn" onClick={() => setCreateOpen(true)}>
            {spec.createLabel ?? "New"}
          </button>
        }
      />
      <SubNav items={spec.nav} />
      <ListExport basePath={spec.basePath} />
      {createOpen && (
        <HseCreateModal
          title={`${spec.createLabel ?? "New"} · ${spec.title}`}
          fields={spec.createFields ?? [{ name: "title", label: "Title", required: true }]}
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
          <FilterChips basePath={spec.basePath} options={spec.statuses} active={query.status} />
        </div>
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
      setMessage(`Status → ${status}`);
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
            <Link to={basePath as never} className="btn">Back</Link>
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
            {fields.map((field) => <Field key={field} label={field} value={row[field]} />)}
          </section>
          {workflow && (
            <section className="card space-y-3">
              <h2 className="text-lg font-semibold">Workflow · {str(row[workflow.field])}</h2>
              <div className="flex flex-wrap gap-2">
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
                      {status}
                    </button>
                  ))
                )}
              </div>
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
    const key = str(row[spec.groupBy], "Unknown");
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  return (
    <div className="space-y-5">
      <PageHead title={spec.title} actions={<Link to={spec.basePath as never} className="btn">Back</Link>} />
      <SubNav items={spec.nav} />
      <ListExport basePath={spec.basePath} />
      <section className="card">
        {loading ? <Notice>Memuat…</Notice> : groups.size === 0 ? <Notice>Tidak ada data.</Notice> : (
          <table className="w-full text-sm">
            <thead><tr className="border-b text-left"><th className="py-2">{spec.groupBy}</th><th className="py-2">Count</th></tr></thead>
            <tbody className="divide-y">
              {[...groups.entries()].map(([key, count]) => (
                <tr key={key}><td className="py-2">{key}</td><td className="py-2">{count}</td></tr>
              ))}
            </tbody>
          </table>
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
      <PageHead title="Crew signatures" actions={<Link to={`/hazard-assessments/${id}` as never} className="btn">Back to assessment</Link>} />
      <section className="card space-y-3">
        <p className="muted">
          Revision {roster ? roster.revision : EMPTY} · {roster ? `${roster.signed}/${roster.crewTotal} signed` : EMPTY}
          {frozen && <StatusBadge value="Frozen" />}
          {locked && <StatusBadge value="Locked" />}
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
                <StatusBadge value={row.signedAt ? "Signed" : row.requestedAt ? "Requested" : "Pending"} />
                {row.active ? null : <span className="muted">Inactive</span>}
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
            <div className="flex flex-wrap gap-2">
              <input
                type="search"
                className="rounded-md border px-3 py-2"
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
            </div>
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
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                className="rounded-md border px-3 py-2"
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
            </div>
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
      <h1 className="text-2xl font-semibold">Review and sign</h1>
      <section className="card">
        <p className="muted">Signature request {str(params.signatureId)}</p>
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
      <h1 className="text-xl font-semibold">Signing version {str(params.revision)}</h1>
      <section className="card">
        <p className="muted">Read-only copy of the content reviewed for this signing version. It does not change the current assessment.</p>
      </section>
    </div>
  );
}

/* ================================ INCIDENTS =============================== */
const INCIDENT_NAV = [
  { label: "Incidents", href: "/incidents" },
  { label: "Classifications", href: "/incidents/classifications" },
  { label: "Injury types", href: "/incidents/injury-types" },
  { label: "Hours", href: "/incidents/hours" },
  { label: "Flows", href: "/incidents/flows" },
  { label: "Manage", href: "/incidents/manage" },
];
const INCIDENT_STATUSES = ["all", "reported", "under_investigation", "pending_review", "closed", "reopened"] as const;

export function IncidentsPage() {
  return <DomainListPage spec={{
    title: "Incidents",
    entity: "incidents",
    basePath: "/incidents",
    statuses: INCIDENT_STATUSES,
    dateKey: "occurredAt",
    nav: INCIDENT_NAV,
    createLabel: "Start incident",
    createFields: [
      { name: "title", label: "Title", required: true },
      { name: "occurredAt", label: "Occurred at", type: "datetime-local" },
      { name: "location", label: "Location" },
    ],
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

export function IncidentDetailPage() {
  return <DomainDetailPage
    entity="incidents" basePath="/incidents" title="Incident"
    fields={["reference", "type", "severity", "status", "title", "description", "occurredAt", "location", "rootCause", "locked"]}
    workflow={{ field: "status", actions: INCIDENT_ACTIONS }}
    extraActions={(row) => (
      <Link
        to="/corrective-actions" search={{ incident_id: String(row.id) } as never}
        className="btn"
      >Buat CAPA</Link>
    )}
  />;
}

export function IncidentClassificationsPage() {
  return <ModulePage title="Incident classifications" description="Daftar klasifikasi insiden yang dipakai saat pelaporan." back="/incidents" nav={INCIDENT_NAV} />;
}
export function IncidentInjuryTypesPage() {
  return <ModulePage title="Injury types" description="Daftar jenis cedera untuk pelaporan insiden." back="/incidents" nav={INCIDENT_NAV} />;
}
export function IncidentHoursPage() {
  return <ModulePage title="Incident hours" description="Rekap jam insiden menurut shift dan periode." back="/incidents" nav={INCIDENT_NAV} />;
}
export function IncidentFlowsPage() {
  return <ModulePage title="Incident automations" description="Alur otomasi insiden. Konfigurasi alur dikelola di modul admin." back="/incidents" nav={INCIDENT_NAV} />;
}
export function IncidentManagePage() {
  return <ModulePage title="Incidents administration" description="Pengelolaan modul insiden tersedia di halaman admin Nathara HSE." back="/incidents" nav={INCIDENT_NAV} />;
}

/* ============================ CORRECTIVE ACTIONS ========================== */
const CA_NAV = [
  { label: "Corrective Actions", href: "/corrective-actions" },
  { label: "Reports", href: "/corrective-actions/reports/aging" },
  { label: "Flows", href: "/corrective-actions/flows" },
  { label: "Manage", href: "/corrective-actions/manage" },
];
const CA_STATUSES = ["all", "open", "in_progress", "pending_verification", "closed", "cancelled"] as const;

export function CorrectiveActionsPage() {
  return <DomainListPage spec={{
    title: "Corrective Actions",
    entity: "corrective-actions",
    basePath: "/corrective-actions",
    statuses: CA_STATUSES,
    dateKey: "createdAt",
    nav: CA_NAV,
    createLabel: "New corrective action",
    createFields: [
      { name: "title", label: "Title", required: true },
      { name: "description", label: "Description" },
      { name: "dueOn", label: "Due on", type: "date" },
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
    entity="corrective-actions" basePath="/corrective-actions" title="Corrective action"
    fields={["reference", "title", "description", "severity", "status", "source", "assignedOn", "dueOn", "rootCause", "actionTaken", "verificationRequired", "verifiedAt", "verificationNotes", "closedAt", "locked"]}
    workflow={{ field: "status", actions: CAPA_ACTIONS }}
  />;
}

export function CorrectiveActionPrintPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHead title="Corrective action" actions={<Link to={`/corrective-actions/${str(params.id)}` as never} className="btn">Back</Link>} />
      <section className="card"><p className="muted">Print view · {str(params.id)}</p></section>
    </div>
  );
}

export function CorrectiveActionNewPage() {
  return <NewRedirect to="/corrective-actions" />;
}
export function CorrectiveActionFlowsPage() {
  return <ModulePage title="Corrective action automations" description="Alur otomasi actions. Konfigurasi alur dikelola di modul admin." back="/corrective-actions" nav={CA_NAV} />;
}
export function CorrectiveActionManagePage() {
  return <ModulePage title="Corrective administration" description="Pengelolaan modul corrective actions tersedia di halaman admin Nathara HSE." back="/corrective-actions" nav={CA_NAV} />;
}
export function CorrectiveAgingReportPage() {
  return <DomainReportPage spec={{ title: "Aging report", basePath: "/corrective-actions", entity: "corrective-actions", groupBy: "status", nav: CA_NAV }} />;
}
export function CorrectiveByAssigneeReportPage() {
  return <DomainReportPage spec={{ title: "By assignee", basePath: "/corrective-actions", entity: "corrective-actions", groupBy: "ownerTenantUserId", nav: CA_NAV }} />;
}
export function CorrectiveBySourceReportPage() {
  return <DomainReportPage spec={{ title: "By source", basePath: "/corrective-actions", entity: "corrective-actions", groupBy: "source", nav: CA_NAV }} />;
}
export function CorrectiveOverdueReportPage() {
  return <DomainReportPage spec={{ title: "Overdue", basePath: "/corrective-actions", entity: "corrective-actions", groupBy: "dueOn", nav: CA_NAV }} />;
}

/* ============================ HAZARD ASSESSMENTS ========================== */
const HAZID_NAV = [
  { label: "Hazard Assessments", href: "/hazard-assessments" },
  { label: "Tasks", href: "/hazard-assessments/tasks" },
  { label: "Hazards", href: "/hazard-assessments/hazards" },
  { label: "Types", href: "/hazard-assessments/types" },
  { label: "Risk matrix", href: "/hazard-assessments/risk-matrix" },
  { label: "Flows", href: "/hazard-assessments/flows" },
  { label: "Manage", href: "/hazard-assessments/manage" },
];
const HAZID_STATUSES = ["all", "pending", "approved", "rejected"] as const;

export function HazardAssessmentsPage() {
  return <DomainListPage spec={{
    title: "Hazard assessments",
    entity: "hazard-assessments",
    basePath: "/hazard-assessments",
    statuses: HAZID_STATUSES,
    dateKey: "occurredAt",
    nav: HAZID_NAV,
    createLabel: "New assessment",
    createFields: [
      { name: "reference", label: "Reference", required: true },
      { name: "jobScope", label: "Job scope" },
      { name: "occurredAt", label: "Occurred at", type: "datetime-local" },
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
        entity="hazard-assessments" basePath="/hazard-assessments" title="Hazard assessment"
        fields={["reference", "jobScope", "occurredAt", "locationOnSite", "reviewStatus", "signingRevision", "locked"]}
        workflow={{ field: "reviewStatus", actions: HAZID_REVIEW_ACTIONS }}
        externalReloadNonce={detailNonce}
      />
      <section className="card space-y-3">
        <h2 className="text-lg font-semibold">Signatures</h2>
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
  return <ModulePage title="Hazard automations" description="Alur otomasi hazard assessment. Konfigurasi alur dikelola di modul admin." back="/hazard-assessments" nav={HAZID_NAV} />;
}
export function HazardAssessmentManagePage() {
  return <ModulePage title="Hazard administration" description="Pengelolaan modul hazard assessment tersedia di halaman admin Nathara HSE." back="/hazard-assessments" nav={HAZID_NAV} />;
}
export function HazardAssessmentHazardsPage() {
  return <ModulePage title="Hazards" description="Pustaka bahaya yang dipakai saat menyusun assessment." back="/hazard-assessments" nav={HAZID_NAV} />;
}
export function HazardAssessmentHazardSetsPage() {
  return <ModulePage title="Hazard sets" description="Kumpulan bahaya yang dikelola per jenis pekerjaan." back="/hazard-assessments" nav={HAZID_NAV} />;
}
export function HazardAssessmentHazardTypesPage() {
  return <ModulePage title="Hazard types" description="Klasifikasi bahaya pada pustaka hazard." back="/hazard-assessments" nav={HAZID_NAV} />;
}
export function HazardAssessmentTasksPage() {
  return <ModulePage title="Tasks" description="Daftar tugas pekerjaan dalam assessment." back="/hazard-assessments" nav={HAZID_NAV} />;
}
export function HazardAssessmentTypesPage() {
  return <ModulePage title="Assessment types" description="Jenis-jenis assessment yang tersedia." back="/hazard-assessments" nav={HAZID_NAV} />;
}
export function HazardAssessmentTypeDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return <ModulePage title="Assessment type" description={`Detail jenis assessment ${str(params.id)}.`} back="/hazard-assessments/types" nav={HAZID_NAV} />;
}
export function HazardAssessmentTypeNewPage() {
  return <ModulePage title="New assessment type" description="Buat jenis assessment baru dari halaman manage." back="/hazard-assessments/types" nav={HAZID_NAV} />;
}
export function HazardRiskMatrixPage() {
  return <ModulePage
    title="Risk matrix"
    description="The severity × likelihood scale, bands and colours used to score every hazard assessment."
    back="/hazard-assessments" nav={HAZID_NAV}
  />;
}

/* --------------------------------- exports -------------------------------- */
export type { Row as Batch2Row, EntityPage as Batch2EntityPage };
