/**
 * B2-6 — tombol/anchor ekspor same-origin ke BE Hono. NOL logika PDF/CSV di
 * bundle: FE hanya merender `<a href="/v1/...">` atau POST tipis via apiFetch.
 * Guard sejati tetap di BE (`admin` + `HSE` + permission); FE tidak menyimpan
 * secret/kredensial dan tidak pernah menerima presigned URL.
 */
import { useState, type ReactNode } from "react";
import { apiFetch } from "../lib/api";

type Item = { label: string; href: string };

const CSV_BY_PATH: Record<string, string> = {
  "/incidents": "/incidents/export.csv",
  "/incidents/manage": "/incidents/export.csv",
  "/corrective-actions": "/corrective-actions/export.csv",
  "/corrective-actions/manage": "/corrective-actions/export.csv",
  "/documents": "/documents/export.csv",
  "/documents/manage": "/documents/export.csv",
  "/equipment": "/equipment/export.csv",
  "/equipment/manage": "/equipment/export.csv",
  "/equipment/vehicle-log": "/equipment/vehicle-log/export.csv",
  "/inspections": "/inspections/export.csv",
  "/inspections/records": "/inspections/export.csv",
  "/journals": "/journals/export.csv",
  "/journals/records": "/journals/export.csv",
  "/locations": "/locations/export.csv",
  "/locations/manage": "/locations/export.csv",
  "/people": "/people/export.csv",
  "/ppe": "/ppe/export.csv",
  "/training/courses": "/training/courses/export.csv",
  "/apps/responses": "/apps/responses/export.csv",
  "/tools/safe-distance": "/tools/safe-distance/export.csv",
};

const PDF_BY_PATH: Record<string, string> = {
  "/incidents": "/incidents",
  "/corrective-actions": "/corrective-actions",
  "/documents": "/documents",
  "/equipment": "/equipment",
  "/inspections/records": "/inspections/records",
  "/journals": "/journals",
  "/hazard-assessments": "/hazard-assessments",
  "/training/classes": "/training/classes",
  "/training/assessments": "/training/assessments",
};

/** Anchor same-origin — BE yang menentukan Content-Type/Disposition. */
export function ExportLinks({ items, label = "Export" }: { items: readonly Item[]; label?: string }) {
  if (items.length === 0) return null;
  return (
    <nav className="flex flex-wrap items-center gap-3 text-sm" aria-label={label}>
      <span className="muted">{label}:</span>
      {items.map((item) => (
        <a key={item.href} className="text-teal-700 underline dark:text-teal-300" href={`/v1${item.href}`}>
          {item.label}
        </a>
      ))}
    </nav>
  );
}

/** Tombol POST tipis — BE yang membuat PDF; FE hanya mengirim body. */
export function PostExportButton({
  path,
  label,
  body,
}: {
  path: string;
  label: string;
  body?: Record<string, unknown>;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        className="btn"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setMessage("");
          void apiFetch(path, {
            method: "POST",
            body: JSON.stringify(body ?? {}),
          }).then((result) => {
            setBusy(false);
            setMessage(result.ok ? "Dikirim ke BE." : "Gagal. Periksa izin akses.");
          });
        }}
      >
        {busy ? "Memproses…" : label}
      </button>
      {message && <span className="muted">{message}</span>}
    </span>
  );
}

export function ListExport({ basePath }: { basePath: string }): ReactNode {
  const csv = CSV_BY_PATH[basePath];
  const pdf = PDF_BY_PATH[basePath];
  const items: Item[] = [];
  if (csv) items.push({ label: "CSV", href: csv });
  return <ExportLinks items={items} label="Unduh daftar" />;
}

export function DetailExport({ basePath, id }: { basePath: string; id: string }): ReactNode {
  if (!id) return null;
  const prefix = PDF_BY_PATH[basePath];
  const items: Item[] = [];
  if (prefix) items.push({ label: "PDF", href: `${prefix}/${id}/pdf` });
  if (basePath === "/people") items.push({ label: "Badge PDF", href: `/people/${id}/badge/pdf` });
  if (basePath === "/equipment") items.push({ label: "QR PDF", href: `/equipment/${id}/qr/pdf` });
  return <ExportLinks items={items} label="Cetak" />;
}

/** Panel ekspor eksplisit untuk halaman khusus (QR massal, sertifikat, dll). */
export function SpecialExport({ title, items }: { title: string; items: readonly Item[] }): ReactNode {
  return (
    <section className="card space-y-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      <ExportLinks items={items} />
    </section>
  );
}
