/**
 * B2-2 — 26 halaman code-based: incidents (7) + corrective-actions (4) +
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
import { formatCapaValue } from "./capa-format";
import { HazardLibraryPage } from "./hazard-library";
import { HazardSetTaskLibraryPage } from "./hazard-set-task-library";
import { AssessmentTypeLibraryPage } from "./assessment-type-library";
import { RiskMatrixEditorPage } from "./risk-matrix-editor";
import { HseSubNavTabs as SubNav } from "./hse-module-tabs";
import { ButtonGroup, CAPA_SEVERITY_LABEL_ID, DataTable, DetailField, EmptyState, FilterBar, Notice as SharedNotice, PageHeader, Pagination as SharedPagination, StatusBadge as SharedStatusBadge, StatusFilterSelect, actionLabel, fieldLabelId, hiraStateLabel, moduleLabel, statusLabelId, termLabel } from "./ui/shared";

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

/**
 * Query-string state untuk q/halaman. Status sengaja TIDAK dibaca dari URL:
 * filter status memakai state lokal halaman & dikirim sebagai param request,
 * tanpa mengubah URL/history. Param `?status=` lama diabaikan (default "Semua").
 */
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

function StatusBadge({ value, children }: { value: unknown; children?: ReactNode }) {
  if (!value && !children) return null;
  return <SharedStatusBadge value={value}>{children}</SharedStatusBadge>;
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

function RecordTable({
  rows,
  basePath,
  dateKey,
  stateOf,
}: {
  rows: Row[];
  basePath: string;
  dateKey: string;
  stateOf?: (row: Row) => unknown;
}) {
  if (rows.length === 0) return <EmptyState>Tidak ada data.</EmptyState>;
  return (
    <DataTable
      columns={[
        { key: "reference", label: fieldLabelId("reference") },
        { key: "title", label: fieldLabelId("title") },
        { key: "status", label: fieldLabelId("status") },
        { key: "date", label: fieldLabelId(dateKey) },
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
          <td>
            <StatusBadge
              value={stateOf ? stateOf(row) : (row.status ?? row.reviewStatus)}
              children={stateOf ? hiraStateLabel(stateOf(row)) : undefined}
            />
          </td>
          <td className="muted">{formatIncidentDateTime(row[dateKey] ?? row.createdAt)}</td>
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
  // Opsional: halaman tanpa sub-nav (mis. Insiden) tidak merender bar nav modul.
  nav?: { label: string; href: string }[];
  createLabel?: string;
  createFields?: {
    name: string;
    label: string;
    required?: boolean;
    type?: string;
    options?: readonly PickerOption[];
    placeholder?: string;
  }[];
  // SA-HSE-0027 P1-ADM-1: insiden memakai form shared yang sama dengan
  // /workspace (field wajib lengkap); entity lain tetap HseCreateModal lama.
  createKind?: "incident";
  // SA-0033 P1: filter state HIRA pakai label khusus (Draft, Menunggu
  // tinjauan, …). Modul lain tetap memakai `statusLabelId` default.
  statusLabelOf?: (value: string) => string;
};

function DomainListPage({ spec }: { spec: ListSpec }) {
  const query = listQuery();
  // Status murni state lokal: tidak ditulis ke URL/history. Param lama diabaikan.
  const [status, setStatus] = useState("all");
  const { rows, total, loading, reload } = useList(spec.entity, { ...query, status });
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
        if (field.type === "checkbox") {
          body[field.name] = form[field.name] === "true";
          continue;
        }
        const value = form[field.name]?.trim();
        if (value) body[field.name] = value;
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
            {spec.createLabel ?? actionLabel("create")}
          </button>
        }
      />
      {spec.nav && <SubNav items={spec.nav} />}
      <ListExport basePath={spec.basePath} />
      {createOpen && (spec.createKind === "incident" ? (
        <IncidentFormModal
          open
          title={`${spec.createLabel ?? actionLabel("create")} · ${spec.title}`}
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
          submitLabel={actionLabel("save")}
          submittingLabel="Menyimpan…"
          triggerRef={createTriggerRef}
        />
      ) : (
        <HseCreateModal
          title={`${spec.createLabel ?? actionLabel("create")} · ${spec.title}`}
          fields={spec.createFields ?? [{ name: "title", label: fieldLabelId("title"), required: true }]}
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
          <StatusFilterSelect
            value={status}
            options={spec.statuses}
            onChange={setStatus}
            labelOf={spec.statusLabelOf}
          />
        </FilterBar>
        {loading ? <Notice>Memuat…</Notice> : (
          <RecordTable
            rows={rows}
            basePath={spec.basePath}
            dateKey={spec.dateKey}
            stateOf={spec.entity === "hazard-assessments"
              ? (row) => row.state ?? row.reviewStatus
              : undefined}
          />
        )}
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
    // SA-0033 P1: HIRA memakai state turunan (`row.state`) sebagai kunci aksi
    // dan label, bukan `reviewStatus` mentah (draft juga ber-status pending).
    stateOf?: (row: Row) => string;
    labelOf?: (value: string) => string;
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
  const workflowState = row && workflow
    ? (workflow.stateOf?.(row) ?? String(row[workflow.field] ?? ""))
    : "";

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
      setMessage(`${termLabel("status")} → ${(workflow?.labelOf ?? statusLabelId)(status)}`);
      reload();
      return;
    }
    // SA-HSE-0024/0025: tampilkan pesan server (mis. 409 invalid_transition /
    // signatures_incomplete) beserta details bila server mengirimkannya.
    const serverError = result.data?.error;
    const allowed = serverError?.details?.allowed;
    const details = serverError?.details;
    // SA-HSE-0035 P2b — details BE diterjemahkan ke teks manusia (CAPA).
    const CAPA_REASON_LABEL: Record<string, string> = {
      owner_is_verifier: "pemeriksa tidak boleh sama dengan penanggung jawab",
      session_required: "verifikasi wajib lewat sesi pengguna",
    };
    const reasonText = details?.reason
      ? CAPA_REASON_LABEL[String(details.reason)] ?? String(details.reason)
      : null;
    const extra = reasonText
      ? typeof details?.crewTotal === "number"
        ? ` (${reasonText}, tanda tangan ${details.signed ?? "?"}/${details.crewTotal})`
        : ` (${reasonText})`
      : details?.fields && details.fields.length > 0
        ? ` (${details.fields.join(", ")})`
        : details?.current
          ? ` (sekarang: ${statusLabelId(details.current)})`
          : "";
    setMessage(
      serverError?.message
        ? `${serverError.message}${allowed && allowed.length > 0 ? ` (diperbolehkan: ${allowed.map((s: unknown) => statusLabelId(s)).join(", ")})` : ""}${extra}`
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
              <h2 className="text-lg font-semibold">
                Alur kerja · {(workflow.labelOf ?? statusLabelId)(workflowState)}
              </h2>
              <ButtonGroup>
                {workflow.actions ? (
                  (workflow.actions[workflowState] ?? []).map((action) => (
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
      <PageHead title={termLabel("crewRoster")} actions={<Link to={`/hazard-assessments/${id}` as never} className="btn">{`${actionLabel("back")} ke ${moduleLabel("hira")}`}</Link>} />
      <section className="card space-y-3">
        <p className="muted">
          Revisi {roster ? roster.revision : EMPTY} · {roster ? `${roster.signed}/${roster.crewTotal} ditandatangani` : EMPTY}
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
                    {termLabel("signature")}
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
                {actionLabel("search")}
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
                      {actionLabel("add")}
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
        {`${actionLabel("back")} ke ${moduleLabel("hira")}`}
      </Link>
      <h1 className="text-xl font-semibold">Versi tanda tangan {str(params.revision)}</h1>
      <section className="card">
        <p className="muted">Salinan baca-saja dari isi yang ditinjau untuk versi tanda tangan ini. Isi penilaian saat ini tidak berubah.</p>
      </section>
    </div>
  );
}

/* ================================ INCIDENTS =============================== */
const INCIDENT_STATUSES = ["all", "reported", "under_investigation", "pending_review", "closed", "reopened"] as const;

export function IncidentsPage() {
  return <DomainListPage spec={{
    title: moduleLabel("incidents"),
    entity: "incidents",
    basePath: "/incidents",
    statuses: INCIDENT_STATUSES,
    dateKey: "occurredAt",
    createLabel: actionLabel("reportIncident"),
    createKind: "incident",
  }} />;
}

/** SA-HSE-0024 Step 1 — tombol workflow insiden per status (hanya edge sah). */
const INCIDENT_ACTIONS: Record<string, readonly WorkflowAction[]> = {
  reported: [{ to: "under_investigation", label: "Mulai investigasi" }],
  under_investigation: [{ to: "pending_review", label: `${actionLabel("send")} untuk ${termLabel("review").toLowerCase()}` }],
  pending_review: [
    {
      to: "closed",
      label: actionLabel("closeRecord"),
      confirm: "Tutup insiden ini? Gunakan Buka lagi bila perlu dibuka lagi.",
    },
  ],
  closed: [{ to: "reopened", label: actionLabel("reopen"), confirm: "Buka lagi insiden ini?" }],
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
    entity="incidents" basePath="/incidents" title={moduleLabel("incidents")}
    fields={["reference", "type", "severity", "status", "title", "description", "occurredAt", "location", "Dilaporkan oleh", "locked"]}
    workflow={{ field: "status", actions: INCIDENT_ACTIONS }}
    formatValue={(field, value, row) =>
      field === "Dilaporkan oleh"
        ? incidentReporterLabel(row)
        : INCIDENT_DETAIL_LABELS[field]?.(value) ?? value
    }
    extraActions={(row) => (
      <Link
        to="/corrective-actions" search={{ incident_id: String(row.id) } as never}
        className="btn"
      >{`${actionLabel("create")} ${moduleLabel("capa")}`}</Link>
    )}
  />;
}

/* ============================ CORRECTIVE ACTIONS ========================== */
const CA_STATUSES = ["all", "open", "in_progress", "pending_verification", "closed", "cancelled"] as const;

/** SA-HSE-0035 P2a (D3=A) — anggota aktif tenant sesi, sekali per mount. */
function useCapaOwners(): PickerOption[] {
  const [options, setOptions] = useState<PickerOption[]>([]);
  useEffect(() => {
    let active = true;
    void apiFetch<{ options: PickerOption[] }>("/picker-options?lookup=capa-owners").then((result) => {
      if (active) setOptions(result.data?.options ?? []);
    });
    return () => {
      active = false;
    };
  }, []);
  return options;
}

const CAPA_SEVERITY_OPTIONS: readonly PickerOption[] = Object.entries(CAPA_SEVERITY_LABEL_ID)
  .map(([value, label]) => ({ value, label }));

/** SA-HSE-0035 P2a — form create lengkap (owner opsional, severity, tanggal, verifikasi). */
function capaCreateFields(owners: PickerOption[]): NonNullable<ListSpec["createFields"]> {
  return [
    { name: "title", label: fieldLabelId("title"), required: true },
    { name: "description", label: fieldLabelId("description"), type: "textarea" },
    {
      name: "severity",
      label: fieldLabelId("severity"),
      type: "select",
      options: [{ value: "", label: "Pilih tingkat keparahan…" }, ...CAPA_SEVERITY_OPTIONS],
    },
    {
      name: "ownerTenantUserId",
      label: fieldLabelId("ownerTenantUserId"),
      type: "select",
      options: [{ value: "", label: "Belum ditugaskan" }, ...owners],
    },
    { name: "assignedOn", label: fieldLabelId("assignedOn"), type: "date" },
    { name: "dueOn", label: fieldLabelId("dueOn"), type: "date" },
    { name: "verificationRequired", label: fieldLabelId("verificationRequired"), type: "checkbox" },
  ];
}

export function CorrectiveActionsPage() {
  const owners = useCapaOwners();
  return <DomainListPage spec={{
    title: moduleLabel("capa"),
    entity: "corrective-actions",
    basePath: "/corrective-actions",
    statuses: CA_STATUSES,
    dateKey: "createdAt",
    // Tanpa sub-nav: halaman CAPA langsung judul + aksi + filter + tabel.
    createLabel: `${moduleLabel("capa")} baru`,
    createFields: capaCreateFields(owners),
  }} />;
}

/** SA-HSE-0026 Step 3 — tombol workflow CAPA per status (matrix 8 edge incl. D1). */
const CAPA_ACTIONS: Record<string, readonly WorkflowAction[]> = {
  open: [
    { to: "in_progress", label: actionLabel("startWork") },
    { to: "cancelled", label: actionLabel("cancel"), confirm: `Batalkan ${moduleLabel("capa")} ini?` },
  ],
  in_progress: [
    { to: "pending_verification", label: actionLabel("sendVerification"), confirm: `Kirim ${moduleLabel("capa")} ini untuk pemeriksaan?` },
    { to: "cancelled", label: actionLabel("cancel"), confirm: `Batalkan ${moduleLabel("capa")} ini?` },
  ],
  pending_verification: [
    {
      to: "closed", label: actionLabel("verifyAndClose"), confirm: `Tutup ${moduleLabel("capa")} ini setelah pemeriksaan?`,
      notePrompt: "Catatan pemeriksaan (opsional):", noteField: "verificationNotes",
    },
    {
      to: "in_progress", label: actionLabel("returnForFix"),
      notePrompt: "Catatan perbaikan yang diperlukan:", noteField: "verificationNotes",
    },
    { to: "cancelled", label: actionLabel("cancel"), confirm: `Batalkan ${moduleLabel("capa")} ini?` },
  ],
  closed: [
    { to: "open", label: actionLabel("reopen"), confirm: `Buka lagi ${moduleLabel("capa")} ini? Data verifikasi akan direset.` },
  ],
  cancelled: [],
};

export function CorrectiveActionDetailPage() {
  return <DomainDetailPage
    entity="corrective-actions" basePath="/corrective-actions" title={moduleLabel("capa")}
    fields={["reference", "title", "description", "severity", "status", "source", "ownerTenantUserId", "assignedOn", "dueOn", "rootCause", "actionTaken", "verificationRequired", "verifiedByTenantUserId", "verifiedAt", "verificationNotes", "closedAt", "locked"]}
    workflow={{ field: "status", actions: CAPA_ACTIONS }}
    formatValue={formatCapaValue}
  />;
}

export function CorrectiveActionPrintPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHead title={moduleLabel("capa")} actions={<Link to={`/corrective-actions/${str(params.id)}` as never} className="btn">{actionLabel("back")}</Link>} />
      <section className="card"><p className="muted">Tampilan cetak · {str(params.id)}</p></section>
    </div>
  );
}

export function CorrectiveActionNewPage() {
  return <NewRedirect to="/corrective-actions" />;
}

/* ============================ HAZARD ASSESSMENTS ========================== */
const HAZID_NAV = [
  { label: moduleLabel("hira"), href: "/hazard-assessments" },
  { label: "Tugas", href: "/hazard-assessments/tasks" },
  { label: "Bahaya", href: "/hazard-assessments/hazards" },
  { label: "Kumpulan", href: "/hazard-assessments/hazards/sets" },
  { label: "Jenis", href: "/hazard-assessments/types" },
  { label: "Matriks risiko", href: "/hazard-assessments/risk-matrix" },
  { label: "Alur", href: "/hazard-assessments/flows" },
  { label: "Kelola", href: "/hazard-assessments/manage" },
];
// SA-0033 P3 — opsi filter state lokal admin (TANPA URL): tambah "Aktif"
// (pending + unlocked + unfrozen + non-deleted, definisi helper BE).
const HAZID_STATUSES = ["all", "active", "draft", "pending", "approved", "rejected"] as const;

export function HazardAssessmentsPage() {
  return <DomainListPage spec={{
    title: moduleLabel("hira"),
    entity: "hazard-assessments",
    basePath: "/hazard-assessments",
    statuses: HAZID_STATUSES,
    dateKey: "occurredAt",
    nav: HAZID_NAV,
    statusLabelOf: hiraStateLabel,
    createLabel: `${moduleLabel("hira")} baru`,
    createFields: [
      { name: "reference", label: fieldLabelId("reference"), required: true },
      { name: "jobScope", label: fieldLabelId("jobScope") },
      { name: "occurredAt", label: fieldLabelId("occurredAt"), type: "datetime-local" },
    ],
  }} />;
}

/** SA-HSE-0025 Step 2 — aksi review HIRA per status (matrix §2). */
const HAZID_REVIEW_ACTIONS: Record<string, readonly WorkflowAction[]> = {
  // SA-0033 P1: Draft belum bisa ditinjau; tombol review tidak ditampilkan
  // (BE juga menolak 409 invalid_state bila dipaksa).
  draft: [],
  pending: [
    { to: "approved", label: actionLabel("approve"), confirm: `Setujui ${moduleLabel("hira")} ini? Semua penandatangan harus sudah tanda tangan.` },
    { to: "rejected", label: actionLabel("reject"), notePrompt: "Alasan penolakan (opsional):" },
  ],
  approved: [
    { to: "pending", label: "Tarik persetujuan", confirm: `Tarik persetujuan dan kembalikan ke ${hiraStateLabel("pending").toLowerCase()}?` },
    { to: "rejected", label: actionLabel("reject"), notePrompt: "Alasan penolakan (opsional):" },
  ],
  rejected: [
    { to: "pending", label: "Buka lagi tinjauan" },
    { to: "approved", label: actionLabel("approve"), confirm: `Setujui ${moduleLabel("hira")} ini? Semua penandatangan harus sudah tanda tangan.` },
  ],
};

export function HazardAssessmentDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  const [detailNonce, setDetailNonce] = useState(0);
  return (
    <div className="space-y-5">
      <DomainDetailPage
        entity="hazard-assessments" basePath="/hazard-assessments" title={moduleLabel("hira")}
        fields={["reference", "jobScope", "occurredAt", "locationOnSite", "reviewStatus", "signingRevision", "locked"]}
        workflow={{
          field: "reviewStatus",
          actions: HAZID_REVIEW_ACTIONS,
          stateOf: (row) => String(row.state ?? row.reviewStatus ?? "pending"),
          labelOf: hiraStateLabel,
        }}
        formatValue={(field, value, row) =>
          field === "reviewStatus" ? hiraStateLabel(row.state ?? value) : value
        }
        externalReloadNonce={detailNonce}
      />
      <section className="card space-y-3">
        <h2 className="text-lg font-semibold">{termLabel("signature")}</h2>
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
  return <ModulePage title={`Otomasi ${moduleLabel("hira")}`} description={`Alur otomasi ${moduleLabel("hira").toLowerCase()}. Konfigurasi alur dikelola di modul admin.`} back="/hazard-assessments" nav={HAZID_NAV} />;
}
export function HazardAssessmentManagePage() {
  return <ModulePage title={`Administrasi ${moduleLabel("hira")}`} description={`Pengelolaan modul ${moduleLabel("hira").toLowerCase()} tersedia di halaman admin Nathara HSE.`} back="/hazard-assessments" nav={HAZID_NAV} />;
}
export function HazardAssessmentHazardsPage() {
  return (
    <HazardLibraryPage
      kind="hazards"
      title="Bahaya"
      description="Kelola pustaka bahaya yang dipakai saat menyusun penilaian."
      back="/hazard-assessments"
      nav={HAZID_NAV}
    />
  );
}
export function HazardAssessmentHazardSetsPage() {
  return (
    <HazardSetTaskLibraryPage
      kind="hazard-sets"
      title="Kumpulan bahaya"
      description="Kelola kumpulan bahaya untuk menambahkan beberapa bahaya sekaligus ke penilaian."
      back="/hazard-assessments"
      nav={HAZID_NAV}
    />
  );
}
export function HazardAssessmentHazardTypesPage() {
  return (
    <HazardLibraryPage
      kind="hazard-types"
      title="Jenis bahaya"
      description="Kelola klasifikasi bahaya pada pustaka bahaya."
      back="/hazard-assessments"
      nav={HAZID_NAV}
    />
  );
}
export function HazardAssessmentTasksPage() {
  return (
    <HazardSetTaskLibraryPage
      kind="tasks"
      title="Pustaka tugas"
      description="Kelola tugas pekerjaan beserta pengendalian dan risiko awal/akhirnya."
      back="/hazard-assessments"
      nav={HAZID_NAV}
    />
  );
}
export function HazardAssessmentTypesPage() {
  return (
    <AssessmentTypeLibraryPage
      title="Jenis penilaian"
      description="Kelola jenis penilaian beserta alur, bagian APD, pertanyaan, dan penilaian risikonya."
      back="/hazard-assessments"
      nav={HAZID_NAV}
    />
  );
}
export function HazardAssessmentTypeDetailPage() {
  const params = useParams({ strict: false }) as { id?: string };
  return (
    <AssessmentTypeLibraryPage
      mode="detail"
      id={str(params.id)}
      title="Jenis penilaian"
      description="Ubah atau hapus jenis penilaian yang dipilih."
      back="/hazard-assessments/types"
      nav={HAZID_NAV}
    />
  );
}
export function HazardAssessmentTypeNewPage() {
  return (
    <AssessmentTypeLibraryPage
      mode="new"
      title="Jenis penilaian baru"
      description="Buat jenis penilaian baru."
      back="/hazard-assessments/types"
      nav={HAZID_NAV}
    />
  );
}
export function HazardRiskMatrixPage() {
  return (
    <RiskMatrixEditorPage
      title="Matriks risiko"
      description={`Skala keparahan × kemungkinan dan band yang digunakan untuk menilai setiap ${moduleLabel("hira").toLowerCase()}.`}
      back="/hazard-assessments"
      nav={HAZID_NAV}
    />
  );
}

/* --------------------------------- exports -------------------------------- */
export type { Row as Batch2Row, EntityPage as Batch2EntityPage };
