/**
 * SA-HSE-0033 P9 — halaman Audit Log (A1; `admin.audit.read` diverifikasi BE).
 *
 * Tabel shared + filter lokal (tanggal/entity/action) + pagination 25/halaman
 * + tombol Unduh CSV same-origin. BE yang melakukan redaksi D33-14: tidak ada
 * IP/User-Agent/before/after di response maupun CSV — FE tidak pernah
 * menerimanya. Guard sejati 100% di BE Hono; FE hanya menerjemahkan status.
 * NOL dependency baru, NOL secret di bundle.
 */
import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import { ExportLinks } from "./batch2-b26";
import {
  actionLabel,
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
  entityId: string | null;
  action: string;
  actorUserId: string | null;
  summary: string | null;
  metadata: Record<string, string | number | boolean | null>;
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
const DAY_MS = 86_400_000;
const inputClass = "w-full rounded-md border px-3 py-2";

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

function metadataLabel(metadata: AuditRow["metadata"]): string {
  const entries = Object.keys(metadata ?? {})
    .sort()
    .map((key) => `${key}=${str(metadata[key])}`);
  return entries.length === 0 ? EMPTY : entries.join(", ");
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
    setRows(result.data?.data ?? []);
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
        description="Riwayat aksi HSE. Sesuai kebijakan privasi, ekspor ini TIDAK memuat alamat IP, User-Agent, atau isi perubahan mentah."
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
            <input
              type="text"
              className={inputClass}
              value={entityInput}
              maxLength={120}
              placeholder="mis. hazard_assessment"
              onChange={(event) => setEntityInput(event.target.value)}
            />
          </FormField>
          <FormField label="Aksi">
            <input
              type="text"
              className={inputClass}
              value={actionInput}
              maxLength={120}
              placeholder="mis. review"
              onChange={(event) => setActionInput(event.target.value)}
            />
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
                { key: "entityType", label: "Entitas" },
                { key: "action", label: "Aksi" },
                { key: "actorUserId", label: "Pengguna" },
                { key: "summary", label: "Ringkasan" },
                { key: "metadata", label: "Detail" },
              ]}
            >
              {rows.map((row, index) => (
                <tr key={`${row.occurredAt ?? "t"}-${row.entityId ?? "e"}-${index}`}>
                  <td>{dateLabel(row.occurredAt)}</td>
                  <td className="font-medium">{str(row.entityType)}</td>
                  <td>{str(row.action)}</td>
                  <td>{str(row.actorUserId)}</td>
                  <td>{str(row.summary)}</td>
                  <td>{metadataLabel(row.metadata)}</td>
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
