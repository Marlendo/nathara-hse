/**
 * Form insiden SATU sumber — dipakai modal admin (/incidents, "Mulai insiden")
 * DAN modal non-admin (/workspace, "Lapor insiden"). SA-HSE-0027 P1-ADM-1 /
 * P1-NA-2: field lengkap + validasi identik; `reference` tetap dihasilkan
 * server (FE tidak pernah mengarangnya). NOL dependency baru, NOL inline style.
 *
 * Komponen ini MURNI tampilan + turunan nilai: endpoint, guard, dan logika
 * submit tetap milik halaman pemanggil. Shell modal memakai kelas `hse-modal-*`
 * yang sudah ada, pola a11y sama dengan admin-org.tsx (fokus awal ke field
 * pertama, trap Tab, Esc/backdrop tutup, scroll lock, fokus balik ke pemicu).
 */
import {
  useEffect,
  useId,
  useRef,
  type FormEvent,
  type ReactNode,
} from "react";
import { FormField, actionLabel, fieldLabelId, termLabel } from "./ui/shared";

/* ------------------------------ label ID ---------------------------------- */
export const INCIDENT_TYPES: Record<string, string> = {
  injury: "Cedera",
  illness: "Penyakit akibat kerja",
  near_miss: "Nyaris celaka",
  property_damage: "Kerusakan properti",
  environmental: "Lingkungan",
  security: "Keamanan",
  other: "Lainnya",
};
export const INCIDENT_SEVERITIES: Record<string, string> = {
  first_aid_only: "Pertolongan pertama saja",
  medical_aid: "Bantuan medis",
  lost_time: "Hilang waktu kerja",
  fatality: "Kematian",
  no_injury: "Tidak ada cedera",
};

/**
 * Tampilan tanggal/waktu insiden (display-only): ISO mentah → locale Indonesia.
 * Nilai asli tetap dipakai untuk query/body; `Asia/Jakarta` membuat hasil
 * determinan (01:59Z → "17 Des 2026, 08.59").
 */
export function formatIncidentDateTime(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Jakarta",
  }).format(date);
}

