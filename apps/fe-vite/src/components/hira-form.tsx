/**
 * SA-HSE-0033 P2 — form pengajuan HIRA non-admin, SATU sumber seperti
 * `incident-form.tsx`: modal + field + validasi + body kirim. Field wajib
 * `jobScope` & `occurredAt` (D33-4 A); `locationOnSite` & `assessmentTypeId`
 * opsional. `reference`/owner/state selalu server — FE tidak pernah mengirim.
 * NOL dependency baru, NOL inline style; shell a11y `hse-modal-*` identik.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { apiFetch } from "../lib/api";
import { FormField, actionLabel, fieldLabelId, termLabel } from "./ui/shared";

export const HIRA_JOB_SCOPE_MAX = 5000;
const LOCATION_MAX = 500;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const inputClass = "w-full rounded-md border px-3 py-2";

export type HiraFormValues = {
  jobScope: string;
  occurredAt: string;
  locationOnSite: string;
  assessmentTypeId: string;
};

/** Nilai default `datetime-local` = sekarang (waktu lokal browser). */
function nowLocalInput(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function emptyHiraForm(): HiraFormValues {
  return { jobScope: "", occurredAt: nowLocalInput(), locationOnSite: "", assessmentTypeId: "" };
}

/** Validasi FE identik dengan batas body server; pesan Bahasa Indonesia. */
export function hiraFormIssue(values: HiraFormValues): string | null {
  if (!values.jobScope.trim() || !values.occurredAt) {
    return `${fieldLabelId("jobScope")} dan ${fieldLabelId("occurredAt").toLowerCase()} wajib diisi.`;
  }
  if (values.jobScope.trim().length > HIRA_JOB_SCOPE_MAX) {
    return `${fieldLabelId("jobScope")} maksimal ${HIRA_JOB_SCOPE_MAX} karakter.`;
  }
  if (values.locationOnSite.trim().length > LOCATION_MAX) {
    return `${fieldLabelId("locationOnSite")} maksimal ${LOCATION_MAX} karakter.`;
  }
  if (values.assessmentTypeId.trim() && !UUID_RE.test(values.assessmentTypeId.trim())) {
    return "ID jenis penilaian harus berupa UUID. Kosongkan bila belum tersedia.";
  }
  return null;
}

/** Body kirim — TANPA field server-managed (reference/tenant/owner/state). */
export function hiraFormBody(values: HiraFormValues): Record<string, unknown> {
  return {
    jobScope: values.jobScope.trim(),
    occurredAt: new Date(values.occurredAt).toISOString(),
    locationOnSite: values.locationOnSite.trim() || null,
    assessmentTypeId: values.assessmentTypeId.trim() || null,
  };
}

/* ------------------------------ field form -------------------------------- */
export function HiraFormFields({
  values,
  onChange,
  disabled = false,
}: {
  values: HiraFormValues;
  onChange: (name: keyof HiraFormValues, value: string) => void;
  disabled?: boolean;
}) {
  // SA-0033 P7/P2b — daftar ringkas `/general/hira/types` (non-admin,
  // tenant-scoped). Tanpa opsi (mis. endpoint gagal) field tetap menerima
  // UUID manual seperti perilaku P2, sehingga tidak ada regresi.
  const [typeOptions, setTypeOptions] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => {
    let active = true;
    void apiFetch<{ data?: Array<{ id: string; name: string }> }>("/general/hira/types").then(
      (result) => {
        if (!active || !result.ok || !Array.isArray(result.data?.data)) return;
        setTypeOptions(
          result.data.data.filter(
            (item) => item && typeof item.id === "string" && typeof item.name === "string",
          ),
        );
      },
    );
    return () => {
      active = false;
    };
  }, []);
  return (
    <div className="space-y-3">
      <FormField label={`${fieldLabelId("jobScope")} *`}>
        <textarea className={inputClass} rows={5} maxLength={HIRA_JOB_SCOPE_MAX}
          value={values.jobScope} disabled={disabled} required
          placeholder="Jelaskan pekerjaan yang akan dinilai"
          onChange={(e) => onChange("jobScope", e.target.value)} />
      </FormField>
      <FormField label={`${fieldLabelId("occurredAt")} *`}>
        <input className={inputClass} type="datetime-local" value={values.occurredAt}
          disabled={disabled} required onChange={(e) => onChange("occurredAt", e.target.value)} />
      </FormField>
      <FormField label={fieldLabelId("locationOnSite")}>
        <input className={inputClass} value={values.locationOnSite} maxLength={LOCATION_MAX}
          disabled={disabled} placeholder="Opsional — mis. Area produksi A"
          onChange={(e) => onChange("locationOnSite", e.target.value)} />
      </FormField>
      <FormField label={termLabel("assessmentType")}
        hint="Opsional. Kosongkan bila belum tersedia; admin HSE dapat menentukannya kemudian.">
        {typeOptions.length > 0 ? (
          <select className={inputClass} value={values.assessmentTypeId}
            disabled={disabled}
            onChange={(e) => onChange("assessmentTypeId", e.target.value)}>
            <option value="">Tanpa jenis penilaian</option>
            {typeOptions.map((type) => (
              <option key={type.id} value={type.id}>{type.name}</option>
            ))}
          </select>
        ) : (
          <input className={inputClass} value={values.assessmentTypeId}
            disabled={disabled} placeholder="Opsional — ID jenis penilaian (UUID)"
            onChange={(e) => onChange("assessmentTypeId", e.target.value)} />
        )}
      </FormField>
    </div>
  );
}

