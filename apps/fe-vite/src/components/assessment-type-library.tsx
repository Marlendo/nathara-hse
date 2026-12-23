/**
 * SA-HSE-0033 P7 — halaman nyata jenis penilaian (E3).
 *
 * Rute:
 *   /hazard-assessments/types      → mode "list"
 *   /hazard-assessments/types/new  → mode "new" (modal create langsung)
 *   /hazard-assessments/types/$id  → mode "detail" (modal edit + ringkasan)
 *
 * Satu komponen shared: tabel + filter lokal + modal create/edit shared +
 * konfirmasi hapus + toast + empty state, Bahasa Indonesia. Semua data lewat
 * same-origin `/v1/hazid-libraries/assessment-types`. Keputusan otorisasi
 * tetap 100% di BE. NOL dependency baru, NOL secret di bundle.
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
  termLabel,
  type DataTableColumn,
  type HseToastItem,
} from "./ui/shared";

type Row = Record<string, unknown>;
type ApiEnvelope<T> = { data?: T; error?: { code?: string; message?: string } };

const ENDPOINT = "/hazid-libraries/assessment-types";
const EMPTY = "—";

export type AssessmentTypeMode = "list" | "new" | "detail";

type Props = {
  title: string;
  description: string;
  back: string;
  nav: { label: string; href: string }[];
  mode?: AssessmentTypeMode;
  id?: string;
};

const STYLE_LABEL: Record<string, string> = {
  task_based: "Berbasis tugas",
  hazard_based: "Berbasis bahaya",
};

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
  return typeof error?.message === "string" && error.message.trim() ? error.message : fallback;
}

function flagValue(value: unknown): string {
  return value === false ? "false" : "true";
}

export function AssessmentTypeLibraryPage({
  title,
  description,
  back,
  nav,
  mode = "list",
  id,
}: Props) {
  const [rows, setRows] = useState<Row[]>([]);
  const [setOptions, setSetOptions] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [styleFilter, setStyleFilter] = useState("");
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
    const item: HseToastItem = { id: `astype-${toastId.current}`, kind: kindToast, text };
    setToasts((current) => [...current.slice(-2), item]);
  }

  function dismissToast(item: HseToastItem) {
    setToasts((current) =>
      current.filter((candidate) => (candidate.id ?? candidate.text) !== (item.id ?? item.text)),
    );
  }

  async function load() {
    setLoading(true);
    const result = await apiFetch<ApiEnvelope<{ data?: Row[] }>>(`${ENDPOINT}?limit=200`);
    if (!result.ok) {
      pushToast("error", errorMessage(result.data, "Gagal memuat jenis penilaian."));
      setRows([]);
    } else {
      setRows(Array.isArray(result.data?.data) ? (result.data.data as Row[]) : []);
    }
    setLoading(false);
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let active = true;
    void apiFetch<ApiEnvelope<{ data?: Row[] }>>("/hazid-libraries/hazard-sets?limit=200").then(
      (result) => {
        if (!active || !result.ok) return;
        setSetOptions(Array.isArray(result.data?.data) ? (result.data.data as Row[]) : []);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const setNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const set of setOptions) map.set(str(set.id), str(set.name));
    return map;
  }, [setOptions]);

  const fields = useMemo<CreateField[]>(
    () => [
      { name: "name", label: "Nama jenis penilaian", required: true },
      {
        name: "style",
        label: "Alur penilaian",
        type: "select",
        options: [
          { value: "task_based", label: "Berbasis tugas" },
          { value: "hazard_based", label: "Berbasis bahaya" },
        ],
      },
      {
        name: "defaultHazardSetId",
        label: "Kumpulan bahaya bawaan",
        type: "select",
        options: [
          { value: "", label: "Tanpa kumpulan" },
          ...setOptions.map((set) => ({ value: str(set.id), label: str(set.name) })),
        ],
      },
      { name: "description", label: "Deskripsi", type: "textarea" },
      {
        name: "hasPPE",
        label: "Bagian APD",
        type: "select",
        options: [
          { value: "true", label: "Aktif" },
          { value: "false", label: "Tidak aktif" },
        ],
      },
      {
        name: "hasQuestions",
        label: "Bagian pertanyaan",
        type: "select",
        options: [
          { value: "true", label: "Aktif" },
          { value: "false", label: "Tidak aktif" },
        ],
      },
      {
        name: "hasRiskRatings",
        label: "Penilaian risiko sebelum/sesudah",
        type: "select",
        options: [
          { value: "true", label: "Aktif" },
          { value: "false", label: "Tidak aktif" },
        ],
      },
    ],
    [setOptions],
  );

  const columns = useMemo<DataTableColumn[]>(
    () => [
      { key: "name", label: "Nama" },
      { key: "style", label: "Alur" },
      { key: "defaultHazardSet", label: "Kumpulan bawaan" },
      { key: "flags", label: "Bagian" },
      { key: "createdAt", label: "Dibuat" },
      { key: "actions", label: "Aksi" },
    ],
    [],
  );

  const visible = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return rows.filter((row) => {
      if (styleFilter && str(row.style) !== styleFilter) return false;
      if (!needle) return true;
      return [row.name, row.description, STYLE_LABEL[str(row.style)]]
        .filter((value) => value !== null && value !== undefined)
        .join(" ")
        .toLocaleLowerCase()
        .includes(needle);
    });
  }, [rows, query, styleFilter]);

  const detailRow = useMemo(
    () => (mode === "detail" ? rows.find((row) => str(row.id) === str(id)) ?? null : null),
    [mode, rows, id],
  );

  function blankValues(): Record<string, string> {
    return {
      name: "",
      style: "task_based",
      defaultHazardSetId: "",
      description: "",
      hasPPE: "true",
      hasQuestions: "true",
      hasRiskRatings: "true",
    };
  }

  function valuesFrom(row: Row): Record<string, string> {
    return {
      name: optional(row.name),
      style: optional(row.style) || "task_based",
      defaultHazardSetId: optional(row.defaultHazardSetId),
      description: optional(row.description),
      hasPPE: flagValue(row.hasPPE),
      hasQuestions: flagValue(row.hasQuestions),
      hasRiskRatings: flagValue(row.hasRiskRatings),
    };
  }

  function openCreate() {
    setEditing(null);
    setValues(blankValues());
    setMessage("");
    setModalOpen(true);
  }

  function openEdit(row: Row) {
    setEditing(row);
    setValues(valuesFrom(row));
    setMessage("");
    setModalOpen(true);
  }

  // Rute /new dan /$id membuka modal dengan konteks yang benar (bukan stub).
  useEffect(() => {
    if (mode === "new") {
      openCreate();
      return;
    }
    if (mode !== "detail" || !id) return;
    let active = true;
    void apiFetch<ApiEnvelope<{ data?: Row }>>(`${ENDPOINT}/${id}`).then((result) => {
      if (!active) return;
      if (!result.ok || !result.data?.data) {
        pushToast("error", errorMessage(result.data, "Jenis penilaian tidak ditemukan."));
        return;
      }
      openEdit(result.data.data);
    });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, id]);

  function changeValue(name: string, value: string) {
    setValues((current) => ({ ...current, [name]: value }));
    setMessage("");
  }

  function bodyFromValues(): Record<string, unknown> | null {
    const name = values.name?.trim() ?? "";
    if (!name) {
      setMessage("Nama jenis penilaian wajib diisi.");
      return null;
    }
    const style = values.style === "hazard_based" ? "hazard_based" : "task_based";
    const setId = (values.defaultHazardSetId ?? "").trim();
    if (setId && !setNameById.has(setId)) {
      setMessage("Kumpulan bahaya tidak valid.");
      return null;
    }
    return {
      name,
      description: nullableValue(values.description ?? ""),
      style,
      hasPPE: (values.hasPPE ?? "true") === "true",
      hasQuestions: (values.hasQuestions ?? "true") === "true",
      hasRiskRatings: (values.hasRiskRatings ?? "true") === "true",
      defaultHazardSetId: setId || null,
    };
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = bodyFromValues();
    if (!body) return;
    setSaving(true);
    setMessage("");
    const path = editing ? `${ENDPOINT}/${str(editing.id)}` : ENDPOINT;
    const result = await apiFetch<ApiEnvelope<{ data?: Row }>>(path, {
      method: editing ? "PATCH" : "POST",
      body: JSON.stringify(body),
    });
    setSaving(false);
    if (!result.ok) {
      const text = errorMessage(result.data, "Gagal menyimpan jenis penilaian.");
      setMessage(text);
      pushToast("error", text);
      return;
    }
    setModalOpen(false);
    pushToast("success", editing ? "Jenis penilaian diperbarui." : "Jenis penilaian ditambahkan.");
    await load();
  }

  async function confirmDelete() {
    if (!deleting || deletingBusy) return;
    setDeletingBusy(true);
    const result = await apiFetch<ApiEnvelope<unknown>>(`${ENDPOINT}/${str(deleting.id)}`, {
      method: "DELETE",
    });
    setDeletingBusy(false);
    if (!result.ok) {
      pushToast("error", errorMessage(result.data, "Gagal menghapus jenis penilaian."));
      return;
    }
    setDeleting(null);
    pushToast("success", "Jenis penilaian dihapus.");
    await load();
  }

  function cell(row: Row): ReactNode[] {
    return [
      str(row.name),
      STYLE_LABEL[str(row.style)] ?? str(row.style),
      row.defaultHazardSetId ? setNameById.get(str(row.defaultHazardSetId)) ?? str(row.defaultHazardSetId) : "Tanpa kumpulan",
      [
        row.hasPPE === false ? null : "APD",
        row.hasQuestions === false ? null : "Pertanyaan",
        row.hasRiskRatings === false ? null : "Risiko",
      ]
        .filter(Boolean)
        .join(", ") || "Tidak ada",
      str(row.createdAt),
      actions(row),
    ];
  }

  function actions(row: Row): ReactNode {
    return (
      <ButtonGroup>
        <button type="button" className="btn" onClick={() => openEdit(row)}>{actionLabel("edit")}</button>
        <button type="button" className="btn" onClick={() => setDeleting(row)}>{actionLabel("delete")}</button>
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
      {mode === "detail" ? (
        <section className="card space-y-2">
          <h2 className="text-lg font-semibold">Ringkasan jenis penilaian</h2>
          {loading ? (
            <p className="muted">Memuat data…</p>
          ) : detailRow ? (
            <dl className="grid gap-2 text-sm">
              <div><dt className="muted">Nama</dt><dd>{str(detailRow.name)}</dd></div>
              <div><dt className="muted">Alur</dt><dd>{STYLE_LABEL[str(detailRow.style)] ?? str(detailRow.style)}</dd></div>
              <div>
                <dt className="muted">Kumpulan bawaan</dt>
                <dd>{detailRow.defaultHazardSetId ? setNameById.get(str(detailRow.defaultHazardSetId)) ?? str(detailRow.defaultHazardSetId) : "Tanpa kumpulan"}</dd>
              </div>
              <div><dt className="muted">Deskripsi</dt><dd>{str(detailRow.description)}</dd></div>
              <div>
                <dt className="muted">Bagian aktif</dt>
                <dd>
                  {[
                    detailRow.hasPPE === false ? null : "APD",
                    detailRow.hasQuestions === false ? null : "Pertanyaan",
                    detailRow.hasRiskRatings === false ? null : "Risiko",
                  ].filter(Boolean).join(", ") || "Tidak ada"}
                </dd>
              </div>
            </dl>
          ) : (
            <p className="muted">Jenis penilaian tidak ditemukan.</p>
          )}
        </section>
      ) : null}
      <section className="card space-y-4">
        <FilterBar ariaLabel="Filter jenis penilaian">
          <label className="inline-flex items-center gap-2 text-sm" htmlFor="astype-q">
            <span className="muted">{actionLabel("search")}</span>
            <input
              id="astype-q"
              className="rounded-md border px-3 py-2 text-sm"
              value={query}
              maxLength={200}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Nama atau deskripsi"
            />
          </label>
          <label className="inline-flex items-center gap-2 text-sm" htmlFor="astype-style">
            <span className="muted">Alur</span>
            <select
              id="astype-style"
              className="rounded-md border px-3 py-2 text-sm"
              value={styleFilter}
              onChange={(event) => setStyleFilter(event.target.value)}
            >
              <option value="">Semua alur</option>
              <option value="task_based">Berbasis tugas</option>
              <option value="hazard_based">Berbasis bahaya</option>
            </select>
          </label>
          <button type="button" className="btn" onClick={openCreate}>Jenis baru</button>
        </FilterBar>

        {loading ? (
          <EmptyState>Memuat data…</EmptyState>
        ) : visible.length === 0 ? (
          <EmptyState>
            {rows.length === 0
              ? "Belum ada jenis penilaian."
              : "Tidak ada jenis penilaian yang cocok dengan filter."}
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
          title={editing ? `${actionLabel("edit")} ${termLabel("assessmentType")}` : `${actionLabel("create")} ${termLabel("assessmentType")}`}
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
              <p>{`${actionLabel("delete")} ${termLabel("assessmentType")}`} “{str(deleting.name)}”? Tindakan ini tidak dapat dibatalkan.</p>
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
