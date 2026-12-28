/**
 * SA-HSE-0033 P9 — halaman Audit Log (A1; `admin.audit.read` diverifikasi BE).
 *
 * Proyeksi manusiawi dari BE: `actorName`, `entityLabel`, `actionLabel`,
 * `summaryId`, `detailId` (Bahasa Indonesia). FE TIDAK pernah menerima atau
 * merender UUID/actorUserId/entityId, IP/User-Agent, maupun before/after;
 * fallback amal untuk BE lama memakai kamus label & menyembunyikan nilai mentah.
 * Guard sejati 100% di BE Hono. NOL dependency baru, NOL secret di bundle.
 */
import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import { ExportLinks } from "./batch2-b26";
import {
  AUDIT_ACTION_FILTER_OPTIONS,
  AUDIT_ENTITY_FILTER_OPTIONS,
  actionLabel,
  auditActionLabel,
  auditEntityLabel,
} from "./ui/labels";
import {
  ButtonGroup,
  DataTable,
  EmptyState,
  FilterBar,
  FormField,
  PageHeader,
  Pagination as SharedPagination,
  ToastCard,
  type HseToastItem,
} from "./ui/shared";

type AuditRow = {
  occurredAt: string | null;
  entityType: string;
  entityLabel: string;
  action: string;
  actionLabel: string;
  actorName: string;
  summaryId: string;
  detailId: string;
};

type AuditList = {
  data: AuditRow[];
  total: number;
  limit: number;
  offset: number;
  from: string;
  to: string;
};

const PAGE_SIZE = 25;
const EMPTY = "—";
const UNKNOWN_ACTOR = "Tidak diketahui";
const DAY_MS = 86_400_000;
const inputClass = "w-full rounded-md border px-3 py-2 bg-transparent";

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function defaultFrom(): string {
  return isoDay(new Date(Date.now() - 30 * DAY_MS));
}

function str(value: unknown): string {
  return value === null || value === undefined || value === "" ? EMPTY : String(value);
}

function dateLabel(value: unknown): string {
  if (!value) return EMPTY;
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" }).format(date);
}

/**
 * Normalisasi baris respons: BE baru mengirim field manusiawi; bila BE lama
 * hanya mengirim kunci/actorUserId/summary mentah, jangan pernah tampilkan
 * UUID atau teks Inggris — pakai kamus + ringkasan generik Indonesia.
 */
function projectRow(raw: unknown): AuditRow {
  const row = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const entityLabel = typeof row.entityLabel === "string" && row.entityLabel
    ? row.entityLabel
    : auditEntityLabel(row.entityType);
  const actionLabel = typeof row.actionLabel === "string" && row.actionLabel
    ? row.actionLabel
    : auditActionLabel(row.action);
  return {
    occurredAt: typeof row.occurredAt === "string" ? row.occurredAt : null,
    entityType: typeof row.entityType === "string" ? row.entityType : "",
    entityLabel,
    action: typeof row.action === "string" ? row.action : "",
    actionLabel,
    actorName: typeof row.actorName === "string" && row.actorName ? row.actorName : UNKNOWN_ACTOR,
    summaryId:
      typeof row.summaryId === "string" && row.summaryId
        ? row.summaryId
        : `${actionLabel} ${entityLabel}`.trim(),
    detailId: typeof row.detailId === "string" ? row.detailId : EMPTY,
  };
}

/** Terjemahan status auth — sama seperti halaman admin lain (A1). */
function redirectByStatus(status: number): boolean {
  if (status === 401) {
    const next = window.location.pathname + window.location.search;
    window.location.href = `/login?next=${encodeURIComponent(next)}`;
    return true;
  }
  if (status === 403) {
    window.location.href = "/403";
    return true;
  }
  if (status === 503) {
    window.location.href = "/maintenance";
    return true;
  }
  return false;
}

function messageOf(result: { data: unknown; status: number }, fallback: string): string {
  const data = result.data as { error?: { message?: string } } | null;
  return data?.error?.message ?? fallback;
}

function buildQuery(
  applied: { from: string; to: string; entityType: string; action: string },
  limit: number,
  offset: number,
): string {
  const params = new URLSearchParams({
    from: applied.from,
    to: applied.to,
    limit: String(limit),
    offset: String(offset),
  });
  if (applied.entityType) params.set("entityType", applied.entityType);
  if (applied.action) params.set("action", applied.action);
  return params.toString();
}