/* ------------------------------- modal ------------------------------------ */
const FOCUSABLE = [
  "button:not([disabled])",
  "[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

/** Shell modal pengajuan (pola `IncidentFormModal`: fokus, trap Tab, Esc). */
export function HiraFormModal({
  open,
  title,
  values,
  onChange,
  onSubmit,
  onClose,
  saving,
  submitLabel = actionLabel("submitHira"),
  submittingLabel = "Mengirim…",
  submitDisabled = false,
  message,
  triggerRef,
}: {
  open: boolean;
  title: string;
  values: HiraFormValues;
  onChange: (name: keyof HiraFormValues, value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onClose: () => void;
  saving: boolean;
  submitLabel?: string;
  submittingLabel?: string;
  submitDisabled?: boolean;
  message?: ReactNode;
  triggerRef?: { current: HTMLElement | null };
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const savingRef = useRef(saving);
  savingRef.current = saving;
  const triggerRefCurrent = triggerRef;

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    document.body.classList.add("hse-modal-open");
    const focusableItems = () =>
      Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    const items = focusableItems();
    const initial =
      items.find(
        (el) =>
          el instanceof HTMLInputElement ||
          el instanceof HTMLSelectElement ||
          el instanceof HTMLTextAreaElement,
      ) ?? items[0];
    initial?.focus();

    function requestClose() {
      if (savingRef.current) return;
      onCloseRef.current();
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        requestClose();
        return;
      }
      if (event.key !== "Tab") return;
      const visible = focusableItems();
      if (visible.length === 0) return;
      const first = visible[0];
      const last = visible[visible.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      const outside = !dialogRef.current?.contains(active);
      if (event.shiftKey && (active === first || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || outside)) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.classList.remove("hse-modal-open");
      (triggerRefCurrent?.current ?? previouslyFocused)?.focus?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;
  const requestClose = () => {
    if (saving) return;
    onClose();
  };
  return (
    <div className="hse-modal-backdrop" onClick={(event) => {
      if (event.target === event.currentTarget) requestClose();
    }}>
      <div ref={dialogRef} className="hse-modal-dialog" role="dialog" aria-modal="true"
        aria-labelledby={titleId}>
        <header className="hse-modal-header">
          <h2 id={titleId} className="hse-modal-title">{title}</h2>
          <button type="button" className="hse-modal-close" aria-label="Tutup"
            disabled={saving} onClick={requestClose}>×</button>
        </header>
        <form className="hse-modal-form" onSubmit={onSubmit}>
          <div className="hse-modal-body">
            <HiraFormFields values={values} onChange={onChange} disabled={saving} />
          </div>
          <footer className="hse-modal-footer">
            {message ? <p role="status" className="hse-modal-message">{message}</p> : null}
            <div className="hse-modal-actions">
              <button type="button" className="btn hse-modal-btn-cancel"
                disabled={saving} onClick={requestClose}>{actionLabel("close")}</button>
              <button type="submit" className="btn hse-modal-btn-save"
                disabled={saving || submitDisabled}>
                {saving ? submittingLabel : submitLabel}
              </button>
            </div>
          </footer>
        </form>
      </div>
    </div>
  );
}
