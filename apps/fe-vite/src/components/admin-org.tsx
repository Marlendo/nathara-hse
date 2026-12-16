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
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { apiFetch } from "../lib/api";
import { fetchGeneralMe } from "../lib/auth";
import {
  ButtonGroup,
  DataTable,
  EmptyState,
  FilterBar,
  FormField,
  PageHeader,
  Pagination as SharedPagination,
  StatusBadge,
  ToastCard,
  toneForStatus,
  type HseToastItem,
} from "./ui/shared";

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

function MembershipBadge({ derived }: { derived: string }) {
  return (
    <StatusBadge value={derived} tone={toneForStatus(derived)}>
      {STATUS_LABEL[derived] ?? derived}
    </StatusBadge>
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
      <PageHeader
        title="Karyawan"
        description="Akun yang sudah masuk lewat SSO Nathara. HSE hanya menampilkan akun yang sudah masuk — pengaturan akun (nama, email, kata sandi, MFA) dilakukan di Nathara SSO."
      />

      <ToastCard toast={toast} />

      <section className="card space-y-3">
        <FilterBar onSubmit={applySearch}>
          <FormField label="Cari nama/email" grow>
            <input
              type="search"
              className={inputClass}
              value={qInput}
              maxLength={200}
              onChange={(e) => setQInput(e.target.value)}
              placeholder="Ketik lalu Enter"
            />
          </FormField>
          <FormField label="Status keanggotaan">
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
          </FormField>
          <ButtonGroup>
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
          <EmptyState>
            Belum ada akun. Daftar muncul otomatis setelah pengguna masuk lewat
            SSO Nathara.
          </EmptyState>
        ) : (
          <>
            <DataTable
              columns={[
                { key: "name", label: "Nama" },
                { key: "email", label: "Email" },
                { key: "membership", label: "Status keanggotaan" },
                { key: "tenant", label: "Organisasi" },
                { key: "joined", label: "Bergabung" },
                { key: "firstSeen", label: "Pertama masuk" },
                { key: "action", label: "Aksi" },
              ]}
            >
              {rows.map((employee) => {
                const derived = derivedLabel(employee.membership);
                return (
                  <tr key={employee.userId}>
                    <td className="font-medium">{str(employee.name)}</td>
                    <td className="hse-table-cell-email">{str(employee.email)}</td>
                    <td>
                      <MembershipBadge derived={derived} />
                    </td>
                    <td>{str(employee.membership?.tenantName)}</td>
                    <td>{dateLabel(employee.membership?.joinedAt)}</td>
                    <td>{dateLabel(employee.firstSeenAt)}</td>
                    <td>
                      <a
                        href={`/admin/organization?userId=${encodeURIComponent(employee.userId)}`}
                      >
                        Lihat di Organisasi
                      </a>
                    </td>
                  </tr>
                );
              })}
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
    <tr>
      <td className="font-medium">{str(member.name)}</td>
      <td className="hse-table-cell-email">{str(member.email)}</td>
      <td>
        <MembershipBadge derived={derived} />
      </td>
      <td>{dateLabel(member.joinedAt)}</td>
      <td className="hse-table-cell-actions">
        <ButtonGroup>
          <select
            aria-label={`Status ${member.name}`}
            className="rounded-md border px-3 py-2"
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
        </ButtonGroup>
      </td>
    </tr>
  );
}

