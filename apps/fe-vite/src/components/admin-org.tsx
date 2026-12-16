/**
 * SA-HSE-0029 §10 — halaman admin Organisasi + Karyawan (A1).
 *
 * Karyawan (`/admin/employees`): READ-ONLY. Daftar akun yang sudah masuk
 * lewat SSO Nathara HSE hanya membaca; pengaturan akun (nama, email, kata
 * sandi, MFA) dilakukan di SSO — HSE tidak mengubahnya. Auto-refresh:
 * mount + tab kembali fokus + interval 30 dtk saat tab terlihat + tombol
 * "Muat ulang" (tanpa WebSocket/SSE).
 *
 * Organisasi (`/admin/organization`): buat/ubah SATU organisasi (tenant),
 * kelola keanggotaan dari daftar Karyawan. Tambah anggota default langsung
 * Aktif (D-ORG-1 = A); slug immutable (D-ORG-3); arsip ditolak bila masih
 * ada anggota aktif (D-ORG-4, pesan 409 dari server); keluarkan anggota
 * selalu dengan konfirmasi (soft remove di BE).
 *
 * Guard sejati tetap 100% BE Hono (A1); halaman ini hanya menerjemahkan
 * status (401 → login, 403 → /403) dan menampilkan pesan server.
 * NOL dependency baru; NOL inline style (className pola workspace.tsx).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "../lib/api";
import { fetchGeneralMe } from "../lib/auth";

type Toast = { kind: "success" | "error"; text: string } | null;

type Membership = {
  tenantUserId: string;
  tenantId: string;
  tenantName: string | null;
  status: string;
  joinedAt: string | null;
  invitedAt: string | null;
  removedAt: string | null;
};

type Employee = {
  userId: string;
  name: string;
  email: string;
  firstSeenAt: string | null;
  membership: Membership | null;
};

type EmployeeList = {
  data: Employee[];
  total: number;
  limit: number;
  offset: number;
  tenantId: string | null;
};

type Tenant = {
  id: string;
  slug: string;
  name: string;
  status: string;
  createdAt: string | null;
  updatedAt: string | null;
  memberCount: number;
  activeMemberCount: number;
};

type Member = {
  tenantUserId: string;
  userId: string;
  name: string;
  email: string;
  status: string;
  joinedAt: string | null;
  invitedAt: string | null;
  removedAt: string | null;
  createdAt: string | null;
};

const EMPTY = "—";
const PAGE_SIZE = 25;
const inputClass = "w-full rounded-md border px-3 py-2";

const STATUS_LABEL: Record<string, string> = {
  active: "Aktif",
  invited: "Diundang",
  suspended: "Ditangguhkan",
  removed: "Dikeluarkan",
  none: "Belum anggota",
};

const STATUS_TONE: Record<string, string> = {
  active: "ok",
  invited: "wait",
  suspended: "hold",
  removed: "closed",
  none: "hold",
};

const TENANT_STATUS_LABEL: Record<string, string> = {
  active: "Aktif",
  suspended: "Ditangguhkan",
  archived: "Diarsipkan",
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

/** Label turunan §5.1 — sama seperti BE: `removedAt` menang atas status. */
function derivedLabel(membership: Membership | Member | null | undefined): string {
  if (!membership) return "none";
  if (membership.removedAt) return "removed";
  return membership.status || "none";
}

function StatusBadge({ derived }: { derived: string }) {
  return (
    <span className="hse-badge" data-tone={STATUS_TONE[derived] ?? "hold"}>
      {STATUS_LABEL[derived] ?? derived}
    </span>
  );
}

/** Pesan error BE yang aman ditampil: message + issues bila ada. */
function errorText(result: { status: number; data: any }, fallback: string): string {
  const err = result.data?.error;
  if (!err?.message) {
    if (result.status === 404) return "Data tidak ditemukan.";
    if (result.status === 409) return "Perubahan ditolak karena konflik data. Muat ulang lalu coba lagi.";
    if (result.status === 503) return "Database admin belum dikonfigurasi. Hubungi administrator.";
    if (result.status === 0) return "Tidak dapat terhubung ke server. Coba lagi.";
    return fallback;
  }
  const details = err.details as Record<string, unknown> | undefined;
  const issues = Array.isArray(details?.issues)
    ? (details.issues as string[]).join(", ")
    : "";
  return issues ? `${err.message} (${issues})` : String(err.message);
}