export function AuditLogPage() {
  // label form "Dari" → from, "Sampai" → to; state awal = 30 hari terakhir.
  const [fromInput, setFromInput] = useState(defaultFrom);
  const [toInput, setToInput] = useState(() => isoDay(new Date()));
  const [applied, setApplied] = useState(() => ({
    from: defaultFrom(),
    to: isoDay(new Date()),
    entityType: "",
    action: "",
  }));
  const [entityInput, setEntityInput] = useState("");
  const [actionInput, setActionInput] = useState("");
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [pageError, setPageError] = useState<string | null>(null);
  const [toast, setToast] = useState<HseToastItem | null>(null);

  const reload = useCallback(async () => {
    const query = buildQuery(applied, PAGE_SIZE, offset);
    const result = await apiFetch<AuditList>(`/audit-log?${query}`);
    if (redirectByStatus(result.status)) return;
    if (!result.ok) {
      const text = messageOf(result, "Gagal memuat log audit.");
      setPageError(text);
      setToast({ kind: "error", text });
      setRows([]);
      setTotal(0);
      return;
    }
    setPageError(null);
    setRows((result.data?.data ?? []).map(projectRow));
    setTotal(result.data?.total ?? 0);
  }, [applied, offset]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const applyFilters = (event: React.FormEvent) => {
    event.preventDefault();
    setApplied({
      from: fromInput || defaultFrom(),
      to: toInput || isoDay(new Date()),
      entityType: entityInput.trim().slice(0, 120),
      action: actionInput.trim().slice(0, 120),
    });
    setOffset(0);
  };

  const resetFilters = () => {
    const today = isoDay(new Date());
    const previous = defaultFrom();
    setFromInput(previous);
    setToInput(today);
    setEntityInput("");
    setActionInput("");
    setApplied({ from: previous, to: today, entityType: "", action: "" });
    setOffset(0);
  };

  const csvQuery = buildQuery(applied, PAGE_SIZE, 0);
  const csvHref = `/audit-log/export.csv?${csvQuery}`;

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader
        title="Audit log"
        description="Riwayat aksi HSE dengan nama pengguna dan keterangan Bahasa Indonesia. Sesuai kebijakan privasi, ekspor ini TIDAK memuat ID/UUID, alamat IP, User-Agent, atau isi perubahan mentah."
        actions={<ExportLinks items={[{ label: `${actionLabel("download")} CSV`, href: csvHref }]} label="Ekspor audit" />}
      />

      <ToastCard toast={toast} />

      <section className="card space-y-3">
        <FilterBar onSubmit={applyFilters} ariaLabel="Filter audit log">
          <FormField label="Dari">
            <input
              type="date"
              className={inputClass}
              value={fromInput}
              max={toInput || undefined}
              onChange={(event) => setFromInput(event.target.value)}
            />
          </FormField>
          <FormField label="Sampai">
            <input
              type="date"
              className={inputClass}
              value={toInput}
              min={fromInput || undefined}
              onChange={(event) => setToInput(event.target.value)}
            />
          </FormField>
          <FormField label="Jenis entitas">
            <select
              className={inputClass}
              value={entityInput}
              onChange={(event) => setEntityInput(event.target.value)}
            >
              <option value="">Semua entitas</option>
              {AUDIT_ENTITY_FILTER_OPTIONS.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </FormField>
          <FormField label="Aksi">
            <select
              className={inputClass}
              value={actionInput}
              onChange={(event) => setActionInput(event.target.value)}
            >
              <option value="">Semua aksi</option>
              {AUDIT_ACTION_FILTER_OPTIONS.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </FormField>
          <ButtonGroup>
            <button type="submit" className="btn">
              Terapkan
            </button>
            <button type="button" className="btn" onClick={resetFilters}>
              Reset
            </button>
          </ButtonGroup>
        </FilterBar>

        {rows === null ? (
          <EmptyState>Memuat…</EmptyState>
        ) : pageError ? (
          <div className="space-y-2">
            <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-300">
              {pageError}
            </p>
            <button type="button" className="btn" onClick={() => void reload()}>
              Coba lagi
            </button>
          </div>
        ) : rows.length === 0 ? (
          <EmptyState>Tidak ada entri audit pada rentang/filter ini.</EmptyState>
        ) : (
          <>
            <DataTable
              columns={[
                { key: "occurredAt", label: "Waktu" },
                { key: "entityLabel", label: "Entitas" },
                { key: "actionLabel", label: "Aksi" },
                { key: "actorName", label: "Pengguna" },
                { key: "summaryId", label: "Ringkasan" },
                { key: "detailId", label: "Detail" },
              ]}
            >
              {rows.map((row, index) => (
                <tr key={`${row.occurredAt ?? "t"}-${index}`}>
                  <td>{dateLabel(row.occurredAt)}</td>
                  <td className="font-medium">{str(row.entityLabel)}</td>
                  <td>{str(row.actionLabel)}</td>
                  <td>{str(row.actorName)}</td>
                  <td>{str(row.summaryId)}</td>
                  <td>{str(row.detailId)}</td>
                </tr>
              ))}
            </DataTable>
            <SharedPagination
              pageLabel={total === 0 ? "0" : `${offset + 1}–${Math.min(offset + PAGE_SIZE, total)} dari ${total}`}
              prevDisabled={offset <= 0}
              nextDisabled={offset + PAGE_SIZE >= total}
              onPrev={() => setOffset((value) => Math.max(0, value - PAGE_SIZE))}
              onNext={() => setOffset((value) => value + PAGE_SIZE)}
            />
          </>
        )}
      </section>
    </div>
  );
}
