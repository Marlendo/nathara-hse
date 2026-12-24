/**
 * HSE create modal — dialog create/edit generik (SA-HSE-0011 create-modal).
 *
 * Satu komponen dipakai SEMUA modul (incidents, corrective-actions,
 * hazard-assessments, inspections, equipment, locations, people, training,
 * ppe, documents, reports, ...). Menggantikan kartu form inline lama tanpa
 * mengubah kontrak API/payload/validasi/guard/BE: field + submit tetap milik
 * halaman pemanggil, komponen ini HANYA menyajikan bentuk dialog + a11y.
 *
 * - role=dialog / aria-modal / aria-labelledby (useId, unik per instance)
 * - fokus awal ke input pertama (fallback tombol), focus trap Tab/Shift+Tab
 * - Esc + klik backdrop = tutup (via onClose → state lokal pemanggil, URL tidak berubah)
 * - scroll lock body via kelas `hse-modal-open` (NOL inline style)
 * - restore fokus ke elemen sebelum modal dibuka saat unmount
 * NOL dependency baru, NOL secret, NOL next/*.
 */
import { useEffect, useId, useRef, type FormEvent } from "react";
import { actionLabel } from "./ui/shared";

/**
 * `type` tetap string (backward-compatible dengan semua pemanggil lama).
 * SA-HSE-0033 P5 menambah dua bentuk khusus:
 *  - `textarea` → deskripsi/teks panjang;
 *  - `select`   → pilihan dari `options` (mis. jenis bahaya);
 *  - `checkbox` → boolean dikirim ke pemanggil sebagai `"true"`/`"false"`.
 * Field lain (text, datetime-local, …) tetap dirender sebagai `<input>`.
 */
export type CreateField = {
  name: string;
  label: string;
  required?: boolean;
  type?: string;
  options?: readonly { value: string; label: string }[];
  placeholder?: string;
};

type HseCreateModalProps = {
  title: string;
  fields: CreateField[];
  values: Record<string, string>;
  onChange: (name: string, value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onClose: () => void;
  saving: boolean;
  message: string;
};

const FOCUSABLE = [
  "button:not([disabled])",
  "[href]",
  "input:not([disabled])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

export function HseCreateModal({
  title,
  fields,
  values,
  onChange,
  onSubmit,
  onClose,
  saving,
  message,
}: HseCreateModalProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  // onClose dibuat ulang tiap render oleh pemanggil; simpan di ref supaya
  // effect mount/unmount SAJA (fokus awal tidak ter-reset tiap ketikan).
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    document.body.classList.add("hse-modal-open");

    const focusableItems = () =>
      Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);

    // Fokus awal: input pertama, fallback elemen fokus pertama (tombol X).
    const items = focusableItems();
    const initial =
      items.find(
        (el) =>
          el instanceof HTMLInputElement ||
          el instanceof HTMLTextAreaElement ||
          el instanceof HTMLSelectElement,
      ) ?? items[0];
    initial?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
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
      previouslyFocused?.focus?.();
    };
  }, []);

  return (
    <div
      className="hse-modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onCloseRef.current();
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
          <h2 id={titleId} className="hse-modal-title">
            {title}
          </h2>
          <button
            type="button"
            className="hse-modal-close"
            aria-label="Tutup"
            onClick={onClose}
          >
            ×
          </button>
        </header>
        <form className="hse-modal-form" onSubmit={onSubmit}>
          <div className="hse-modal-body">
            <div className="hse-modal-grid">
              {fields.map((field) => {
                const value = values[field.name] ?? "";
                const common = {
                  className: "hse-modal-input",
                  required: field.required,
                  value,
                  placeholder: field.placeholder,
                  onChange: (event: { target: { value: string } }) =>
                    onChange(field.name, event.target.value),
                };
                return (
                  <label key={field.name} className="hse-modal-field">
                    <span>{field.label}</span>
                    {field.type === "checkbox" ? (
                      <input
                        type="checkbox"
                        checked={value === "true"}
                        onChange={(event) => onChange(field.name, event.target.checked ? "true" : "false")}
                      />
                    ) : field.type === "textarea" ? (
                      <textarea {...common} rows={3} />
                    ) : field.type === "select" ? (
                      <select {...common}>
                        {(field.options ?? []).map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input {...common} type={field.type ?? "text"} />
                    )}
                  </label>
                );
              })}
            </div>
          </div>
          <footer className="hse-modal-footer">
            {message && (
              <p role="status" className="hse-modal-message">
                {message}
              </p>
            )}
            <div className="hse-modal-actions">
              <button type="button" className="btn hse-modal-btn-cancel" onClick={onClose}>
                {actionLabel("close")}
              </button>
              <button type="submit" className="btn hse-modal-btn-save" disabled={saving}>
                {saving ? "Menyimpan…" : actionLabel("save")}
              </button>
            </div>
          </footer>
        </form>
      </div>
    </div>
  );
}