/** Terjemahan status auth — sama seperti guard layout (401/403/503). */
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

function ToastCard({ toast }: { toast: Toast }) {
  if (!toast) return null;
  return (
    <div className="card" role={toast.kind === "error" ? "alert" : "status"}>
      <p
        className={
          toast.kind === "error"
            ? "text-sm font-medium text-red-700 dark:text-red-300"
            : "text-sm font-medium text-teal-700 dark:text-teal-300"
        }
      >
        {toast.text}
      </p>
    </div>
  );
}

/**
 * Auto-refresh data-driven (§5.1): muat saat mount, saat tab terlihat lagi
 * (`visibilitychange`), dan tiap 30 detik HANYA saat tab terlihat.
 * Cleanup penuh saat unmount. Panggilan manual lewat tombol Muat ulang.
 */
function useAutoRefresh(reload: () => void | Promise<void>) {
  const reloadRef = useRef(reload);
  reloadRef.current = reload;
  useEffect(() => {
    void reloadRef.current();
    const onVisible = () => {
      if (document.visibilityState === "visible") void reloadRef.current();
    };
    document.addEventListener("visibilitychange", onVisible);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void reloadRef.current();
    }, 30_000);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
    };
  }, []);
}

/* ------------------------------- Karyawan -------------------------------- */

const EMPLOYEE_STATUS_OPTIONS = [
  { value: "", label: "Semua status" },
  { value: "active", label: STATUS_LABEL.active },
  { value: "invited", label: STATUS_LABEL.invited },
  { value: "suspended", label: STATUS_LABEL.suspended },
  { value: "removed", label: STATUS_LABEL.removed },
  { value: "none", label: STATUS_LABEL.none },
];