export function OrganizationPage() {
  // Toast pojok (shared ToastCard): tumpukan maks 3, terbaru menang.
  const [toasts, setToasts] = useState<HseToastItem[]>([]);
  const toastIdRef = useRef(0);
  const notify = useCallback((kind: "success" | "error", text: string) => {
    toastIdRef.current += 1;
    const id = `org-toast-${toastIdRef.current}`;
    setToasts((prev) => [...prev, { id, kind, text }].slice(-3));
  }, []);
  const dismissToast = useCallback((item: HseToastItem) => {
    setToasts((prev) =>
      prev.filter(
        (toast) =>
          (toast.id ?? `${toast.kind}:${toast.text}`) !==
          (item.id ?? `${item.kind}:${item.text}`),
      ),
    );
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

  // Form ubah organisasi (di dalam modal "Ubah data").
  const [editName, setEditName] = useState("");
  const [editStatus, setEditStatus] = useState("active");
  const [editOpen, setEditOpen] = useState(false);
  const editTitleId = useId();
  const editTriggerRef = useRef<HTMLButtonElement>(null);
  const editDialogRef = useRef<HTMLDivElement>(null);

  // Modal tambah anggota (state tombol, pola hse-modal existing).
  const [addOpen, setAddOpen] = useState(false);
  const addTitleId = useId();
  const addTriggerRef = useRef<HTMLButtonElement>(null);
  const addDialogRef = useRef<HTMLDivElement>(null);
  const [candidates, setCandidates] = useState<Employee[] | null>(null);
  const [candidatesError, setCandidatesError] = useState<string | null>(null);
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

  /**
   * Muat semua karyawan untuk dropdown tambah anggota dari endpoint yang
   * sudah ada (`GET /v1/admin/employees`, batas 100/halaman — ikuti
   * `total` sampai habis). Dipanggil saat form/modal dibuka, bukan saat
   * halaman dimuat. `preselectUserId` untuk tautan "Lihat di Organisasi".
   */
  const loadCandidates = useCallback(
    async (preselectUserId?: string | null) => {
      setCandidates(null);
      setCandidatesError(null);
      const all: Employee[] = [];
      const pageSize = 100;
      let offset = 0;
      for (;;) {
        const params = new URLSearchParams({
          limit: String(pageSize),
          offset: String(offset),
        });
        if (tenant?.id) params.set("tenantId", tenant.id);
        const result = await apiFetch<EmployeeList>(`/admin/employees?${params.toString()}`);
        if (redirectByStatus(result.status)) return;
        if (!result.ok) {
          const text = errorText(result, "Gagal memuat daftar karyawan.");
          setCandidatesError(text);
          notify("error", text);
          setCandidates([]);
          return;
        }
        const page = result.data?.data ?? [];
        all.push(...page);
        const total = result.data?.total ?? all.length;
        if (page.length === 0 || all.length >= total) break;
        offset += pageSize;
      }
      setCandidates(all);
      if (preselectUserId) {
        const found = all.find((row) => row.userId === preselectUserId);
        setSelectedUserId(found ? found.userId : null);
      }
    },
    [notify, tenant?.id],
  );

  const closeAddModal = useCallback(() => {
    if (busy) return;
    setAddOpen(false);
    setCandidates(null);
    setCandidatesError(null);
    setSelectedUserId(null);
  }, [busy]);
  const closeAddRef = useRef(closeAddModal);
  closeAddRef.current = closeAddModal;

  // Modal tambah anggota: fokus awal ke elemen pertama (dropdown karyawan),
  // trap Tab, Esc + klik backdrop = tutup (state lokal, URL tidak berubah),
  // scroll lock body, fokus kembali ke tombol pemicu saat tutup. Pola sama
  // dengan hse-create-modal; isi form tetap milik halaman ini.
  useEffect(() => {
    if (!addOpen) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    document.body.classList.add("hse-modal-open");
    const focusableItems = () =>
      Array.from(
        addDialogRef.current?.querySelectorAll<HTMLElement>(
          [
            "button:not([disabled])",
            "[href]",
            "input:not([disabled])",
            "select:not([disabled])",
            "textarea:not([disabled])",
            '[tabindex]:not([tabindex="-1"])',
          ].join(", "),
        ) ?? [],
      );
    const items = focusableItems();
    const initial =
      items.find(
        (el) =>
          el instanceof HTMLSelectElement ||
          el instanceof HTMLInputElement ||
          el instanceof HTMLTextAreaElement,
      ) ?? items[0];
    initial?.focus();
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeAddRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const visible = focusableItems();
      if (visible.length === 0) return;
      const first = visible[0];
      const last = visible[visible.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      const outside = !addDialogRef.current?.contains(active);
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
      (addTriggerRef.current ?? previouslyFocused)?.focus?.();
    };
    // tenant?.id: jalur ?userId= membuka modal sebelum tenant termuat;
    // efek jalan lagi saat dialog benar-benar ter-render.
  }, [addOpen, tenant?.id]);

  const closeEditModal = useCallback(() => {
    if (busy) return;
    setEditOpen(false);
  }, [busy]);
  const closeEditRef = useRef(closeEditModal);
  closeEditRef.current = closeEditModal;

  // Modal ubah data: fokus awal ke field pertama (nama organisasi), trap
  // Tab, Esc + klik backdrop = tutup (state lokal, URL tidak berubah),
  // scroll lock body, fokus kembali ke tombol "Ubah data" saat tutup.
  // Pola sama dengan modal tambah anggota di atas.
  useEffect(() => {
    if (!editOpen) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    document.body.classList.add("hse-modal-open");
    const focusableItems = () =>
      Array.from(
        editDialogRef.current?.querySelectorAll<HTMLElement>(
          [
            "button:not([disabled])",
            "[href]",
            "input:not([disabled])",
            "select:not([disabled])",
            "textarea:not([disabled])",
            '[tabindex]:not([tabindex="-1"])',
          ].join(", "),
        ) ?? [],
      );
    const items = focusableItems();
    const initial =
      items.find(
        (el) =>
          el instanceof HTMLInputElement ||
          el instanceof HTMLSelectElement ||
          el instanceof HTMLTextAreaElement,
      ) ?? items[0];
    initial?.focus();
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        closeEditRef.current();
        return;
      }
      if (event.key !== "Tab") return;
      const visible = focusableItems();
      if (visible.length === 0) return;
      const first = visible[0];
      const last = visible[visible.length - 1];
      if (!first || !last) return;
      const active = document.activeElement;
      const outside = !editDialogRef.current?.contains(active);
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
      (editTriggerRef.current ?? previouslyFocused)?.focus?.();
    };
  }, [editOpen]);

  // Tautan "Lihat di Organisasi" dari Karyawan: buka modal dengan user terpilih.
  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get("userId");
    if (!param || preselectRef.current === param) return;
    preselectRef.current = param;
    setAddOpen(true);
    void loadCandidates(param);
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
        `Buat organisasi "${name}" (slug: ${slug})?${createAddSelf ? " Anda akan ditambahkan sebagai anggota aktif." : ""}`,
      )
    ) {
      return;
    }
    setBusy(true);
    setToasts([]);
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
    setToasts([]);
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
    setEditOpen(false);
    await loadAll();
  }

  async function submitAddMember(event: React.FormEvent) {
    event.preventDefault();
    if (!tenant || !selectedUserId) {
      notify("error", "Pilih karyawan terlebih dahulu.");
      return;
    }
    setBusy(true);
    setToasts([]);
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
    setCandidatesError(null);
    await loadAll();
  }

  async function addSelfAsMember() {
    if (!tenant || !meId) return;
    setBusy(true);
    setToasts([]);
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
    setToasts([]);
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
    setToasts([]);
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

  const selectedCandidate =
    candidates?.find((candidate) => candidate.userId === selectedUserId) ?? null;

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader title="Organisasi" description="Kelola organisasi Nathara dan anggotanya." />

      <ToastCard toasts={toasts} onDismiss={dismissToast} />

      {tenants === null || (tenant && members === null) ? (
        <section className="card">
          <EmptyState>Memuat…</EmptyState>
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
            HSE mendukung satu organisasi. Setelah dibuat, tambahkan anggota
            secara manual dari daftar Karyawan — pengguna tidak terhubung
            sendiri saat masuk.
          </p>
          <form className="space-y-3" onSubmit={(e) => void submitCreate(e)}>
            <FormField label="Nama organisasi *">
              <input
                className={inputClass}
                value={createName}
                maxLength={120}
                required
                onChange={(e) => setCreateName(e.target.value)}
              />
            </FormField>
            <FormField
              label="Slug *"
              hint="Huruf kecil, angka, dan tanda hubung. Slug tidak bisa diubah setelah organisasi dibuat."
            >
              <input
                className={inputClass}
                value={createSlug}
                maxLength={63}
                required
                onChange={(e) => setCreateSlug(e.target.value)}
              />
            </FormField>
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
              <p className="font-medium">Organisasi tidak aktif. Keanggotaan hanya berubah lewat tambah/ubah anggota manual.</p>
              <p className="text-sm">
                Status saat ini: {TENANT_STATUS_LABEL[tenant.status] ?? tenant.status}.
              </p>
            </section>
          )}

          <section className="card space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">{tenant.name}</h2>
              <ButtonGroup>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => {
                    setToasts([]);
                    void loadAll();
                  }}
                >
                  Muat ulang
                </button>
                <button
                  ref={editTriggerRef}
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => {
                    setEditName(tenant.name);
                    setEditStatus(tenant.status);
                    setEditOpen(true);
                  }}
                >
                  Ubah data
                </button>
              </ButtonGroup>
            </div>
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              <div>
                <dt className="font-medium">Slug (tidak bisa diubah)</dt>
                <dd>{tenant.slug}</dd>
              </div>
              <div>
                <dt className="font-medium">Status</dt>
                <dd>
                  <StatusBadge tone={toneForStatus(tenant.status)}>
                    {TENANT_STATUS_LABEL[tenant.status] ?? tenant.status}
                  </StatusBadge>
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
                ref={addTriggerRef}
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => {
                  setAddOpen(true);
                  setSelectedUserId(null);
                  void loadCandidates();
                }}
              >
                Tambah anggota
              </button>
            </div>

            {!members || members.length === 0 ? (
              <EmptyState>Belum ada anggota. Tambahkan dari daftar Karyawan.</EmptyState>
            ) : (
              <DataTable
                columns={[
                  { key: "name", label: "Nama" },
                  { key: "email", label: "Email" },
                  { key: "status", label: "Status" },
                  { key: "joined", label: "Bergabung" },
                  { key: "action", label: "Aksi", className: "hse-table-cell-actions" },
                ]}
              >
                {members.map((member) => (
                  <MemberRow
                    key={member.tenantUserId}
                    member={member}
                    busy={busy}
                    onPatchStatus={(m, s) => void patchMemberStatus(m, s)}
                    onRemove={(m) => void removeMember(m)}
                  />
                ))}
              </DataTable>
            )}
          </section>
          {addOpen && (
            <div
              className="hse-modal-backdrop"
              onClick={(event) => {
                if (event.target === event.currentTarget) closeAddModal();
              }}
            >
              <div
                ref={addDialogRef}
                className="hse-modal-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby={addTitleId}
              >
                <header className="hse-modal-header">
                  <h2 id={addTitleId} className="hse-modal-title">
                    Tambah anggota dari Karyawan
                  </h2>
                  <button
                    type="button"
                    className="hse-modal-close"
                    aria-label="Tutup"
                    disabled={busy}
                    onClick={closeAddModal}
                  >
                    ×
                  </button>
                </header>
                <form className="hse-modal-form" onSubmit={(e) => void submitAddMember(e)}>
                  <div className="hse-modal-body">
                    <div className="space-y-3">
                      <FormField label="Karyawan *" grow>
                        <select
                          className={inputClass}
                          value={selectedUserId ?? ""}
                          disabled={busy || candidates === null || candidates.length === 0}
                          required
                          onChange={(e) => setSelectedUserId(e.target.value || null)}
                        >
                          <option value="" disabled>
                            {candidates === null
                              ? "Memuat karyawan…"
                              : candidatesError
                                ? "Gagal memuat karyawan"
                                : candidates.length === 0
                                  ? "Tidak ada karyawan"
                                  : "Pilih karyawan"}
                          </option>
                          {(candidates ?? []).map((candidate) => {
                            const inThisTenant = candidate.membership
                              ? !tenant || candidate.membership.tenantId === tenant.id
                              : false;
                            const alreadyMember = Boolean(
                              candidate.membership && !candidate.membership.removedAt && inThisTenant,
                            );
                            const removedMember = Boolean(
                              candidate.membership?.removedAt && inThisTenant,
                            );
                            const suffix = alreadyMember
                              ? " (Sudah anggota)"
                              : removedMember
                                ? " (Dikeluarkan)"
                                : "";
                            return (
                              <option
                                key={candidate.userId}
                                value={candidate.userId}
                                disabled={alreadyMember || removedMember}
                              >
                                {`${str(candidate.name)} — ${str(candidate.email)}${suffix}`}
                              </option>
                            );
                          })}
                        </select>
                      </FormField>

                      {candidates === null ? (
                        <EmptyState>Memuat daftar karyawan…</EmptyState>
                      ) : candidatesError ? (
                        <div className="space-y-2">
                          <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-300">
                            {candidatesError}
                          </p>
                          <button
                            type="button"
                            className="btn"
                            disabled={busy}
                            onClick={() => void loadCandidates()}
                          >
                            Coba lagi
                          </button>
                        </div>
                      ) : candidates.length === 0 ? (
                        <EmptyState>
                          Belum ada karyawan. Karyawan muncul setelah pengguna masuk lewat SSO.
                        </EmptyState>
                      ) : selectedCandidate ? (
                        <p className="flex flex-wrap items-center gap-2 text-sm">
                          <span className="font-medium">{str(selectedCandidate.name)}</span>
                          <span>{str(selectedCandidate.email)}</span>
                          <MembershipBadge derived={derivedLabel(selectedCandidate.membership)} />
                          {selectedCandidate.membership && !selectedCandidate.membership.removedAt && (
                            <span className="muted">Sudah anggota</span>
                          )}
                        </p>
                      ) : null}

                      <FormField
                        label="Status keanggotaan"
                        hint={
                          addStatus === "invited"
                            ? "Diundang tidak otomatis aktif saat pengguna masuk — aktifkan secara manual dari daftar anggota bila sudah siap."
                            : undefined
                        }
                      >
                        <select
                          className={inputClass}
                          value={addStatus}
                          onChange={(e) => setAddStatus(e.target.value)}
                        >
                          <option value="active">Aktif</option>
                          <option value="invited">Diundang</option>
                        </select>
                      </FormField>
                    </div>
                  </div>
                  <footer className="hse-modal-footer">
                    <div className="hse-modal-actions">
                      <button
                        type="button"
                        className="btn hse-modal-btn-cancel"
                        disabled={busy}
                        onClick={closeAddModal}
                      >
                        Batal
                      </button>
                      <button
                        type="submit"
                        className="btn hse-modal-btn-save"
                        disabled={busy || !selectedUserId}
                      >
                        {busy ? "Menambah…" : "Tambahkan anggota"}
                      </button>
                    </div>
                  </footer>
                </form>
              </div>
            </div>
          )}
          {editOpen && (
            <div
              className="hse-modal-backdrop"
              onClick={(event) => {
                if (event.target === event.currentTarget) closeEditModal();
              }}
            >
              <div
                ref={editDialogRef}
                className="hse-modal-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby={editTitleId}
              >
                <header className="hse-modal-header">
                  <h2 id={editTitleId} className="hse-modal-title">
                    Ubah data organisasi
                  </h2>
                  <button
                    type="button"
                    className="hse-modal-close"
                    aria-label="Tutup"
                    disabled={busy}
                    onClick={closeEditModal}
                  >
                    ×
                  </button>
                </header>
                <form className="hse-modal-form" onSubmit={(e) => void submitEdit(e)}>
                  <div className="hse-modal-body">
                    <div className="space-y-3">
                      <FormField label="Nama organisasi *">
                        <input
                          className={inputClass}
                          value={editName}
                          maxLength={120}
                          required
                          onChange={(e) => setEditName(e.target.value)}
                        />
                      </FormField>
                      <label className="hse-field">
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
                    </div>
                  </div>
                  <footer className="hse-modal-footer">
                    <div className="hse-modal-actions">
                      <button
                        type="button"
                        className="btn hse-modal-btn-cancel"
                        disabled={busy}
                        onClick={closeEditModal}
                      >
                        Batal
                      </button>
                      <button
                        type="submit"
                        className="btn hse-modal-btn-save"
                        disabled={busy}
                      >
                        {busy ? "Menyimpan…" : "Simpan perubahan"}
                      </button>
                    </div>
                  </footer>
                </form>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
