/**
 * SA-HSE-0027 P1-NA — `/workspace`: ruang kerja non-admin (D-N11 B).
 *
 * Tab Insiden (pelapor, D-N1 A/D-N3 B/D-N7 A/D-N8 A), HIRA (crew
 * penandatangan, D-N1 B/D-N5 B), CAPA (owner, D-N4 A). Semua data lewat
 * endpoint G1 milik-sendiri `/v1/general/*` — guard sejati di BE Hono;
 * halaman ini hanya kosmetik/urutan tampil. Admin/HSE tidak memakai
 * halaman ini (D-N12 B): tampil pesan pengarah ke modul admin.
 * Mapping `tenant_users` dibuat otomatis saat login (D-N2 B/SA-HSE-0028);
 * banner hanya bila provisi gagal (`unmapped`, dengan tombol "Hubungkan
 * sekarang" SA-HSE-0030 — hanya saat klik, lalu refetch mapping) atau baris
 * nonaktif (`inactive`, tanpa tombol); status `null` = banner netral.
 * NOL dependency baru; NOL inline style (className pola batch2-b22).
 */
import { useCallback, useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { apiFetch } from "../lib/api";
import { useIsAdmin } from "../lib/use-is-admin";
import { SignaturePad } from "./signature-pad";
import { ButtonGroup, EmptyState, FormField, PageHeader, ToastCard } from "./ui/shared";

type Row = Record<string, any>;
type Toast = { kind: "success" | "error"; text: string } | null;
type Notify = (kind: "success" | "error", text: string) => void;

const EMPTY = "—";

/* ------------------------------ label ID ---------------------------------- */
const INCIDENT_TYPES: Record<string, string> = {
  injury: "Cedera",
  illness: "Penyakit akibat kerja",
  near_miss: "Nyaris celaka",
  property_damage: "Kerusakan properti",
  environmental: "Lingkungan",
  security: "Keamanan",
  other: "Lainnya",
};
const INCIDENT_SEVERITIES: Record<string, string> = {
  first_aid_only: "Pertolongan pertama saja",
  medical_aid: "Bantuan medis",
  lost_time: "Hilang waktu kerja",
  fatality: "Kematian",
  no_injury: "Tidak ada cedera",
};
const INCIDENT_STATUSES: Record<string, string> = {
  reported: "Dilaporkan",
  under_investigation: "Dalam investigasi",
  pending_review: "Menunggu tinjauan",
  closed: "Selesai",
  reopened: "Dibuka kembali",
};
const CAPA_STATUSES: Record<string, string> = {
  open: "Terbuka",
  in_progress: "Dikerjakan",
  pending_verification: "Menunggu verifikasi",
  closed: "Selesai",
  cancelled: "Dibatalkan",
};

function str(value: unknown): string {
  if (value === null || value === undefined || value === "") return EMPTY;
  return String(value);
}

function dateLabel(value: unknown): string {
  if (!value) return EMPTY;
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

/** Pesan error BE yang aman ditampil: message + issues/fields bila ada. */
function errorText(result: { status: number; data: any }, fallback: string): string {
  const err = result.data?.error;
  if (!err?.message) {
    if (result.status === 404) return "Data tidak ditemukan atau bukan milik Anda.";
    if (result.status === 403) return "Anda tidak memiliki akses untuk tindakan ini.";
    if (result.status === 0) return "Tidak dapat terhubung ke server. Coba lagi.";
    return fallback;
  }
  const details = err.details as Record<string, unknown> | undefined;
  const issues = Array.isArray(details?.issues)
    ? (details.issues as string[]).join(", ")
    : Array.isArray(details?.fields)
      ? (details.fields as string[]).join(", ")
      : "";
  return issues ? `${err.message} (${issues})` : String(err.message);
}

/** Nilai default `datetime-local` = sekarang (waktu lokal browser). */
function nowLocalInput(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function toLocalInput(value: unknown): string {
  if (!value) return "";
  const date = new Date(String(value));
  if (Number.isNaN(date.getTime())) return "";
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return <FormField label={label}>{children}</FormField>;
}

const inputClass = "w-full rounded-md border px-3 py-2";

/* ------------------------------- Insiden ---------------------------------- */
function IncidentSection({ notify, mapped }: { notify: Notify; mapped: boolean }) {
  const [type, setType] = useState("injury");
  const [severity, setSeverity] = useState("first_aid_only");
  const [title, setTitle] = useState("");
  const [occurredAt, setOccurredAt] = useState(nowLocalInput);
  const [location, setLocation] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [rows, setRows] = useState<Row[] | null>(null);
  const [detail, setDetail] = useState<Row | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editLocation, setEditLocation] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editOccurredAt, setEditOccurredAt] = useState("");
  const [editType, setEditType] = useState("injury");
  const [editSeverity, setEditSeverity] = useState("first_aid_only");
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const result = await apiFetch<{ data?: Row[] }>("/general/incidents?limit=50");
    if (!result.ok) {
      notify("error", errorText(result, "Gagal memuat daftar insiden saya."));
      setRows([]);
      return;
    }
    setRows(result.data?.data ?? []);
  }, [notify]);

  useEffect(() => {
    if (mapped) void reload();
  }, [mapped, reload]);

  async function openDetail(id: string) {
    const result = await apiFetch<{ data?: Row }>(`/general/incidents/${id}`);
    if (!result.ok) {
      notify("error", errorText(result, "Gagal memuat detail insiden."));
      setDetail(null);
      return;
    }
    const data = result.data?.data ?? null;
    setDetail(data);
    if (data) {
      setEditTitle(String(data.title ?? ""));
      setEditLocation(String(data.location ?? ""));
      setEditDescription(String(data.description ?? ""));
      setEditOccurredAt(toLocalInput(data.occurredAt));
      setEditType(String(data.type ?? "injury"));
      setEditSeverity(String(data.severity ?? "first_aid_only"));
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setFormError(null);
    if (!title.trim() || !occurredAt || !type || !severity) {
      setFormError("Jenis, tingkat keparahan, judul, dan waktu kejadian wajib diisi.");
      return;
    }
    setSaving(true);
    const result = await apiFetch("/general/incidents", {
      method: "POST",
      body: JSON.stringify({
        type,
        severity,
        title: title.trim(),
        occurredAt: new Date(occurredAt).toISOString(),
        location: location.trim() || null,
        description: description.trim() || null,
      }),
    });
    setSaving(false);
    if (!result.ok) {
      const text = errorText(result, "Gagal mengirim laporan insiden.");
      setFormError(text);
      notify("error", text);
      return;
    }
    notify("success", "Laporan insiden berhasil dibuat.");
    setTitle("");
    setLocation("");
    setDescription("");
    setOccurredAt(nowLocalInput());
    void reload();
  }

  async function saveEdit() {
    if (!detail) return;
    if (!editTitle.trim()) {
      notify("error", "Judul wajib diisi.");
      return;
    }
    setBusy(true);
    const result = await apiFetch(`/general/incidents/${detail.id}`, {
      method: "PATCH",
      body: JSON.stringify({
        type: editType,
        severity: editSeverity,
        title: editTitle.trim(),
        occurredAt: editOccurredAt ? new Date(editOccurredAt).toISOString() : undefined,
        location: editLocation.trim() || null,
        description: editDescription.trim() || null,
      }),
    });
    setBusy(false);
    if (!result.ok) {
      notify("error", errorText(result, "Gagal menyimpan perubahan laporan."));
      return;
    }
    notify("success", "Perubahan laporan tersimpan.");
    void openDetail(String(detail.id));
    void reload();
  }

  async function cancelReport() {
    if (!detail) return;
    if (!window.confirm("Batalkan laporan ini? Laporan yang sudah berstatus dilaporkan akan dihapus.")) {
      return;
    }
    setBusy(true);
    const result = await apiFetch(`/general/incidents/${detail.id}`, { method: "DELETE" });
    setBusy(false);
    if (!result.ok) {
      notify("error", errorText(result, "Gagal membatalkan laporan."));
      return;
    }
    notify("success", "Laporan dibatalkan.");
    setDetail(null);
    void reload();
  }

  return (
    <div className="space-y-4">
      <section className="card space-y-3">
        <h2 className="font-semibold">Lapor insiden baru</h2>
        <form className="space-y-3" onSubmit={(e) => void submit(e)}>
          <Field label="Jenis insiden *">
            <select className={inputClass} value={type} onChange={(e) => setType(e.target.value)} required>
              {Object.entries(INCIDENT_TYPES).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </Field>
          <Field label="Tingkat keparahan *">
            <select className={inputClass} value={severity} onChange={(e) => setSeverity(e.target.value)} required>
              {Object.entries(INCIDENT_SEVERITIES).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </Field>
          <Field label="Judul *">
            <input className={inputClass} value={title} maxLength={240} required
              onChange={(e) => setTitle(e.target.value)} placeholder="Judul singkat kejadian" />
          </Field>
          <Field label="Waktu kejadian *">
            <input className={inputClass} type="datetime-local" value={occurredAt} required
              onChange={(e) => setOccurredAt(e.target.value)} />
          </Field>
          <Field label="Lokasi">
            <input className={inputClass} value={location} maxLength={500}
              onChange={(e) => setLocation(e.target.value)} placeholder="Lokasi kejadian" />
          </Field>
          <Field label="Deskripsi">
            <textarea className={inputClass} rows={4} maxLength={5000} value={description}
              onChange={(e) => setDescription(e.target.value)} placeholder="Ceritakan kejadian secara singkat" />
          </Field>
          {formError && (
            <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-300">{formError}</p>
          )}
          <button type="submit" className="btn" disabled={saving || !mapped}>
            {saving ? "Mengirim…" : "Kirim laporan"}
          </button>
        </form>
      </section>

      <section className="card space-y-3">
        <h2 className="font-semibold">Insiden saya</h2>
        {!mapped || rows === null ? (
          <EmptyState>{mapped ? "Memuat…" : "Belum terhubung ke organisasi HSE."}</EmptyState>
        ) : rows.length === 0 ? (
          <EmptyState>Belum ada laporan. Gunakan formulir di atas untuk melapor.</EmptyState>
        ) : (
          <ul className="divide-y">
            {rows.map((row) => (
              <li key={String(row.id)} className="flex flex-wrap items-center gap-3 py-2">
                <span className="font-medium">{str(row.reference)}</span>
                <span>{str(row.title)}</span>
                <span className="muted">{INCIDENT_STATUSES[String(row.status)] ?? str(row.status)}</span>
                <span className="muted">{dateLabel(row.occurredAt)}</span>
                <button type="button" className="btn" onClick={() => void openDetail(String(row.id))}>
                  Lihat detail
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {detail && (
        <section className="card space-y-3">
          <h2 className="font-semibold">Detail laporan {str(detail.reference)}</h2>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div><dt className="font-medium">Judul</dt><dd>{str(detail.title)}</dd></div>
            <div><dt className="font-medium">Status</dt><dd>{INCIDENT_STATUSES[String(detail.status)] ?? str(detail.status)}</dd></div>
            <div><dt className="font-medium">Jenis</dt><dd>{INCIDENT_TYPES[String(detail.type)] ?? str(detail.type)}</dd></div>
            <div><dt className="font-medium">Tingkat keparahan</dt><dd>{INCIDENT_SEVERITIES[String(detail.severity)] ?? str(detail.severity)}</dd></div>
            <div><dt className="font-medium">Waktu kejadian</dt><dd>{dateLabel(detail.occurredAt)}</dd></div>
            <div><dt className="font-medium">Lokasi</dt><dd>{str(detail.location)}</dd></div>
          </dl>
          {detail.description ? <p className="text-sm">{str(detail.description)}</p> : null}
          {String(detail.status) === "closed" && detail.rootCause ? (
            <p className="text-sm"><span className="font-medium">Penyebab akar: </span>{str(detail.rootCause)}</p>
          ) : (
            <p className="muted text-sm">Hasil investigasi ditampilkan setelah laporan selesai.</p>
          )}

          {String(detail.status) === "reported" && (
            <div className="space-y-3 border-t pt-3">
              <h3 className="font-semibold">Ubah laporan</h3>
              <Field label="Judul *">
                <input className={inputClass} value={editTitle} maxLength={240}
                  onChange={(e) => setEditTitle(e.target.value)} />
              </Field>
              <Field label="Jenis insiden">
                <select className={inputClass} value={editType} onChange={(e) => setEditType(e.target.value)}>
                  {Object.entries(INCIDENT_TYPES).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </Field>
              <Field label="Tingkat keparahan">
                <select className={inputClass} value={editSeverity} onChange={(e) => setEditSeverity(e.target.value)}>
                  {Object.entries(INCIDENT_SEVERITIES).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </Field>
              <Field label="Waktu kejadian">
                <input className={inputClass} type="datetime-local" value={editOccurredAt}
                  onChange={(e) => setEditOccurredAt(e.target.value)} />
              </Field>
              <Field label="Lokasi">
                <input className={inputClass} value={editLocation} maxLength={500}
                  onChange={(e) => setEditLocation(e.target.value)} />
              </Field>
              <Field label="Deskripsi">
                <textarea className={inputClass} rows={3} maxLength={5000} value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)} />
              </Field>
              <ButtonGroup>
                <button type="button" className="btn" disabled={busy} onClick={() => void saveEdit()}>
                  Simpan perubahan
                </button>
                <button type="button" className="btn" disabled={busy} onClick={() => void cancelReport()}>
                  Batalkan laporan
                </button>
              </ButtonGroup>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

/* --------------------------------- HIRA ----------------------------------- */
type HiraDetail = {
  assessment: Row;
  signingRevision: number;
  frozen: boolean;
  snapshot: unknown;
  hazards: Row[];
  tasks: Row[];
  ppe: Row[];
  questions: Row[];
  roster: Array<{ id: string; name: string; signedAt: string | null; isMine: boolean }>;
  mySignature: { id: string; revision: number; signedAt: string | null };
  crewTotal: number;
  signed: number;
};

function HiraSection({ notify, mapped }: { notify: Notify; mapped: boolean }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [detail, setDetail] = useState<HiraDetail | null>(null);
  const [signing, setSigning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [signError, setSignError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const result = await apiFetch<{ data?: Row[] }>("/general/hira");
    if (!result.ok) {
      notify("error", errorText(result, "Gagal memuat daftar penilaian HIRA saya."));
      setRows([]);
      return;
    }
    setRows(result.data?.data ?? []);
  }, [notify]);

  useEffect(() => {
    if (mapped) void reload();
  }, [mapped, reload]);

  async function openDetail(id: string) {
    const result = await apiFetch<{ data?: HiraDetail }>(`/general/hira/${id}`);
    if (!result.ok) {
      notify("error", errorText(result, "Gagal memuat detail penilaian HIRA."));
      setDetail(null);
      return;
    }
    setDetail(result.data?.data ?? null);
    setSigning(false);
    setSignError(null);
  }

  async function saveSignature(ink: string) {
    if (!detail) return;
    setSaving(true);
    setSignError(null);
    const result = await apiFetch(`/general/hira/signatures/${detail.mySignature.id}/sign`, {
      method: "POST",
      body: JSON.stringify({ revision: detail.mySignature.revision, ink, reviewed: true }),
    });
    setSaving(false);
    if (!result.ok) {
      setSignError(errorText(result, "Gagal menyimpan tanda tangan."));
      return;
    }
    setSigning(false);
    notify("success", "Tanda tangan tersimpan. Terima kasih.");
    void reload();
    void openDetail(String(detail.assessment.id));
  }

  const canSign =
    detail !== null &&
    detail.frozen &&
    !detail.assessment.locked &&
    !detail.mySignature.signedAt;

  return (
    <div className="space-y-4">
      <section className="card space-y-3">
        <h2 className="font-semibold">Penilaian HIRA yang menunggu tanda tangan saya</h2>
        {!mapped || rows === null ? (
          <EmptyState>{mapped ? "Memuat…" : "Belum terhubung ke organisasi HSE."}</EmptyState>
        ) : rows.length === 0 ? (
          <EmptyState>Tidak ada penilaian HIRA yang menunggu tanda tangan Anda.</EmptyState>
        ) : (
          <ul className="divide-y">
            {rows.map((row) => (
              <li key={String(row.id)} className="flex flex-wrap items-center gap-3 py-2">
                <span className="font-medium">{str(row.reference)}</span>
                <span>{str(row.jobScope)}</span>
                <span className="muted">
                  {row.mySignature?.signedAt ? "Sudah ditandatangani" : "Belum ditandatangani"}
                </span>
                <span className="muted">
                  {Number(row.signed ?? 0)}/{Number(row.crewTotal ?? 0)} tanda tangan
                </span>
                <button type="button" className="btn" onClick={() => void openDetail(String(row.id))}>
                  Lihat &amp; tanda tangan
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {detail && (
        <section className="card space-y-3">
          <h2 className="font-semibold">
            Detail penilaian {str(detail.assessment.reference)} (revisi {detail.signingRevision})
          </h2>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div><dt className="font-medium">Ruang lingkup pekerjaan</dt><dd>{str(detail.assessment.jobScope)}</dd></div>
            <div><dt className="font-medium">Tanggal penilaian</dt><dd>{dateLabel(detail.assessment.occurredAt)}</dd></div>
            <div><dt className="font-medium">Lokasi</dt><dd>{str(detail.assessment.locationOnSite)}</dd></div>
            <div><dt className="font-medium">Pengumpulan tanda tangan</dt>
              <dd>{detail.frozen ? "Sudah dimulai" : "Belum dimulai"}</dd></div>
          </dl>

          <div className="space-y-2 border-t pt-3">
            <h3 className="font-semibold">Isi penilaian (baca sebelum menandatangani)</h3>
            {detail.hazards.length > 0 && (
              <div>
                <p className="font-medium text-sm">Bahaya &amp; pengendalian</p>
                <ul className="list-disc pl-5 text-sm">
                  {detail.hazards.map((h, i) => (
                    <li key={String(h.id ?? i)}>
                      {str(h.name ?? h.hazardName)}
                      {h.standardControls ? ` — ${str(h.standardControls)}` : ""}
                      {h.specificControls ? ` — ${str(h.specificControls)}` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {detail.tasks.length > 0 && (
              <div>
                <p className="font-medium text-sm">Tugas pekerjaan</p>
                <ul className="list-disc pl-5 text-sm">
                  {detail.tasks.map((t, i) => (
                    <li key={String(t.id ?? i)}>
                      {str(t.description)}
                      {t.controls ? ` — ${str(t.controls)}` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {detail.ppe.length > 0 && (
              <div>
                <p className="font-medium text-sm">Alat pelindung diri</p>
                <ul className="list-disc pl-5 text-sm">
                  {detail.ppe.map((p, i) => (
                    <li key={String(p.id ?? i)}>{str(p.name)}{p.answer ? ` — jawaban: ${str(p.answer)}` : ""}</li>
                  ))}
                </ul>
              </div>
            )}
            {detail.questions.length > 0 && (
              <div>
                <p className="font-medium text-sm">Pertanyaan penilaian</p>
                <ul className="list-disc pl-5 text-sm">
                  {detail.questions.map((q, i) => (
                    <li key={String(q.id ?? i)}>{str(q.question)}{q.answer ? ` — jawaban: ${str(q.answer)}` : ""}</li>
                  ))}
                </ul>
              </div>
            )}
            {detail.hazards.length === 0 && detail.tasks.length === 0 && detail.ppe.length === 0 &&
              detail.questions.length === 0 && detail.snapshot ? (
              <pre className="overflow-x-auto text-xs">{JSON.stringify(detail.snapshot, null, 2).slice(0, 4000)}</pre>
            ) : null}
            {detail.hazards.length === 0 && detail.tasks.length === 0 && detail.ppe.length === 0 &&
              detail.questions.length === 0 && !detail.snapshot && (
              <p className="muted text-sm">Isi penilaian belum tersedia untuk ditampilkan.</p>
            )}
          </div>

          <div className="space-y-2 border-t pt-3">
            <h3 className="font-semibold">
              Roster tanda tangan ({detail.signed}/{detail.crewTotal} selesai)
            </h3>
            <ul className="divide-y text-sm">
              {detail.roster.map((entry) => (
                <li key={entry.id} className="flex flex-wrap items-center gap-3 py-2">
                  <span className="font-medium">{entry.name}</span>
                  {entry.isMine && <span className="muted">(Anda)</span>}
                  <span className="muted">
                    {entry.signedAt ? `Sudah — ${dateLabel(entry.signedAt)}` : "Belum"}
                  </span>
                </li>
              ))}
            </ul>
            {detail.mySignature.signedAt ? (
              <p className="text-sm font-medium text-teal-700 dark:text-teal-300">
                Anda sudah menandatangani revisi ini.
              </p>
            ) : canSign ? (
              <button type="button" className="btn" onClick={() => { setSignError(null); setSigning(true); }}>
                Tanda tangan sekarang
              </button>
            ) : (
              <p className="muted text-sm">Tanda tangan dibuka setelah admin memulai pengumpulan tanda tangan.</p>
            )}
          </div>
        </section>
      )}

      {signing && detail && (
        <SignaturePad
          title="Tanda tangan penilaian HIRA"
          saving={saving}
          error={signError}
          onCancel={() => setSigning(false)}
          onSave={(ink) => void saveSignature(ink)}
        />
      )}
    </div>
  );
}

/* --------------------------------- CAPA ----------------------------------- */
function CapaSection({ notify, mapped }: { notify: Notify; mapped: boolean }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [detail, setDetail] = useState<Row | null>(null);
  const [actionTaken, setActionTaken] = useState("");
  const [verificationNotes, setVerificationNotes] = useState("");
  const [busy, setBusy] = useState(false);

  const reload = useCallback(async () => {
    const result = await apiFetch<{ data?: Row[] }>("/general/capa?limit=50");
    if (!result.ok) {
      notify("error", errorText(result, "Gagal memuat daftar tindakan korektif saya."));
      setRows([]);
      return;
    }
    setRows(result.data?.data ?? []);
  }, [notify]);

  useEffect(() => {
    if (mapped) void reload();
  }, [mapped, reload]);

  async function openDetail(id: string) {
    const result = await apiFetch<{ data?: Row }>(`/general/capa/${id}`);
    if (!result.ok) {
      notify("error", errorText(result, "Gagal memuat detail tindakan korektif."));
      setDetail(null);
      return;
    }
    const data = result.data?.data ?? null;
    setDetail(data);
    setActionTaken(String(data?.actionTaken ?? ""));
    setVerificationNotes("");
  }

  async function patch(body: Record<string, unknown>, successText: string) {
    if (!detail) return;
    setBusy(true);
    const result = await apiFetch(`/general/capa/${detail.id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    setBusy(false);
    if (!result.ok) {
      notify("error", errorText(result, "Gagal memperbarui tindakan korektif."));
      return;
    }
    notify("success", successText);
    const updated = (result.data as any)?.data as Row | undefined;
    if (updated) {
      setDetail(updated);
      setActionTaken(String(updated.actionTaken ?? actionTaken));
    }
    void reload();
  }

  const status = detail ? String(detail.status) : "";

  return (
    <div className="space-y-4">
      <section className="card space-y-3">
        <h2 className="font-semibold">Tindakan korektif saya</h2>
        {!mapped || rows === null ? (
          <EmptyState>{mapped ? "Memuat…" : "Belum terhubung ke organisasi HSE."}</EmptyState>
        ) : rows.length === 0 ? (
          <EmptyState>Tidak ada tindakan korektif yang ditugaskan kepada Anda.</EmptyState>
        ) : (
          <ul className="divide-y">
            {rows.map((row) => (
              <li key={String(row.id)} className="flex flex-wrap items-center gap-3 py-2">
                <span className="font-medium">{str(row.reference)}</span>
                <span>{str(row.title)}</span>
                <span className="muted">{CAPA_STATUSES[String(row.status)] ?? str(row.status)}</span>
                {row.dueOn ? <span className="muted">Jatuh tempo {str(row.dueOn)}</span> : null}
                <button type="button" className="btn" onClick={() => void openDetail(String(row.id))}>
                  Lihat detail
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {detail && (
        <section className="card space-y-3">
          <h2 className="font-semibold">Detail {str(detail.reference)}</h2>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div><dt className="font-medium">Judul</dt><dd>{str(detail.title)}</dd></div>
            <div><dt className="font-medium">Status</dt><dd>{CAPA_STATUSES[status] ?? str(detail.status)}</dd></div>
            <div><dt className="font-medium">Tingkat keparahan</dt><dd>{str(detail.severity)}</dd></div>
            <div><dt className="font-medium">Jatuh tempo</dt><dd>{str(detail.dueOn)}</dd></div>
          </dl>
          {detail.description ? <p className="text-sm">{str(detail.description)}</p> : null}
          {detail.rootCause ? (
            <p className="text-sm"><span className="font-medium">Penyebab akar: </span>{str(detail.rootCause)}</p>
          ) : null}
          {detail.verificationNotes ? (
            <p className="text-sm"><span className="font-medium">Catatan verifikasi: </span>{str(detail.verificationNotes)}</p>
          ) : null}

          {status === "open" && (
            <div className="border-t pt-3">
              <button type="button" className="btn" disabled={busy}
                onClick={() => void patch({ status: "in_progress" }, "Tindakan korektif mulai dikerjakan.")}>
                Mulai kerjakan
              </button>
            </div>
          )}

          {status === "in_progress" && (
            <div className="space-y-3 border-t pt-3">
              <Field label="Tindakan yang dilakukan">
                <textarea className={inputClass} rows={4} maxLength={5000} value={actionTaken}
                  onChange={(e) => setActionTaken(e.target.value)}
                  placeholder="Tuliskan perbaikan yang sudah/sedang dilakukan" />
              </Field>
              <Field label="Catatan untuk pemeriksa (saat kirim verifikasi)">
                <textarea className={inputClass} rows={3} maxLength={5000} value={verificationNotes}
                  onChange={(e) => setVerificationNotes(e.target.value)}
                  placeholder="Opsional — ringkasan bukti/perbaikan untuk pemeriksa" />
              </Field>
              <ButtonGroup>
                <button type="button" className="btn" disabled={busy}
                  onClick={() => void patch({ actionTaken: actionTaken.trim() || null }, "Progres tersimpan.")}>
                  Simpan progres
                </button>
                <button type="button" className="btn" disabled={busy}
                  onClick={() => void patch(
                    {
                      status: "pending_verification",
                      actionTaken: actionTaken.trim() || null,
                      verificationNotes: verificationNotes.trim() || null,
                    },
                    "Dikirim untuk verifikasi admin/HSE.",
                  )}>
                  Kirim verifikasi
                </button>
              </ButtonGroup>
            </div>
          )}

          {status === "pending_verification" && (
            <p className="muted border-t pt-3 text-sm">
              Menunggu verifikasi admin/HSE. Anda tidak bisa mengubah tindakan ini selama proses verifikasi.
            </p>
          )}
          {(status === "closed" || status === "cancelled") && (
            <p className="muted border-t pt-3 text-sm">Tindakan korektif ini sudah selesai.</p>
          )}
        </section>
      )}
    </div>
  );
}

/* --------------------------------- Halaman -------------------------------- */
type Tab = "incidents" | "hira" | "capa";

export function WorkspacePage() {
  const isAdmin = useIsAdmin();
  const [tab, setTab] = useState<Tab>("incidents");
  const [toast, setToast] = useState<Toast>(null);
  const [mapped, setMapped] = useState<boolean | null>(null);
  // SA-HSE-0028 §5.9 — bedakan banner: `inactive` (baris ada, nonaktif)
  // vs `unmapped` (provisi saat login gagal / sesi lama). /me/mapping read-only.
  const [mappingStatus, setMappingStatus] = useState<string | null>(null);
  // SA-HSE-0030 §4 — tombol ensure hanya dipicu KLIK manual, tidak pernah
  // auto-POST saat mount; `ensuring` menonaktifkan tombol selama request.
  const [ensuring, setEnsuring] = useState(false);

  const notify = useCallback<Notify>((kind, text) => {
    setToast({ kind, text });
  }, []);

  // SA-HSE-0030 §4.1 — fetch mapping yang dapat dipanggil ulang handler tombol.
  // Gagal muat (403 admin/identity, jaringan) -> status null (banner netral).
  const refreshMapping = useCallback(async () => {
    const result = await apiFetch<{ mapped?: boolean; status?: string }>(
      "/general/me/mapping",
    );
    if (result.ok) {
      setMapped(result.data?.mapped === true);
      setMappingStatus(
        typeof result.data?.status === "string" ? result.data.status : null,
      );
    } else {
      setMapped(false);
      setMappingStatus(null);
    }
  }, []);

  useEffect(() => {
    void refreshMapping();
  }, [refreshMapping]);

  // SA-HSE-0030 §4.3 — klik "Hubungkan sekarang": POST ensure, SELALU refetch
  // /me/mapping setelah respons (200/403/503), toast generik tanpa alasan internal.
  const handleEnsureMembership = useCallback(async () => {
    if (ensuring) return;
    setEnsuring(true);
    try {
      const result = await apiFetch("/general/me/ensure-membership", {
        method: "POST",
      });
      if (result.ok) {
        notify("success", "Akun berhasil dihubungkan.");
      } else if (result.status === 401) {
        notify("error", "Sesi berakhir. Silakan masuk ulang.");
      } else if (result.status === 403) {
        notify("error", "Keanggotaan belum dapat dihubungkan. Hubungi admin HSE.");
      } else {
        // 503 + jaringan (status 0) + status lain: retryable generik.
        notify("error", "Coba lagi beberapa saat lagi.");
      }
    } finally {
      await refreshMapping();
      setEnsuring(false);
    }
  }, [ensuring, notify, refreshMapping]);

  if (isAdmin === true) {
    return (
      <div className="mx-auto max-w-4xl space-y-4">
        <PageHeader title="Ruang kerja saya" />
        <section className="card space-y-3">
          <p>
            Halaman ini khusus pengguna non-admin. Sebagai admin/HSE, gunakan modul
            Insiden, Penilaian bahaya, dan Tindakan korektif dari menu utama.
          </p>
          <Link to={"/dashboard" as never} className="btn">Ke dashboard</Link>
        </section>
      </div>
    );
  }

  const tabs: Array<{ key: Tab; label: string }> = [
    { key: "incidents", label: "Insiden" },
    { key: "hira", label: "HIRA" },
    { key: "capa", label: "CAPA" },
  ];

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader
        title="Ruang kerja saya"
        description="Lapor insiden, tanda tangan penilaian HIRA, dan kerjakan tindakan korektif yang ditugaskan kepada Anda."
      />

      {mapped === false && mappingStatus === "inactive" && (
        <section className="card space-y-2" role="alert">
          <p className="font-medium">Keanggotaan Anda di organisasi HSE tidak aktif.</p>
          <p className="text-sm">Hubungi admin HSE.</p>
        </section>
      )}

      {/* SA-HSE-0030 §4.2 — tombol HANYA pada banner unmapped (shared ButtonGroup + .btn). */}
      {mapped === false && mappingStatus === "unmapped" && (
        <section className="card space-y-2" role="alert">
          <p className="font-medium">Akun Anda belum terhubung ke organisasi HSE.</p>
          <ButtonGroup>
            <button
              type="button"
              className="btn"
              disabled={ensuring}
              onClick={() => void handleEnsureMembership()}
            >
              {ensuring ? "Menghubungkan…" : "Hubungkan sekarang"}
            </button>
          </ButtonGroup>
        </section>
      )}

      {mapped === false && mappingStatus === null && (
        <section className="card space-y-2" role="alert">
          <p className="font-medium">
            Status keanggotaan tidak dapat dimuat. Muat ulang halaman.
          </p>
        </section>
      )}

      <ToastCard toast={toast} />

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Ruang kerja saya">
        {tabs.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            className="btn"
            disabled={tab === item.key}
            onClick={() => { setTab(item.key); setToast(null); }}
          >
            {item.label}
          </button>
        ))}
      </div>

      {mapped !== null && tab === "incidents" && (
        <IncidentSection notify={notify} mapped={mapped} />
      )}
      {mapped !== null && tab === "hira" && <HiraSection notify={notify} mapped={mapped} />}
      {mapped !== null && tab === "capa" && <CapaSection notify={notify} mapped={mapped} />}
      {mapped === null && <EmptyState>Memuat…</EmptyState>}
    </div>
  );
}