export function EmployeesPage() {
  const [toast, setToast] = useState<Toast>(null);
  const [qInput, setQInput] = useState("");
  const [statusInput, setStatusInput] = useState("");
  const [appliedQ, setAppliedQ] = useState("");
  const [appliedStatus, setAppliedStatus] = useState("");
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<Employee[] | null>(null);
  const [total, setTotal] = useState(0);
  const [pageError, setPageError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    const params = new URLSearchParams({
      limit: String(PAGE_SIZE),
      offset: String(offset),
    });
    if (appliedQ.trim()) params.set("q", appliedQ.trim());
    if (appliedStatus) params.set("status", appliedStatus);
    const result = await apiFetch<EmployeeList>(`/admin/employees?${params.toString()}`);
    if (redirectByStatus(result.status)) return;
    if (!result.ok) {
      const text = errorText(result, "Gagal memuat daftar karyawan.");
      setPageError(text);
      setToast({ kind: "error", text });
      setRows([]);
      setTotal(0);
      return;
    }
    setPageError(null);
    setRows(result.data?.data ?? []);
    setTotal(result.data?.total ?? 0);
  }, [appliedQ, appliedStatus, offset]);

  useAutoRefresh(reload);

  const applySearch = (event: React.FormEvent) => {
    event.preventDefault();
    setAppliedQ(qInput);
    setAppliedStatus(statusInput);
    setOffset(0);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <h1 className="text-2xl font-semibold">Karyawan</h1>
      <p className="muted">
        Akun yang sudah masuk lewat SSO Nathara. HSE hanya menampilkan akun yang
        sudah masuk — pengaturan akun (nama, email, kata sandi, MFA) dilakukan di
        Nathara SSO.
      </p>

      <ToastCard toast={toast} />

      <section className="card space-y-3">
        <form className="flex flex-wrap items-end gap-2" onSubmit={applySearch}>
          <label className="block flex-1 space-y-1 text-sm">
            <span className="font-medium">Cari nama/email</span>
            <input
              type="search"
              className={inputClass}
              value={qInput}
              maxLength={200}
              onChange={(e) => setQInput(e.target.value)}
              placeholder="Ketik lalu Enter"
            />
          </label>
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Status keanggotaan</span>
            <select
              className={inputClass}
              value={statusInput}
              onChange={(e) => setStatusInput(e.target.value)}
            >
              {EMPLOYEE_STATUS_OPTIONS.map((option) => (
                <option key={option.value || "all"} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn">
            Cari
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setToast(null);
              void reload();
            }}
          >
            Muat ulang
          </button>
        </form>

        {rows === null ? (
          <p className="muted">Memuat…</p>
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
          <p className="muted">
            Belum ada akun. Daftar muncul otomatis setelah pengguna masuk lewat
            SSO Nathara.
          </p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th className="py-2 pr-3">Nama</th>
                    <th className="py-2 pr-3">Email</th>
                    <th className="py-2 pr-3">Status keanggotaan</th>
                    <th className="py-2 pr-3">Organisasi</th>
                    <th className="py-2 pr-3">Bergabung</th>
                    <th className="py-2 pr-3">Pertama masuk</th>
                    <th className="py-2 pr-3">Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((employee) => {
                    const derived = derivedLabel(employee.membership);
                    return (
                      <tr key={employee.userId} className="border-t">
                        <td className="py-2 pr-3 font-medium">{str(employee.name)}</td>
                        <td className="py-2 pr-3">{str(employee.email)}</td>
                        <td className="py-2 pr-3">
                          <StatusBadge derived={derived} />
                        </td>
                        <td className="py-2 pr-3">
                          {str(employee.membership?.tenantName)}
                        </td>
                        <td className="py-2 pr-3">{dateLabel(employee.membership?.joinedAt)}</td>
                        <td className="py-2 pr-3">{dateLabel(employee.firstSeenAt)}</td>
                        <td className="py-2 pr-3">
                          <a
                            href={`/admin/organization?userId=${encodeURIComponent(employee.userId)}`}
                          >
                            Lihat di Organisasi
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="btn"
                disabled={offset <= 0}
                onClick={() => setOffset((value) => Math.max(0, value - PAGE_SIZE))}
              >
                Sebelumnya
              </button>
              <span className="text-sm muted">
                {total === 0 ? "0" : `${offset + 1}–${Math.min(offset + PAGE_SIZE, total)} dari ${total}`}
              </span>
              <button
                type="button"
                className="btn"
                disabled={offset + PAGE_SIZE >= total}
                onClick={() => setOffset((value) => value + PAGE_SIZE)}
              >
                Berikutnya
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}

/* ------------------------------- Organisasi ------------------------------ */

function memberRowStatus(member: Member): string {
  return derivedLabel(member);
}

function MemberRow({
  member,
  busy,
  onPatchStatus,
  onRemove,
}: {
  member: Member;
  busy: boolean;
  onPatchStatus: (member: Member, status: string) => void;
  onRemove: (member: Member) => void;
}) {
  const removed = Boolean(member.removedAt);
  const [status, setStatus] = useState(removed ? "active" : member.status);
  const derived = memberRowStatus(member);
  return (
    <tr className="border-t">
      <td className="py-2 pr-3 font-medium">{str(member.name)}</td>
      <td className="py-2 pr-3">{str(member.email)}</td>
      <td className="py-2 pr-3">
        <StatusBadge derived={derived} />
      </td>
      <td className="py-2 pr-3">{dateLabel(member.joinedAt)}</td>
      <td className="py-2 pr-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label={`Status ${member.name}`}
            className={inputClass}
            value={status}
            disabled={busy}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="active">Aktif</option>
            {!removed && <option value="invited">Diundang</option>}
            {!removed && <option value="suspended">Ditangguhkan</option>}
          </select>
          <button
            type="button"
            className="btn"
            disabled={busy || (!removed && status === member.status)}
            onClick={() => onPatchStatus(member, status)}
          >
            Ubah status
          </button>
          {!removed && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => onRemove(member)}
            >
              Keluarkan
            </button>
          )}
          {removed && <span className="text-sm muted">Dikeluarkan — aktifkan kembali untuk bergabung lagi.</span>}
        </div>
      </td>
    </tr>
  );
}

export function OrganizationPage() {
  const [toast, setToast] = useState<Toast>(null);
  const notify = useCallback((kind: "success" | "error", text: string) => {
    setToast({ kind, text });
  }, []);

  const [tenants, setTenants] = useState<Tenant[] | null>(null);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [meId, setMeId] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Form buat organisasi pertama.
  const [createName, setCreateName] = useState("Nathara");
  const [createSlug, setCreateSlug] = useState("nathara");
  const [createAddSelf, setCreateAddSelf] = useState(true);

  // Form ubah organisasi.
  const [editName, setEditName] = useState("");
  const [editStatus, setEditStatus] = useState("active");

  // Modal tambah anggota.
  const [addOpen, setAddOpen] = useState(false);
  const [addQ, setAddQ] = useState("");
  const [candidates, setCandidates] = useState<Employee[] | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [addStatus, setAddStatus] = useState("active");
  const preselectRef = useRef<string | null>(null);

  const tenant: Tenant | null = tenants && tenants.length > 0 ? tenants[0]! : null;

  const loadAll = useCallback(async () => {
    const tenantResult = await apiFetch<{ data: Tenant[]; total: number }>("/admin/tenants");
    if (redirectByStatus(tenantResult.status)) return;
    if (!tenantResult.ok) {
      const text = errorText(tenantResult, "Gagal memuat organisasi.");
      setPageError(text);
      notify("error", text);
      setTenants([]);
      setMembers([]);
      return;
    }
    setPageError(null);
    const tenantList = tenantResult.data?.data ?? [];
    setTenants(tenantList);
    const first = tenantList[0];
    if (!first) {
      setMembers([]);
      return;
    }
    const memberResult = await apiFetch<{ data: Member[]; total: number }>(
      `/admin/tenants/${first.id}/members?limit=100&offset=0`,
    );
    if (redirectByStatus(memberResult.status)) return;
    if (!memberResult.ok) {
      const text = errorText(memberResult, "Gagal memuat daftar anggota.");
      setPageError(text);
      notify("error", text);
      setMembers([]);
      return;
    }
    setMembers(memberResult.data?.data ?? []);
  }, [notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    let alive = true;
    void fetchGeneralMe().then((result) => {
      if (!alive) return;
      if (result.status === 200 && result.me) setMeId(result.me.user.id);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Sinkron form edit saat organisasi berubah (setelah buat/ubah/muat ulang).
  useEffect(() => {
    if (tenant) {
      setEditName(tenant.name);
      setEditStatus(tenant.status);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenant?.id, tenant?.name, tenant?.status]);

  // Tautan "Lihat di Organisasi" dari Karyawan: buka modal dengan user terpilih.
  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get("userId");
    if (!param || preselectRef.current === param) return;
    preselectRef.current = param;
    setAddOpen(true);
    void (async () => {
      const result = await apiFetch<EmployeeList>("/admin/employees?limit=100&offset=0");
      if (!result.ok) return;
      const found = (result.data?.data ?? []).find((row) => row.userId === param);
      if (found) {
        setCandidates([found]);
        setSelectedUserId(found.userId);
      }
    })();
  }, []);

  async function submitCreate(event: React.FormEvent) {
    event.preventDefault();
    const name = createName.trim();
    const slug = createSlug.trim();
    if (!name || !slug) {
      notify("error", "Nama dan slug organisasi wajib diisi.");
      return;
    }
    if (
      !window.confirm(
        `Buat organisasi "${name}" (slug: ${slug})?${createAddSelf ? " Anda akan otomatis menjadi anggota aktif." : ""}`,
      )
    ) {
      return;
    }
    setBusy(true);
    setToast(null);
    const result = await apiFetch("/admin/tenants", {
      method: "POST",
      body: JSON.stringify({ name, slug, addSelf: createAddSelf }),
    });
    setBusy(false);
    if (redirectByStatus(result.status)) return;
    if (!result.ok) {
      notify("error", errorText(result, "Gagal membuat organisasi."));
      return;
    }
    notify("success", "Organisasi berhasil dibuat.");
    await loadAll();
  }

  async function submitEdit(event: React.FormEvent) {
    event.preventDefault();
    if (!tenant) return;
    const name = editName.trim();
    if (!name || !editStatus) {
      notify("error", "Nama organisasi wajib diisi.");
      return;
    }
    const body: Record<string, string> = {};
    if (name !== tenant.name) body.name = name;
    if (editStatus !== tenant.status) body.status = editStatus;
    if (Object.keys(body).length === 0) {
      notify("error", "Tidak ada perubahan untuk disimpan.");
      return;
    }
    setBusy(true);
    setToast(null);
    const result = await apiFetch(`/admin/tenants/${tenant.id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    setBusy(false);
    if (redirectByStatus(result.status)) return;
    if (!result.ok) {
      notify("error", errorText(result, "Gagal mengubah organisasi."));
      return;
    }
    notify("success", "Organisasi berhasil diubah.");
    await loadAll();
  }

  async function searchCandidates(event?: React.FormEvent) {
    event?.preventDefault();
    setCandidates(null);
    const params = new URLSearchParams({ limit: "25", offset: "0" });
    if (addQ.trim()) params.set("q", addQ.trim());
    const result = await apiFetch<EmployeeList>(`/admin/employees?${params.toString()}`);
    if (redirectByStatus(result.status)) return;
    if (!result.ok) {
      notify("error", errorText(result, "Gagal mencari karyawan."));
      setCandidates([]);
      return;
    }
    setCandidates(result.data?.data ?? []);
  }

  async function submitAddMember(event: React.FormEvent) {
    event.preventDefault();
    if (!tenant || !selectedUserId) {
      notify("error", "Pilih karyawan terlebih dahulu.");
      return;
    }
    setBusy(true);
    setToast(null);
    const result = await apiFetch(`/admin/tenants/${tenant.id}/members`, {
      method: "POST",
      body: JSON.stringify({ userId: selectedUserId, status: addStatus }),
    });
    setBusy(false);
    if (redirectByStatus(result.status)) return;
    if (!result.ok) {
      notify("error", errorText(result, "Gagal menambahkan anggota."));
      return;
    }
    notify("success", "Anggota berhasil ditambahkan.");
    setAddOpen(false);
    setSelectedUserId(null);
    setCandidates(null);
    await loadAll();
  }

  async function addSelfAsMember() {
    if (!tenant || !meId) return;
    setBusy(true);
    setToast(null);
    const result = await apiFetch(`/admin/tenants/${tenant.id}/members`, {
      method: "POST",
      body: JSON.stringify({ userId: meId, status: "active" }),
    });
    setBusy(false);
    if (redirectByStatus(result.status)) return;
    if (!result.ok) {
      notify("error", errorText(result, "Gagal menambahkan diri sebagai anggota."));
      return;
    }
    notify("success", "Anda berhasil ditambahkan sebagai anggota organisasi.");
    await loadAll();
  }

  async function patchMemberStatus(member: Member, status: string) {
    if (!tenant) return;
    setBusy(true);
    setToast(null);
    const result = await apiFetch(
      `/admin/tenants/${tenant.id}/members/${member.tenantUserId}`,
      { method: "PATCH", body: JSON.stringify({ status }) },
    );
    setBusy(false);
    if (redirectByStatus(result.status)) return;
    if (!result.ok) {
      notify("error", errorText(result, "Gagal mengubah status anggota."));
      await loadAll();
      return;
    }
    notify("success", `Status ${member.name} berhasil diubah.`);
    await loadAll();
  }

  async function removeMember(member: Member) {
    if (!tenant) return;
    if (
      !window.confirm(
        `Keluarkan ${member.name} dari organisasi? Ia tidak akan bisa memakai ruang kerja sampai ditambahkan lagi.`,
      )
    ) {
      return;
    }
    setBusy(true);
    setToast(null);
    const result = await apiFetch(
      `/admin/tenants/${tenant.id}/members/${member.tenantUserId}`,
      { method: "DELETE" },
    );
    setBusy(false);
    if (redirectByStatus(result.status)) return;
    if (!result.ok) {
      notify("error", errorText(result, "Gagal mengeluarkan anggota."));
      await loadAll();
      return;
    }
    notify("success", `${member.name} berhasil dikeluarkan dari organisasi.`);
    await loadAll();
  }

  const actorIsMember =
    Boolean(meId) &&
    Boolean(members?.some((m) => m.userId === meId && !m.removedAt));

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <h1 className="text-2xl font-semibold">Organisasi</h1>
      <p className="muted">Kelola organisasi Nathara dan anggotanya.</p>

      <ToastCard toast={toast} />

      {tenants === null || (tenant && members === null) ? (
        <section className="card">
          <p className="muted">Memuat…</p>
        </section>
      ) : pageError ? (
        <section className="card space-y-2">
          <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-300">
            {pageError}
          </p>
          <button type="button" className="btn" onClick={() => void loadAll()}>
            Coba lagi
          </button>
        </section>
      ) : !tenant ? (
        <section className="card space-y-3">
          <h2 className="font-semibold">Buat organisasi pertama</h2>
          <p className="text-sm muted">
            HSE mendukung satu organisasi. Setelah dibuat, pengguna non-admin yang
            masuk akan otomatis terhubung ke organisasi ini.
          </p>
          <form className="space-y-3" onSubmit={(e) => void submitCreate(e)}>
            <label className="block space-y-1 text-sm">
              <span className="font-medium">Nama organisasi *</span>
              <input
                className={inputClass}
                value={createName}
                maxLength={120}
                required
                onChange={(e) => setCreateName(e.target.value)}
              />
            </label>
            <label className="block space-y-1 text-sm">
              <span className="font-medium">Slug *</span>
              <input
                className={inputClass}
                value={createSlug}
                maxLength={63}
                required
                onChange={(e) => setCreateSlug(e.target.value)}
              />
              <span className="text-xs muted">
                Huruf kecil, angka, dan tanda hubung. Slug tidak bisa diubah setelah
                organisasi dibuat.
              </span>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={createAddSelf}
                onChange={(e) => setCreateAddSelf(e.target.checked)}
              />
              <span>Tambahkan saya sebagai anggota</span>
            </label>
            <button type="submit" className="btn" disabled={busy}>
              {busy ? "Membuat…" : "Buat organisasi"}
            </button>
          </form>
        </section>
      ) : (
        <>
          {tenant.status !== "active" && (
            <section className="card space-y-2" role="alert">
              <p className="font-medium">Organisasi tidak aktif. Pengguna baru tidak akan otomatis terhubung.</p>
              <p className="text-sm">
                Status saat ini: {TENANT_STATUS_LABEL[tenant.status] ?? tenant.status}.
              </p>
            </section>
          )}

          <section className="card space-y-3">
            <h2 className="font-semibold">{tenant.name}</h2>
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              <div>
                <dt className="font-medium">Slug (tidak bisa diubah)</dt>
                <dd>{tenant.slug}</dd>
              </div>
              <div>
                <dt className="font-medium">Status</dt>
                <dd>
                  <span className="hse-badge" data-tone={tenant.status === "active" ? "ok" : "hold"}>
                    {TENANT_STATUS_LABEL[tenant.status] ?? tenant.status}
                  </span>
                </dd>
              </div>
              <div>
                <dt className="font-medium">Jumlah anggota</dt>
                <dd>{tenant.memberCount} (aktif: {tenant.activeMemberCount})</dd>
              </div>
              <div>
                <dt className="font-medium">Dibuat</dt>
                <dd>{dateLabel(tenant.createdAt)}</dd>
              </div>
            </dl>
            <form className="space-y-3" onSubmit={(e) => void submitEdit(e)}>
              <label className="block space-y-1 text-sm">
                <span className="font-medium">Nama organisasi *</span>
                <input
                  className={inputClass}
                  value={editName}
                  maxLength={120}
                  required
                  onChange={(e) => setEditName(e.target.value)}
                />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="font-medium">Status organisasi</span>
                <select
                  className={inputClass}
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value)}
                >
                  <option value="active">Aktif</option>
                  <option value="suspended">Ditangguhkan</option>
                  <option value="archived">Diarsipkan</option>
                </select>
                {editStatus === "archived" && (
                  <span className="text-xs text-red-700 dark:text-red-300">
                    Organisasi yang masih memiliki anggota aktif tidak bisa diarsipkan.
                  </span>
                )}
              </label>
              <div className="flex flex-wrap gap-2">
                <button type="submit" className="btn" disabled={busy}>
                  {busy ? "Menyimpan…" : "Simpan perubahan"}
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => {
                    setToast(null);
                    void loadAll();
                  }}
                >
                  Muat ulang
                </button>
              </div>
            </form>
          </section>

          {meId && !actorIsMember && (
            <section className="card space-y-2" role="alert">
              <p className="font-medium">Anda belum terdaftar sebagai anggota organisasi ini.</p>
              <p className="text-sm">
                Keanggotaan hanya memberi konteks organisasi untuk modul HSE Anda —
                keanggotaan tidak memberi peran admin. Hak admin tetap berasal dari
                akses SSO Anda.
              </p>
              <button type="button" className="btn" disabled={busy} onClick={() => void addSelfAsMember()}>
                Tambahkan saya
              </button>
            </section>
          )}

          <section className="card space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">Anggota</h2>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => {
                  setAddOpen(true);
                  setSelectedUserId(null);
                }}
              >
                Tambah anggota
              </button>
            </div>

            {addOpen && (
              <form className="space-y-3 border-t pt-3" onSubmit={(e) => void submitAddMember(e)}>
                <h3 className="font-medium">Tambah anggota dari Karyawan</h3>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="block flex-1 space-y-1 text-sm">
                    <span className="font-medium">Cari nama/email</span>
                    <input
                      type="search"
                      className={inputClass}
                      value={addQ}
                      maxLength={200}
                      onChange={(e) => setAddQ(e.target.value)}
                      placeholder="Ketik lalu Cari"
                    />
                  </label>
                  <button type="button" className="btn" disabled={busy} onClick={() => void searchCandidates()}>
                    Cari
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => {
                      setAddOpen(false);
                      setCandidates(null);
                      setSelectedUserId(null);
                    }}
                  >
                    Batal
                  </button>
                </div>

                {candidates === null ? (
                  <p className="text-sm muted">Klik Cari untuk menampilkan karyawan yang bisa ditambahkan.</p>
                ) : candidates.length === 0 ? (
                  <p className="text-sm muted">
                    Tidak ada karyawan yang cocok. Karyawan muncul setelah pengguna masuk lewat SSO.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {candidates.map((candidate) => {
                      const derived = derivedLabel(candidate.membership);
                      const alreadyMember = Boolean(
                        candidate.membership && !candidate.membership.removedAt,
                      );
                      return (
                        <li key={candidate.userId} className="flex flex-wrap items-center gap-3 text-sm">
                          <label className="flex items-center gap-2">
                            <input
                              type="radio"
                              name="member-user"
                              disabled={alreadyMember}
                              checked={selectedUserId === candidate.userId}
                              onChange={() => setSelectedUserId(candidate.userId)}
                            />
                            <span className="font-medium">{str(candidate.name)}</span>
                            <span>{str(candidate.email)}</span>
                          </label>
                          <StatusBadge derived={derived} />
                          {alreadyMember && <span className="muted">Sudah anggota</span>}
                        </li>
                      );
                    })}
                  </ul>
                )}

                <label className="block space-y-1 text-sm">
                  <span className="font-medium">Status keanggotaan</span>
                  <select
                    className={inputClass}
                    value={addStatus}
                    onChange={(e) => setAddStatus(e.target.value)}
                  >
                    <option value="active">Aktif</option>
                    <option value="invited">Diundang</option>
                  </select>
                  {addStatus === "invited" && (
                    <span className="text-xs muted">
                      Diundang tidak otomatis aktif saat pengguna masuk — aktifkan
                      secara manual dari daftar anggota bila sudah siap.
                    </span>
                  )}
                </label>
                <button type="submit" className="btn" disabled={busy || !selectedUserId}>
                  {busy ? "Menambah…" : "Tambahkan anggota"}
                </button>
              </form>
            )}

            {!members || members.length === 0 ? (
              <p className="muted">Belum ada anggota. Tambahkan dari daftar Karyawan.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr>
                      <th className="py-2 pr-3">Nama</th>
                      <th className="py-2 pr-3">Email</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Bergabung</th>
                      <th className="py-2 pr-3">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {members.map((member) => (
                      <MemberRow
                        key={member.tenantUserId}
                        member={member}
                        busy={busy}
                        onPatchStatus={(m, s) => void patchMemberStatus(m, s)}
                        onRemove={(m) => void removeMember(m)}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