/** Tampilan kolom `date` (tanpa waktu) → locale Indonesia; kosong → "—". */
export function formatIncidentDate(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const date = new Date(`${text}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) return text;
    return new Intl.DateTimeFormat("id-ID", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    }).format(date);
  }
  const date = value instanceof Date ? value : new Date(text);
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  }).format(date);
}

/**
 * Label orang dari pasangan field `{nameField, emailField}` yang di-enrich BE.
 * Tanpa id → `emptyText`; id ada tetapi nama/email tak ter-resolve → "Tidak tercatat".
 */
export function tenantUserLabel(
  row: Record<string, unknown>,
  idField: string,
  nameField: string,
  emailField: string,
  emptyText: string,
): string {
  const name = typeof row[nameField] === "string" ? row[nameField].trim() : "";
  const email = typeof row[emailField] === "string" ? row[emailField].trim() : "";
  if (name && email) return `${name} — ${email}`;
  if (name || email) return name || email;
  const id = row[idField];
  return id === null || id === undefined || id === "" ? emptyText : "Tidak tercatat";
}

/**
 * Label card "Dilaporkan oleh". Fallback diputus di FE: tanpa
 * `reportedByTenantUserId` (dibuat admin A1) → "Admin HSE"; id ada tetapi
 * nama/email tak bisa di-resolve → "Tidak tercatat".
 */
export function incidentReporterLabel(row: Record<string, unknown>): string {
  return tenantUserLabel(
    row,
    "reportedByTenantUserId",
    "reportedByName",
    "reportedByEmail",
    "Admin HSE",
  );
}

export const INCIDENT_TITLE_MAX = 240;
const DESCRIPTION_MAX = 5000;
const LOCATION_MAX = 500;
const inputClass = "w-full rounded-md border px-3 py-2";

export type IncidentFormValues = {
  type: string;
  severity: string;
  title: string;
  occurredAt: string;
  location: string;
  description: string;
};

/** Nilai default `datetime-local` = sekarang (waktu lokal browser). */
function nowLocalInput(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function emptyIncidentForm(): IncidentFormValues {
  return {
    type: "injury",
    severity: "first_aid_only",
    title: "",
    occurredAt: nowLocalInput(),
    location: "",
    description: "",
  };
}

/** Validasi FE identik di admin + workspace; pesan Bahasa Indonesia. */
export function incidentFormIssue(values: IncidentFormValues): string | null {
  if (!values.title.trim() || !values.occurredAt || !values.type || !values.severity) {
    return `${termLabel("incidentType")}, ${fieldLabelId("severity").toLowerCase()}, ${fieldLabelId("title").toLowerCase()}, dan ${fieldLabelId("occurredAt").toLowerCase()} wajib diisi.`;
  }
  if (values.title.trim().length > INCIDENT_TITLE_MAX) {
    return `Judul maksimal ${INCIDENT_TITLE_MAX} karakter.`;
  }
  return null;
}

/**
 * Body kirim — field wajib DB lengkap (type/severity/title/occurredAt) plus
 * opsional location/description. TANPA `reference`: server yang mengisi.
 */
export function incidentFormBody(values: IncidentFormValues): Record<string, unknown> {
  return {
    type: values.type,
    severity: values.severity,
    title: values.title.trim(),
    occurredAt: new Date(values.occurredAt).toISOString(),
    location: values.location.trim() || null,
    description: values.description.trim() || null,
  };
}

/* ------------------------------ field form -------------------------------- */
export function IncidentFormFields({
  values,
  onChange,
  disabled = false,
}: {
  values: IncidentFormValues;
  onChange: (name: keyof IncidentFormValues, value: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-3">
      <FormField label={`${termLabel("incidentType")} *`}>
        <select className={inputClass} value={values.type} disabled={disabled} required
          onChange={(e) => onChange("type", e.target.value)}>
          {Object.entries(INCIDENT_TYPES).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </FormField>
      <FormField label={`${fieldLabelId("severity")} *`}>
        <select className={inputClass} value={values.severity} disabled={disabled} required
          onChange={(e) => onChange("severity", e.target.value)}>
          {Object.entries(INCIDENT_SEVERITIES).map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </FormField>
      <FormField label={`${fieldLabelId("title")} *`}>
        <input className={inputClass} value={values.title} maxLength={INCIDENT_TITLE_MAX}
          disabled={disabled} required placeholder="Judul singkat kejadian"
          onChange={(e) => onChange("title", e.target.value)} />
      </FormField>
      <FormField label={`${fieldLabelId("occurredAt")} *`}>
        <input className={inputClass} type="datetime-local" value={values.occurredAt}
          disabled={disabled} required onChange={(e) => onChange("occurredAt", e.target.value)} />
      </FormField>
      <FormField label={fieldLabelId("location")}>
        <input className={inputClass} value={values.location} maxLength={LOCATION_MAX}
          disabled={disabled} placeholder="Lokasi kejadian"
          onChange={(e) => onChange("location", e.target.value)} />
      </FormField>
      <FormField label={fieldLabelId("description")}>
        <textarea className={inputClass} rows={4} maxLength={DESCRIPTION_MAX}
          value={values.description} disabled={disabled}
          placeholder="Ceritakan kejadian secara singkat"
          onChange={(e) => onChange("description", e.target.value)} />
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

/**
 * Shell modal insiden: SATU markup dialog untuk admin + workspace. `message`
 * opsional (admin memakai pesan inline; workspace memakai toast saja).
 */
export function IncidentFormModal({
  open,
  title,
  values,
  onChange,
  onSubmit,
  onClose,
  saving,
  submitLabel = actionLabel("sendReport"),
  submittingLabel = "Mengirim…",
  submitDisabled = false,
  message,
  triggerRef,
}: {
  open: boolean;
  title: string;
  values: IncidentFormValues;
  onChange: (name: keyof IncidentFormValues, value: string) => void;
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
  // Handler dibuat ulang tiap render: simpan di ref supaya effect mount/unmount
  // SAJA yang menjalankan fokus/trap (tidak reset saat pengguna mengetik).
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
    // triggerRefCurrent stabil (ref objek dari pemanggil); sengaja tidak
    // termasuk saving/onClose agar fokus tidak ter-reset tiap ketikan.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;
  const requestClose = () => {
    if (saving) return;
    onClose();
  };
  return (
    <div
      className="hse-modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <div
        ref={dialogRef}
        className="hse-modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <header className="hse-modal-header">
          <h2 id={titleId} className="hse-modal-title">{title}</h2>
          <button type="button" className="hse-modal-close" aria-label="Tutup"
            disabled={saving} onClick={requestClose}>×</button>
        </header>
        <form className="hse-modal-form" onSubmit={onSubmit}>
          <div className="hse-modal-body">
            <IncidentFormFields values={values} onChange={onChange} disabled={saving} />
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
