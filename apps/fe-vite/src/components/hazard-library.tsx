/**
 * SA-HSE-0033 P5 — halaman nyata pustaka bahaya & jenis bahaya (E1).
 *
 * Satu komponen shared dipakai dua rute:
 *   /hazard-assessments/hazards      → kind "hazards"
 *   /hazard-assessments/hazards/types → kind "hazard-types"
 *
 * Tabel + filter state lokal + modal create/edit shared + konfirmasi hapus +
 * toast + empty state. Bahasa Indonesia. Semua data lewat same-origin
 * `/v1/hazid-libraries/*`; KEPUTUSAN otorisasi tetap 100% di BE (FE hanya
 * menyajikan form). NOL dependency baru, NOL next/*, NOL secret di bundle.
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

export type HazardLibraryKind = "hazards" | "hazard-types";

type Props = {
  kind: HazardLibraryKind;
  title: string;
  description: string;
  back: string;
  nav: { label: string; href: string }[];
};

type ApiEnvelope<T> = { data?: T; error?: { code?: string; message?: string } };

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

function errorMessage(data: unknown, fallback: string): string {
  const error = (data as { error?: { message?: unknown } } | null)?.error;
  return typeof error?.message === "string" && error.message.trim()
    ? error.message
    : fallback;
}

const NAV_LABEL: Record<HazardLibraryKind, string> = {
  hazards: "bahaya",
  "hazard-types": "jenis bahaya",
};

export function HazardLibraryPage({ kind, title, description, back, nav }: Props) {
  const endpoint = `/hazid-libraries/${kind}`;
  const isTypes = kind === "hazard-types";

  const [rows, setRows] = useState<Row[]>([]);
  const [typeOptions, setTypeOptions] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [toasts, setToasts] = useState<HseToastItem[]>([]);
  const toastId = useRef(0);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Row | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const [deleting, setDeleting] = useState<Row | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  function pushToast(kindToast: "success" | "error", text: string) {
    toastId.current += 1;
    const item: HseToastItem = { id: `hazlib-${toastId.current}`, kind: kindToast, text };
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

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  useEffect(() => {
    if (isTypes) return;
    let active = true;
    void apiFetch<ApiEnvelope<{ data?: Row[] }>>("/hazid-libraries/hazard-types?limit=200").then(
      (result) => {
        if (!active || !result.ok) return;
        setTypeOptions(Array.isArray(result.data?.data) ? (result.data.data as Row[]) : []);
      },
    );
    return () => {
      active = false;
    };
  }, [isTypes]);

  const typeNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const type of typeOptions) map.set(str(type.id), str(type.name));
    return map;
  }, [typeOptions]);

  const fields = useMemo<CreateField[]>(() => {
    if (isTypes) {
      return [
        { name: "name", label: "Nama jenis", required: true },
        { name: "color", label: "Warna (#rrggbb)" },
        { name: "iconKey", label: "Kunci ikon" },
        { name: "description", label: "Deskripsi", type: "textarea" },
      ];
    }
    return [
      { name: "name", label: "Nama bahaya", required: true },
      {
        name: "hazardTypeId",
        label: "Jenis bahaya",
        type: "select",
        options: [
          { value: "", label: "Tanpa jenis" },
          ...typeOptions.map((type) => ({ value: str(type.id), label: str(type.name) })),
        ],
      },
      { name: "standardControls", label: "Pengendalian standar", type: "textarea" },
      { name: "risks", label: "Risiko", type: "textarea" },
      { name: "description", label: "Deskripsi", type: "textarea" },
    ];
  }, [isTypes, typeOptions]);

  const columns = useMemo<DataTableColumn[]>(
    () =>
      isTypes
        ? [
            { key: "name", label: "Nama" },
            { key: "description", label: "Deskripsi" },
            { key: "color", label: "Warna" },
            { key: "createdAt", label: "Dibuat" },
            { key: "actions", label: "Aksi" },
          ]
        : [
            { key: "name", label: "Nama" },
            { key: "type", label: "Jenis" },
            { key: "controls", label: "Pengendalian standar" },
            { key: "createdAt", label: "Dibuat" },
            { key: "actions", label: "Aksi" },
          ],
    [isTypes],
  );

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return rows.filter((row) => {
      if (typeFilter && str(row.hazardTypeId) !== typeFilter) return false;
      if (!needle) return true;
      const haystack = [row.name, row.description, row.standardControls, row.risks]
        .filter((value) => value !== null && value !== undefined)
        .join(" ")
        .toLocaleLowerCase();
      return haystack.includes(needle);
    });
  }, [rows, query, typeFilter]);

  function openCreate() {
    setEditing(null);
    setValues(isTypes ? { name: "", color: "#64748b", iconKey: "", description: "" } : {
      name: "",
      hazardTypeId: "",
      standardControls: "",
      risks: "",
      description: "",
    });
    setMessage("");
    setModalOpen(true);
  }

  function openEdit(row: Row) {
    setEditing(row);
    setValues(
      isTypes
        ? {
            name: optional(row.name),
            color: optional(row.color),
            iconKey: optional(row.iconKey),
            description: optional(row.description),
          }
        : {
            name: optional(row.name),
            hazardTypeId: optional(row.hazardTypeId),
            standardControls: optional(row.standardControls),
            risks: optional(row.risks),
            description: optional(row.description),
          },
    );
    setMessage("");
    setModalOpen(true);
  }

  function changeValue(name: string, value: string) {
    setValues((current) => ({ ...current, [name]: value }));
    setMessage("");
  }

  function bodyFromValues(): Record<string, unknown> | null {
    const name = values.name?.trim() ?? "";
    if (!name) {
      setMessage("Nama wajib diisi.");
      return null;
    }
    if (isTypes) {
      const color = (values.color ?? "").trim();
      if (color && !/^#[0-9a-fA-F]{6}$/.test(color)) {
        setMessage("Warna harus berupa kode heksadesimal (#rrggbb).");
        return null;
      }
      return {
        name,
        color: color || "#64748b",
        iconKey: nullableValue(values.iconKey ?? ""),
        description: nullableValue(values.description ?? ""),
      };
    }
    if (values.hazardTypeId && !typeNameById.has(values.hazardTypeId)) {
      setMessage("Jenis bahaya tidak valid.");
      return null;
    }
    return {
      name,
      hazardTypeId: nullableValue(values.hazardTypeId ?? ""),
      standardControls: nullableValue(values.standardControls ?? ""),
      risks: nullableValue(values.risks ?? ""),
      description: nullableValue(values.description ?? ""),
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

  function cell(row: Row): ReactNode[] {
    if (isTypes) {
      return [
        str(row.name),
        str(row.description),
        <span className="hse-badge" key="color">{str(row.color)}</span>,
        str(row.createdAt),
        actions(row),
      ];
    }
    return [
      str(row.name),
      typeNameById.get(str(row.hazardTypeId)) ?? "Tanpa jenis",
      str(row.standardControls),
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
        <button type="button" className="btn" onClick={() => setDeleting(row)}>
          {actionLabel("delete")}
        </button>
      </ButtonGroup>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={title}
        description={description}
        actions={<Link to={back as never} className="btn">{actionLabel("back")}</Link>}
      />
      <SubNav items={nav} />
      <section className="card space-y-4">
        <FilterBar ariaLabel="Filter pustaka bahaya">
          <label className="inline-flex items-center gap-2 text-sm" htmlFor="hazlib-q">
            <span className="muted">{actionLabel("search")}</span>
            <input
              id="hazlib-q"
              className="rounded-md border px-3 py-2 text-sm"
              value={query}
              maxLength={200}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Nama atau deskripsi"
            />
          </label>
          {!isTypes ? (
            <label className="inline-flex items-center gap-2 text-sm" htmlFor="hazlib-type">
              <span className="muted">Jenis</span>
              <select
                id="hazlib-type"
                className="rounded-md border px-3 py-2 text-sm"
                value={typeFilter}
                onChange={(event) => setTypeFilter(event.target.value)}
              >
                <option value="">Semua jenis</option>
                {typeOptions.map((type) => (
                  <option key={str(type.id)} value={str(type.id)}>{str(type.name)}</option>
                ))}
              </select>
            </label>
          ) : null}
          <button type="button" className="btn" onClick={openCreate}>
            {isTypes ? "Jenis baru" : "Bahaya baru"}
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
