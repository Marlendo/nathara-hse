/**
 * SA-HSE-0033 P6 — halaman nyata kumpulan bahaya & pustaka tugas (E2).
 *
 * Satu komponen shared dipakai dua rute:
 *   /hazard-assessments/hazards/sets → kind "hazard-sets"
 *   /hazard-assessments/tasks       → kind "tasks"
 *
 * Tabel shared + filter lokal + modal create/edit + konfirmasi hapus + toast
 * + empty state, bahasa Indonesia. Anggota (bahaya) dikelola lewat panel
 * khusus: tambah/lepas satu hazard memakai sub-resource `/members` yang
 * divalidasi & diaudit BE. KEPUTUSAN otorisasi tetap 100% di BE — FE hanya
 * menyajikan form. NOL dependency baru, NOL next/*, NOL secret di bundle.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { apiFetch } from "../lib/api";
import { HseCreateModal, type CreateField } from "./hse-create-modal";
import { HseSubNavTabs as SubNav } from "./hse-module-tabs";
import {
  actionLabel,
  ButtonGroup,
  DataTable,
  EmptyState,
  FilterBar,
  PageHeader,
  ToastCard,
  type DataTableColumn,
  type HseToastItem,
} from "./ui/shared";

type Row = Record<string, unknown>;

export type HazardSetTaskKind = "hazard-sets" | "tasks";

type Props = {
  kind: HazardSetTaskKind;
  title: string;
  description: string;
  back: string;
  nav: { label: string; href: string }[];
};

type ApiEnvelope<T> = { data?: T; error?: { code?: string; message?: string } };
type MemberPanelState = {
  row: Row;
  members: Row[];
  options: Row[];
  selected: string;
  busy: boolean;
  message: string;
};

const EMPTY = "—";

function str(value: unknown, fallback = EMPTY): string {
  if (value === null || value === undefined || value === "") return fallback;
  return String(value);
}

function optional(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function nullableValue(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function idsOf(row: Row): string[] {
  return Array.isArray(row.hazardIds) ? row.hazardIds.map(String) : [];
}

function scoreText(row: Row, prefix: "pre" | "post"): string {
  const likelihood = row[`${prefix}Likelihood`];
  const severity = row[`${prefix}Severity`];
  if (likelihood === null || likelihood === undefined || severity === null || severity === undefined) {
    return EMPTY;
  }
  const l = Number(likelihood);
  const s = Number(severity);
  return `${l}×${s} = ${l * s}`;
}

function errorMessage(data: unknown, fallback: string): string {
  const error = (data as { error?: { message?: unknown } } | null)?.error;
  return typeof error?.message === "string" && error.message.trim()
    ? error.message
    : fallback;
}

const NAV_LABEL: Record<HazardSetTaskKind, string> = {
  "hazard-sets": "kumpulan bahaya",
  tasks: "tugas",
};

const SCORE_OPTIONS = [
  { value: "", label: "Belum dinilai" },
  { value: "1", label: "1" },
  { value: "2", label: "2" },
  { value: "3", label: "3" },
  { value: "4", label: "4" },
  { value: "5", label: "5" },
] as const;

export function HazardSetTaskLibraryPage({ kind, title, description, back, nav }: Props) {
  const endpoint = `/hazid-libraries/${kind}`;
  const isSets = kind === "hazard-sets";

  const [rows, setRows] = useState<Row[]>([]);
  const [hazardOptions, setHazardOptions] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [hazardFilter, setHazardFilter] = useState("");
  const [toasts, setToasts] = useState<HseToastItem[]>([]);
  const toastId = useRef(0);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const [deleting, setDeleting] = useState<Row | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [panel, setPanel] = useState<MemberPanelState | null>(null);

  function pushToast(kindToast: "success" | "error", text: string) {
    toastId.current += 1;
    const item: HseToastItem = { id: `hazset-${toastId.current}`, kind: kindToast, text };
    setToasts((current) => [...current.slice(-2), item]);
  }

  function dismissToast(item: HseToastItem) {
    setToasts((current) =>
      current.filter((candidate) => (candidate.id ?? candidate.text) !== (item.id ?? item.text)),
    );
  }

  async function load() {
    setLoading(true);
    const result = await apiFetch<ApiEnvelope<{ data?: Row[] }>>(`${endpoint}?limit=200`);
    if (!result.ok) {
      pushToast("error", errorMessage(result.data, "Gagal memuat data."));
      setRows([]);
    } else {
      setRows(Array.isArray(result.data?.data) ? (result.data.data as Row[]) : []);
    }
    setLoading(false);
  }

  async function loadHazards() {
    const result = await apiFetch<ApiEnvelope<{ data?: Row[] }>>(
      "/hazid-libraries/hazards?limit=200",
    );
    if (!result.ok) return;
    setHazardOptions(Array.isArray(result.data?.data) ? (result.data.data as Row[]) : []);
  }

  useEffect(() => {
    void load();
    void loadHazards();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  const fields = useMemo<CreateField[]>(() => {
    if (isSets) {
      return [
        { name: "name", label: "Nama kumpulan", required: true },
        { name: "description", label: "Deskripsi", type: "textarea" },
      ];
    }
    return [
      { name: "name", label: "Nama tugas", required: true },
      { name: "description", label: "Deskripsi", type: "textarea" },
      { name: "controls", label: "Pengendalian standar", type: "textarea" },
      {
        name: "preLikelihood",
        label: "Kemungkinan awal (1–5)",
        type: "select",
        options: SCORE_OPTIONS,
      },
      {
        name: "preSeverity",
        label: "Keparahan awal (1–5)",
        type: "select",
        options: SCORE_OPTIONS,
      },
      {
        name: "postLikelihood",
        label: "Kemungkinan akhir (1–5)",
        type: "select",
        options: SCORE_OPTIONS,
      },
      {
        name: "postSeverity",
        label: "Keparahan akhir (1–5)",
        type: "select",
        options: SCORE_OPTIONS,
      },
    ];
  }, [isSets]);

  const columns = useMemo<DataTableColumn[]>(
    () =>
      isSets
        ? [
            { key: "name", label: "Nama" },
            { key: "description", label: "Deskripsi" },
            { key: "members", label: "Anggota" },
            { key: "createdAt", label: "Dibuat" },
            { key: "actions", label: "Aksi" },
          ]
        : [
            { key: "name", label: "Nama" },
            { key: "controls", label: "Pengendalian standar" },
            { key: "members", label: "Bahaya" },
            { key: "pre", label: "Risiko awal" },
            { key: "post", label: "Risiko akhir" },
            { key: "createdAt", label: "Dibuat" },
            { key: "actions", label: "Aksi" },
          ],
    [isSets],
  );

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return rows.filter((row) => {
      if (hazardFilter && !idsOf(row).includes(hazardFilter)) return false;
      if (!needle) return true;
      const haystack = [row.name, row.description, row.controls]
        .filter((value) => value !== null && value !== undefined)
        .join(" ")
        .toLocaleLowerCase();
      return haystack.includes(needle);
    });
  }, [rows, query, hazardFilter]);

  function openCreate() {
    setEditing(null);
    setValues(
      isSets
        ? { name: "", description: "" }
        : {
            name: "",
            description: "",
            controls: "",
            preLikelihood: "",
            preSeverity: "",
            postLikelihood: "",
            postSeverity: "",
          },
    );
    setMessage("");
    setModalOpen(true);
  }

  function openEdit(row: Row) {
    setEditing(row);
    setValues(
      isSets
        ? { name: optional(row.name), description: optional(row.description) }
        : {
            name: optional(row.name),
            description: optional(row.description),
            controls: optional(row.controls),
            preLikelihood: optional(row.preLikelihood),
            preSeverity: optional(row.preSeverity),
            postLikelihood: optional(row.postLikelihood),
            postSeverity: optional(row.postSeverity),
          },
    );
    setMessage("");
    setModalOpen(true);
  }

  function changeValue(name: string, value: string) {
    setValues((current) => ({ ...current, [name]: value }));
    setMessage("");
  }

  function scoreValue(name: string): number | null | undefined {
    const raw = (values[name] ?? "").trim();
    if (raw === "") return null;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 5) {
      setMessage("Nilai kemungkinan/keparahan harus 1–5.");
      return undefined;
    }
    return parsed;
  }

  function bodyFromValues(): Record<string, unknown> | null {
    const name = values.name?.trim() ?? "";
    if (!name) {
      setMessage("Nama wajib diisi.");
      return null;
    }
    if (isSets) {
      return { name, description: nullableValue(values.description ?? "") };
    }
    const scores: Record<string, number | null> = {};
    for (const key of ["preLikelihood", "preSeverity", "postLikelihood", "postSeverity"]) {
      const value = scoreValue(key);
      if (value === undefined) return null;
      scores[key] = value;
    }
    return {
      name,
      description: nullableValue(values.description ?? ""),
      controls: nullableValue(values.controls ?? ""),
      ...scores,
    };
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = bodyFromValues();
    if (!body) return;
    setSaving(true);
    setMessage("");
    const path = editing ? `${endpoint}/${str(editing.id)}` : endpoint;
    const result = await apiFetch<ApiEnvelope<{ data?: Row }>>(path, {
      method: editing ? "PATCH" : "POST",
      body: JSON.stringify(body),
    });
    setSaving(false);
    if (!result.ok) {
      const text = errorMessage(result.data, "Gagal menyimpan data.");
      setMessage(text);
      pushToast("error", text);
      return;
    }
    setModalOpen(false);
    pushToast("success", editing ? `${NAV_LABEL[kind]} diperbarui.` : `${NAV_LABEL[kind]} ditambahkan.`);
    await load();
  }

  async function confirmDelete() {
    if (!deleting || deletingBusy) return;
    setDeletingBusy(true);
    const result = await apiFetch<ApiEnvelope<unknown>>(`${endpoint}/${str(deleting.id)}`, {
      method: "DELETE",
    });
    setDeletingBusy(false);
    if (!result.ok) {
      pushToast("error", errorMessage(result.data, "Gagal menghapus data."));
      return;
    }
    setDeleting(null);
    pushToast("success", `${NAV_LABEL[kind]} dihapus.`);
    await load();
  }

  async function openPanel(row: Row) {
    const result = await apiFetch<ApiEnvelope<Row[]>>(`${endpoint}/${str(row.id)}/members`);
    if (!result.ok) {
      pushToast("error", errorMessage(result.data, "Gagal memuat anggota."));
      return;
    }
    const members = Array.isArray(result.data?.data) ? (result.data.data as Row[]) : [];
    setPanel({
      row,
      members,
      options: hazardOptions,
      selected: "",
      busy: false,
      message: "",
    });
  }

  async function changeMember(action: "add" | "remove", hazardId: string) {
    if (!panel || panel.busy) return;
    setPanel({ ...panel, busy: true, message: "" });
    const path =
      action === "add"
        ? `${endpoint}/${str(panel.row.id)}/members`
        : `${endpoint}/${str(panel.row.id)}/members/${hazardId}`;
    const result = await apiFetch<ApiEnvelope<unknown>>(path, {
      method: action === "add" ? "POST" : "DELETE",
      ...(action === "add" ? { body: JSON.stringify({ hazardId }) } : {}),
    });
    if (!result.ok) {
      const text = errorMessage(result.data, "Gagal mengubah anggota.");
      setPanel({ ...panel, busy: false, message: text });
      pushToast("error", text);
      return;
    }
    const listed = await apiFetch<ApiEnvelope<Row[]>>(`${endpoint}/${str(panel.row.id)}/members`);
    const members = listed.ok && Array.isArray(listed.data?.data) ? (listed.data.data as Row[]) : [];
    setPanel({ ...panel, members, selected: "", busy: false, message: "" });
    pushToast("success", action === "add" ? "Bahaya ditambahkan." : "Bahaya dilepas.");
    await load();
  }

  function cell(row: Row): ReactNode[] {
    const count = idsOf(row).length;
    if (isSets) {
      return [
        str(row.name),
        str(row.description),
        `${count} bahaya`,
        str(row.createdAt),
        actions(row),
      ];
    }
    return [
      str(row.name),
      str(row.controls),
      `${count} bahaya`,
      scoreText(row, "pre"),
      scoreText(row, "post"),
      str(row.createdAt),
      actions(row),
    ];
  }

  function actions(row: Row): ReactNode {
    return (
      <ButtonGroup>
        <button type="button" className="btn" onClick={() => openEdit(row)}>
          {actionLabel("edit")}
        </button>
        <button type="button" className="btn" onClick={() => void openPanel(row)}>
          Anggota
        </button>
        <button type="button" className="btn" onClick={() => setDeleting(row)}>
          {actionLabel("delete")}
        </button>
      </ButtonGroup>
    );
  }

  const availableHazards = panel
    ? panel.options.filter((hazard) => !panel.members.some((member) => str(member.id) === str(hazard.id)))
    : [];

  return (
    <div className="space-y-5">
      <PageHeader
        title={title}
        description={description}
        actions={<Link to={back as never} className="btn">{actionLabel("back")}</Link>}
      />
      <SubNav items={nav} />
      <section className="card space-y-4">
        <FilterBar ariaLabel="Filter pustaka master HIRA">
          <label className="inline-flex items-center gap-2 text-sm" htmlFor="hazset-q">
            <span className="muted">{actionLabel("search")}</span>
            <input
              id="hazset-q"
              className="rounded-md border px-3 py-2 text-sm"
              value={query}
              maxLength={200}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Nama atau deskripsi"
            />
          </label>
          <label className="inline-flex items-center gap-2 text-sm" htmlFor="hazset-hazard">
            <span className="muted">Bahaya</span>
            <select
              id="hazset-hazard"
              className="rounded-md border px-3 py-2 text-sm"
              value={hazardFilter}
              onChange={(event) => setHazardFilter(event.target.value)}
            >
              <option value="">Semua bahaya</option>
              {hazardOptions.map((hazard) => (
                <option key={str(hazard.id)} value={str(hazard.id)}>{str(hazard.name)}</option>
              ))}
            </select>
          </label>
          <button type="button" className="btn" onClick={openCreate}>
            {isSets ? "Kumpulan baru" : "Tugas baru"}
          </button>
        </FilterBar>

        {loading ? (
          <EmptyState>Memuat data…</EmptyState>
        ) : visible.length === 0 ? (
          <EmptyState>
            {rows.length === 0
              ? `Belum ada ${NAV_LABEL[kind]}.`
              : `Tidak ada ${NAV_LABEL[kind]} yang cocok dengan filter.`}
          </EmptyState>
        ) : (
          <DataTable columns={columns}>
            {visible.map((row) => (
              <tr key={str(row.id)}>
                {cell(row).map((content, index) => (
                  <td key={index}>{content}</td>
                ))}
              </tr>
            ))}
          </DataTable>
        )}
      </section>

      {modalOpen ? (
        <HseCreateModal
          title={editing ? `${actionLabel("edit")} ${NAV_LABEL[kind]}` : `${actionLabel("create")} ${NAV_LABEL[kind]}`}
          fields={fields}
          values={values}
          onChange={changeValue}
          onSubmit={submit}
          onClose={() => (saving ? undefined : setModalOpen(false))}
          saving={saving}
          message={message}
        />
      ) : null}

      {panel ? (
        <div
          className="hse-modal-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget && !panel.busy) setPanel(null);
          }}
        >
          <div className="hse-modal-dialog" role="dialog" aria-modal="true" aria-label="Anggota bahaya">
            <header className="hse-modal-header">
              <h2 className="hse-modal-title">Anggota {NAV_LABEL[kind]}</h2>
              <button
                type="button"
                className="hse-modal-close"
                aria-label="Tutup"
                disabled={panel.busy}
                onClick={() => setPanel(null)}
              >
                ×
              </button>
            </header>
            <div className="hse-modal-body space-y-3">
              <p className="muted">{str(panel.row.name)}</p>
              {panel.message ? <p role="status">{panel.message}</p> : null}
              <div className="flex flex-wrap items-end gap-2">
                <label className="flex-1 text-sm" htmlFor="hazset-member">
                  <span className="muted">Tambah bahaya</span>
                  <select
                    id="hazset-member"
                    className="hse-modal-input"
                    value={panel.selected}
                    disabled={panel.busy || availableHazards.length === 0}
                    onChange={(event) => setPanel({ ...panel, selected: event.target.value })}
                  >
                    <option value="">
                      {availableHazards.length === 0 ? "Semua bahaya sudah ditambahkan" : "Pilih bahaya"}
                    </option>
                    {availableHazards.map((hazard) => (
                      <option key={str(hazard.id)} value={str(hazard.id)}>{str(hazard.name)}</option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  className="btn"
                  disabled={panel.busy || !panel.selected}
                  onClick={() => void changeMember("add", panel.selected)}
                >
                  Tambahkan
                </button>
              </div>
              {panel.members.length === 0 ? (
                <EmptyState>Belum ada bahaya pada {NAV_LABEL[kind]} ini.</EmptyState>
              ) : (
                <ul className="hse-modal-grid">
                  {panel.members.map((member) => (
                    <li key={str(member.id)} className="flex items-center justify-between gap-2">
                      <span>{str(member.name)}</span>
                      <button
                        type="button"
                        className="btn"
                        disabled={panel.busy}
                        onClick={() => void changeMember("remove", str(member.id))}
                      >
                        Lepas
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <footer className="hse-modal-footer">
              <div className="hse-modal-actions">
                <button type="button" className="btn" disabled={panel.busy} onClick={() => setPanel(null)}>
                  Tutup
                </button>
              </div>
            </footer>
          </div>
        </div>
      ) : null}

      {deleting ? (
        <div
          className="hse-modal-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget && !deletingBusy) setDeleting(null);
          }}
        >
          <div className="hse-modal-dialog" role="alertdialog" aria-modal="true" aria-label={actionLabel("deleteConfirm")}>
            <header className="hse-modal-header">
              <h2 className="hse-modal-title">{actionLabel("deleteConfirm")}</h2>
              <button
                type="button"
                className="hse-modal-close"
                aria-label="Tutup"
                disabled={deletingBusy}
                onClick={() => setDeleting(null)}
              >
                ×
              </button>
            </header>
            <div className="hse-modal-body">
              <p>{`${actionLabel("delete")} ${NAV_LABEL[kind]}`} “{str(deleting.name)}”? Tindakan ini tidak dapat dibatalkan.</p>
            </div>
            <footer className="hse-modal-footer">
              <div className="hse-modal-actions">
                <button type="button" className="btn" disabled={deletingBusy} onClick={() => setDeleting(null)}>
                  {actionLabel("close")}
                </button>
                <button type="button" className="btn" disabled={deletingBusy} onClick={() => void confirmDelete()}>
                  {deletingBusy ? "Menghapus…" : actionLabel("delete")}
                </button>
              </div>
            </footer>
          </div>
        </div>
      ) : null}

      <ToastCard toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
