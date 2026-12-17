# SA-HSE 0023 — Peta Alur Bisnis Nathara HSE (8 Alur, Analisa Read-Only)

> Status: **ANALISA SAJA** — NOL code/build/deploy, NOL prod write, NOL nilai secret, **NOL commit**.
> Tujuan: bahan flowchart human untuk 8 alur bisnis (1 insiden, 2 HIRA, 3 CAPA, 4 inspeksi, 5 people/training/PPE, 6 dokumen/compliance/jurnal/laporan, 7 peralatan, 8 akses/user).
> SSOT: `plan/sa_hse_0012_batch2.md` + code READ-ONLY `/home/marlendo/nathara/nathara-hse` (branch `hse-0011-vite-hono`).

## Sumber yang Dibaca (file:line)

- Enum status: `packages/db/src/schema/*.ts` (pgEnum) + `apps/be-hono/src/schemas/batch2.ts` (zod enum).
- Registry & permission: `apps/be-hono/src/lib/entity-registry.ts:71-141`, `apps/be-hono/src/lib/principal.ts:78-83,167-205`.
- Route generik: `apps/be-hono/src/routes/v1/entity.ts:57-207`.
- Guard: `apps/be-hono/src/middlewares/guard.ts:15-22`, `apps/be-hono/src/middlewares/auth.ts:24-72`.
- SSO/sesi: `apps/be-hono/src/routes/auth.ts`, `apps/be-hono/src/lib/provision.ts`, `apps/be-hono/src/lib/session.ts`.
- FE route + guard: `apps/fe-vite/src/router.tsx:267-304,383-402`.
- Worker (aktor sistem): `apps/worker/src/workers/scheduled.ts:32-61`, `apps/worker/src/lib/compliance-scanner.ts`, `apps/worker/src/lib/report-scheduler.ts`, `apps/worker/src/lib/equipment-maintenance-scanner.ts`.
- Constraint/trigger DB: `packages/db/drizzle/0005_production_cutover.sql:8557`, `packages/db/drizzle/0008_hazid_review_conditions_signatures.sql:178-213`, `packages/db/drizzle/0084_hazard_signing_usability.sql`.

## Temuan Kunci Sebelum Flow

1. **TIDAK ADA state machine transisi di kode.** Satu-satunya penegakan: (a) nilai enum valid via zod + pg enum, (b) permission `*.manage`/`*.read`, (c) filter tenant, (d) CSRF Origin/Referer untuk mutasi, (e) constraint/trigger DB tertentu. PATCH `/v1/:entity/:id` menerima **status apa pun → status apa pun** selama enum valid (`apps/be-hono/src/routes/v1/entity.ts:146-180`, `apps/be-hono/src/schemas/batch2.ts`).
2. **UI juga tidak membatasi transisi.** Detail page merender tombol untuk SEMUA nilai status (`apps/fe-vite/src/components/batch2-b22.tsx:346-377` → dipakai juga di `batch2-b23/b24/b25`).
3. **Satu-satunya penegakan status di DB**: `inspection_records_closed_locked_ck` (`status='closed'` wajib `locked=true`, `0005_production_cutover.sql:8557`) + trigger invalidasi tanda tangan HIRA (`0008...:178-213`).
4. **Kolom "sensitif" tidak bisa ditulis lewat API generik** — filter `/(password|secret|token|hash|apikey|api_key|credential|signature)/i` membuang `signatureAttachmentId`, `badgeToken`, dll. (`entity-registry.ts:177,262-263,289-290`). Artinya aksi tanda tangan/`badgeToken` **belum punya jalur tulis** di BE branch ini.
5. **Audit saat ini hanya log console** (`apps/be-hono/src/lib/audit.ts:1-17`) — belum ada baris audit ke DB untuk aksi bisnis; idempotency hanya untuk API key (`apps/be-hono/src/lib/idempotency.ts`).
6. **Error DB tidak dipetakan** di route generik: selain `ApiWriteError`, semua error → 500 `internal` (`entity.ts:40-44`). Jadi pelanggaran CHECK/UNIQUE tampil 500, bukan 400/409.

## Model Peran (admin + HSE)

- **Guard kanonis A1**: `role == 'admin' AND scope == 'HSE'` exact-match, case-sensitive (`apps/be-hono/src/middlewares/auth.ts:24-35`; `guard.ts:15-22`; nilai dari `HSE_REQUIRED_ROLE`/`HSE_REQUIRED_SCOPE`).
- **Sesi SSO A1 yang lolos** diberi `permissions: ["*"]` + `tenantId: null` (`principal.ts:167-186`) → semua entity read/write/patch/delete di registry lolos.
- **API key** (`Authorization: Bearer bhs_live_…`) tetap diterima dengan permission milik key, disaring terhadap `PERMISSION_CATALOGUE` (`principal.ts:73-83,124-165`), rate limit 600/menit.
- **G1 umum** (`requireGeneralSession` / `requireGeneralPrincipal`): semua user SSO dengan `sub` + email valid; permission tutup minimal `dashboard.read.mine`, `notification.read.own`, `search.read.mine`, `entity.read.mine` (`principal.ts:54-59`). Halaman bisnis tetap A1.
- **Default deny**: tanpa sesi/key → 401 jujur; sesi valid non-admin/HSE → 403 jelas + audit `sso.login.denied` (`guard.ts:15-22`); permission kurang → 403 (`entity.ts:46-55`).
- **Tidak ada peran baru** di branch ini; `admin`/`platform` UI dihapus (`apps/fe-vite/src/router.tsx:654-655`).

## Auth Kill-List (better-auth dimatikan)

- Jalur login lokal (`better-auth`, `bcryptjs`, password, magic-link, invite aktif, kiosk PIN, verify token) **dimatikan**; grep `better-auth|bcryptjs` di `apps/be-hono/src` + `apps/fe-vite/src` + `packages/auth/src` = **0 hit** saat analisa ini.
- `users` hanya menyimpan mapping `supabase_sub` unik + email + nama; kolom password dihapus (komentar `apps/be-hono/src/lib/provision.ts:1-5`).
- Stub fail-closed: `/sso/link` 404 (`routes/auth.ts:252-255`), `/invite/*`, `/verify/*`, `/kiosk`, `/equipment-kiosk` halaman tertutup (`router.tsx:350-375`).
- Pengganti: SSO Supabase prod (A1) + sesi cookie HMAC `hse-session`.

## SSO Contract (prod)

- Model B FINAL: PKCE S256 + state + nonce dibuat di BE; `client_id=smk3`; `redirect_uri` exact; scope kosong; exchange via edge token + `apikey` anon BE-only; **TANPA** `service_role` (`apps/be-hono/src/lib/flow.ts:1-11,42-62`).
- JWT RS256 diverifikasi via JWKS prod; cache **key-only TTL 10 menit**, skew ±60 detik, retry `kid` 1x (kontrak warisan SA-0011 §4, dipakai `lib/verify.ts`).
- Sesi aplikasi: cookie `hse-session` HMAC-SHA256, **12 jam**, sliding re-issue bila sisa **< 6 jam** (`lib/session.ts:1-9,96-150`). Cookie alur login 10 menit.
- Auto-provision: `sub` terikat → lanjut; email bebas → tautkan `sub` sekali; email terikat sub lain → tolak; tanpa baris → buat user baru HANYA bila guard A1 lolos (`provision.ts:52-133`).
- Revoke/refresh: **tidak ada cek revokasi token IdP setelah login** dan tidak ada refresh token IdP; sesi berakhir saat exp 12 jam / logout (cookie dihapus) / cookie tidak valid.

## API/DB Contract (ringkas)

### Endpoint entity generik (B2-1)

| Method | Path | Guard | Permission |
|---|---|---|---|
| GET | `/v1/:entity` | denyNonHseSession → requirePrincipal | `<module>.read...` |
| POST | `/v1/:entity` | + csrfGuard | `<module>.manage` |
| GET | `/v1/:entity/:id` | denyNonHseSession → requirePrincipal | read |
| PATCH | `/v1/:entity/:id` | + csrfGuard | = write/manage |
| DELETE | `/v1/:entity/:id` | + csrfGuard | `<module>.delete` (hanya incidents/documents/people/equipment) |

Entitas + permission: `entity-registry.ts:113-141` dan `71-111`. Body: objek 1–120 field, tanpa kunci sensitif (`schemas/v1.ts:19-44`). Validasi enum per entity B2-2..B2-5 (`schemas/batch2.ts:510-550`). Response menyembunyikan kolom sensitif (`entity-registry.ts:177-188`).

### Kode error yang mungkin

- `401 unauthorized` (tanpa sesi/key valid), `403 forbidden` (role/scope atau permission), `404 not_found` (entity/record/tenant tidak terlihat), `400 invalid_request` (param/body/enum/idempotency), `405 method_not_allowed` (read-only / tanpa permission method), `500 internal` (error DB termasuk CHECK/UNIQUE), `503` (R2/SSO/AI belum dikonfigurasi).

---

## Alur 1 — Insiden

**Aktor:** Admin/HSE (sesi A1, `*`), API key dengan `incidents.read.all`/`incidents.manage`/`incidents.delete`. Tidak ada aktor sistem yang mengubah status insiden di branch ini.

**Titik masuk:** `/incidents` (list + filter status + modal create), `/incidents/$id` (detail + tombol status), `/incidents/{classifications,injury-types,hours,flows,manage}`, ekspor `export.csv`/PDF, API `/v1/incidents[/:id]` (`router.tsx:423-429`, `batch2-b22.tsx:506-543`).

**State resmi (enum):**

| State | Sumber |
|---|---|
| `reported`, `under_investigation`, `pending_review`, `closed`, `reopened` | `incident_status` — `packages/db/src/schema/incidents.ts:51-57`; `batch2.ts:44-50` |
| Type: `injury`, `illness`, `near_miss`, `property_damage`, `environmental`, `security`, `other` | `incidents.ts:33-41` |
| Severity: `first_aid_only`, `medical_aid`, `lost_time`, `fatality`, `no_injury` | `incidents.ts:43-49` |
| Preventative step: `planned`, `in_progress`, `completed` | `incidents.ts:536-540` |
| Lost-time event: `off_work`, `restricted_duty`, `full_duty` | `incidents.ts:359-363` |

**Transisi yang diizinkan:**

| Dari → Ke | Trigger | Siapa | Ditegakkan oleh |
|---|---|---|---|
| state apa pun → state apa pun | `PATCH /v1/incidents/:id {"status": "..."}` | Admin/HSE atau API key `incidents.manage` | Hanya enum valid + permission + tenant + CSRF. **Tidak ada state machine.** |
| `reported` → `under_investigation` → `pending_review` → `closed` (konvensi) | Tombol UI semua status | Admin/HSE | Konvensi UI (`batch2-b22.tsx:346-377`), bukan kode |
| `closed` → `reopened` (konvensi) | Tombol UI | Admin/HSE | Konvensi UI |
| create | `POST /v1/incidents` | Admin/HSE / API key | zod `incidentWriteSchema` (`batch2.ts:52-93`); default DB `reported` (`incidents.ts:72`) |

**Diagram:**

```mermaid
flowchart TD
  A["Admin/HSE SSO A1"] --> P["/incidents list"]
  K["API key incidents.*"] --> API
  P --> G{"Guard BE"}
  G -->|"tanpa sesi/key"| E401["401 unauthorized"]
  G -->|"role/scope bukan admin+HSE"| E403["403 + audit sso.login.denied"]
  G -->|"permission kurang"| E403B["403 forbidden"]
  G -->|"lolos"| L["GET /v1/incidents"]
  L --> C["POST /v1/incidents (modal create)"]
  L --> D["/incidents/$id → GET /v1/incidents/:id"]
  D --> T["PATCH status"]
  T --> S1["reported"]
  S1 --> S2["under_investigation"]
  S2 --> S3["pending_review"]
  S3 --> S4["closed"]
  S4 --> S5["reopened"]
  T -.-> X["TANPA state machine: semua state → semua state selama enum valid"]
  D -.-> CA["CAPA manual via source_entity_type/id (tidak otomatis)"]
  D --> EX["Ekspor PDF/CSV"]
  D --> DEL["DELETE → soft delete deleted_at"]
```

**Efek samping / artefak:** audit log console saat ditolak; `Idempotency-Replayed` untuk API key; soft delete `deleted_at` (kolom ada via `softDelete`, `incidents.ts:180`); ekspor CSV/PDF; tidak ada notifikasi/CAPA otomatis; tidak ada signature insiden di branch ini.

**Cabang/kegagalan:** 401; 403 role/scope atau permission; 400 enum/uuid/body; 404 record/tenant; 500 bila constraint DB (mis. FK/unique) dilanggar; `DELETE` hanya bila `incidents.delete`.

**Gap/state yang tidak ada di kode (hipotesis):** status `investigation_complete`, `approved`, `rejected`, `overdue` tidak ada. `inProgress`/`locked` adalah boolean bebas PATCH, bukan state. Alur "investigasi → root cause → CAPA" tidak diotomasi di branch ini.

---

## Alur 2 — HIRA (Hazard Assessment / HazID)

**Aktor:** Admin/HSE; API key `hazid.*`; penandatangan internal (person/tenant user) dan eksternal — tetapi aksi tanda tangan **belum tersedia di BE branch ini**; sistem/DB trigger untuk invalidasi tanda tangan.

**Titik masuk:** `/hazard-assessments`, `/$id`, `/$id/signing/$revision`, `/sign/$signatureId`, `/{tasks,hazards,types,risk-matrix,flows,manage}`, API `/v1/hazard-assessments[/:id]`, `GET /v1/hazard-assessments/:id/signatures`, ekspor (`router.tsx:444-447`, `batch2-b22.tsx:615-668`, `routes/v1/hazard-signatures.ts:62-163`).

**State resmi (enum):**

| State | Sumber |
|---|---|
| Review: `pending`, `approved`, `rejected` | `hazid_review_status` — `packages/db/src/schema/hazid-assessments.ts:51`; `batch2.ts:139` |
| Signature type: `internal`, `external` | `hazid-assessments.ts:49` |
| PPE answer: `yes`, `no`, `na` | `hazid-assessments.ts:50` |
| `signingRevision` integer 1..10.000; `locked` boolean; `inProgress` boolean | `batch2.ts:152-156` |
| Baris tanda tangan: `requestedAt`, `requestExpiresAt`, `signedAt`, `signatureAttachmentId` | tabel `hazid_assessment_signatures` (dibaca roster `hazard-signatures.ts:93-157`) |

**Transisi yang diizinkan:**

| Dari → Ke | Trigger | Siapa | Ditegakkan oleh |
|---|---|---|---|
| review `pending` ↔ `approved` ↔ `rejected` (bebas) | `PATCH /v1/hazard-assessments/:id {"reviewStatus": "..."}` | Admin/HSE / API key `hazid.manage` | Enum + permission. Tidak ada state machine. |
| revision `n` → `n+1` | PATCH `signingRevision`, atau fungsi DB `advance_hazid_signing_revision` | Admin/HSE (PATCH); fungsi DB tidak diekspos BE | `batch2.ts:152`; fungsi di `0008...`/`0061...` |
| tanda tangan requested → signed | isi `signedAt` + `signatureAttachmentId` | Penandatangan | **TIDAK ADA jalur tulis di BE branch ini** (POST signatures belum diport; kolom `signature*` difilter API generik) |
| konten berubah → semua signature revision aktif invalid | UPDATE tabel konten HIRA / form response | Sistem | Trigger `hazid_*_invalidate_signatures` (`0008...:178-213`, `0084...`) + outbox hapus attachment |

**Diagram:**

```mermaid
flowchart TD
  A["Admin/HSE"] --> P["/hazard-assessments"]
  P --> G{"Guard + permission hazid.*"}
  G -->|"gagal"| E["401 / 403 / 404"]
  G -->|"lolos"| D["Detail /$id"]
  D --> R["PATCH reviewStatus"]
  R --> R1["pending"]
  R1 --> R2["approved"]
  R1 --> R3["rejected"]
  R2 --> R1
  R3 --> R1
  D --> V["PATCH signingRevision n → n+1"]
  D --> S["GET /:id/signatures (roster read-only)"]
  S --> SO["signed / total / revision / locked"]
  D -.-> SIG["Aksi SIGN: BELUM ADA di BE (gap)"]
  D --> CH["Konten HIRA berubah"]
  CH --> TR["Trigger DB: invalidate signatures + hapus attachment via outbox"]
  TR --> V
```

**Efek samping / artefak:** roster tanda tangan dengan capability attachment HMAC 10 menit (`hazard-signatures.ts:50-60`, `attachments.ts:22-45`); `Cache-Control: private, no-store`; invalidasi tanda tangan + outbox penghapusan objek R2 saat konten berubah; PDF signed version/ekspor; `locked` hanya ditampilkan, tidak memblok PATCH.

**Cabang/kegagalan:** 401/403/404; 400 query roster/body; 500 roster gagal; capability 503 bila `HSE_APP_SECRET` tidak dikonfigurasi; signature request expired (`requestExpiresAt`) hanya ditampilkan, tidak mengubah state.

**Gap/state yang tidak ada di kode (hipotesis):** tidak ada status assessment `draft`/`submitted`/`signed`/`closed`; tidak ada status tanda tangan `pending`/`signed`/`expired` sebagai enum (hanya timestamp); tidak ada aksi reject signature; `approved` review tidak mengunci tanda tangan (review/lock dikecualikan dari invalidasi).

---

## Alur 3 — CAPA (Corrective Action)

**Aktor:** Admin/HSE; API key `ca.*`; sistem hanya membaca status CAPA untuk compliance (`packages/compliance/src/evaluate.ts:1194`).

**Titik masuk:** `/corrective-actions`, `/$id`, `/$id/print`, `/new`, `/flows`, `/manage`, laporan `/reports/{aging,by-assignee,by-source,overdue}`, API `/v1/corrective-actions[/:id]`, ekspor PDF/CSV (`router.tsx:432-441`, `batch2-b22.tsx:549-610`).

**State resmi (enum):**

| State | Sumber |
|---|---|
| `open`, `in_progress`, `pending_verification`, `closed`, `cancelled` | `corrective_action_status` — `packages/db/src/schema/corrective-actions.ts:32-38`; `batch2.ts:97-103` |
| Severity: `low`, `medium`, `high`, `critical` | `corrective-actions.ts:25-30` |
| Source: `inspection`, `incident`, `near_miss`, `observation`, `audit`, `jsha`, `other` | `corrective-actions.ts:40-48` |
| Complete step kind: `action_taken`, `verification`, `signature` | `corrective-actions.ts:50-54` |

**Transisi yang diizinkan:**

| Dari → Ke | Trigger | Siapa | Ditegakkan oleh |
|---|---|---|---|
| state apa pun → state apa pun | `PATCH /v1/corrective-actions/:id {"status": "..."}` | Admin/HSE / API key `ca.manage` | Enum + permission. Tidak ada state machine. |
| `open` → `in_progress` → `pending_verification` → `closed` (konvensi) | Tombol UI | Admin/HSE | Konvensi UI |
| `*` → `cancelled` (konvensi) | Tombol UI | Admin/HSE | Konvensi UI |
| create | `POST /v1/corrective-actions` | Admin/HSE / API key | `correctiveActionWriteSchema` (`batch2.ts:114-136`) |
| verifikasi | PATCH `verifiedByTenantUserId`, `verificationNotes`, `closedAt` | Admin/HSE | Field biasa; `verificationRequired` tidak dipaksa |

**Diagram:**

```mermaid
flowchart TD
  A["Admin/HSE"] --> P["/corrective-actions"]
  P --> G{"Guard + permission ca.*"}
  G -->|"gagal"| E["401 / 403 / 404"]
  G -->|"lolos"| L["List + create"]
  L --> D["Detail /$id"]
  D --> T["PATCH status"]
  T --> S1["open"]
  S1 --> S2["in_progress"]
  S2 --> S3["pending_verification"]
  S3 --> S4["closed"]
  S1 --> S5["cancelled"]
  S2 --> S5
  S3 --> S5
  S4 --> S1
  T -.-> X["TANPA state machine: semua ↔ semua"]
  D --> PR["Print PDF / ekspor CSV"]
  D -.-> SRC["Sumber manual: source_entity_type/id (insiden/inspeksi)"]
  S1 -.-> COMP["Dibaca compliance: open/in_progress/pending_verification = belum selesai"]
```

**Efek samping / artefak:** print PDF (`/corrective-actions/$id/print`); laporan aging/by-assignee/by-source/overdue; ekspor CSV/PDF; CAPA berstatus `open|in_progress|pending_verification` dihitung sebagai compliance outstanding (`evaluate.ts:1194`); tidak ada CAPA otomatis dari insiden/inspeksi.

**Cabang/kegagalan:** 401/403/400/404/500; DELETE tidak tersedia untuk CAPA (405); `dueOn` lewat tidak mengubah status (overdue = derivasi laporan, bukan state).

**Gap/state yang tidak ada di kode (hipotesis):** `rejected`, `overdue`, `verified` bukan status. Langkah penyelesaian (`ca_complete_steps`) hanya ada di schema (`corrective-actions.ts:200`), tidak diekspos API.

---

## Alur 4 — Inspeksi

**Aktor:** Admin/HSE; API key `inspections.*`; tidak ada worker yang mengubah status inspeksi.

**Titik masuk:** `/inspections` + anak (10 rute), API `/v1/inspections[/:id]`, ekspor PDF/CSV (`router.tsx` grup B2-3, `batch2-b23.tsx`, `entity-registry.ts:115`).

**State resmi (enum):**

| State | Sumber |
|---|---|
| `draft`, `in_progress`, `submitted`, `closed` | `inspection_record_status` — `packages/db/src/schema/inspection-records.ts:29-34`; `batch2.ts:160` |
| `locked` boolean; `submittedAt/By`, `closedAt/By`; customer signature fields | `batch2.ts:162-186` |

**Transisi yang diizinkan:**

| Dari → Ke | Trigger | Siapa | Ditegakkan oleh |
|---|---|---|---|
| state apa pun → state apa pun | `PATCH /v1/inspections/:id {"status": "..."}` | Admin/HSE / API key `inspections.manage` | Enum + permission |
| → `closed` | PATCH `status=closed` **wajib** `locked=true` | Admin/HSE | **CHECK DB** `inspection_records_closed_locked_ck` (`0005_production_cutover.sql:8557`) |
| `closed` → keluar | PATCH status lain (locked tetap) | Admin/HSE | Tidak dilarang; hanya syarat saat closed |
| create | `POST /v1/inspections` | Admin/HSE / API key | `inspectionWriteSchema` |

**Diagram:**

```mermaid
flowchart TD
  A["Admin/HSE"] --> P["/inspections"]
  P --> G{"Guard + permission inspections.*"}
  G -->|"gagal"| E["401 / 403 / 404"]
  G -->|"lolos"| L["List + create"]
  L --> D["Detail /$id"]
  D --> T["PATCH status"]
  T --> S1["draft"]
  S1 --> S2["in_progress"]
  S2 --> S3["submitted"]
  S3 --> S4["closed"]
  T -.-> X["TANPA state machine: semua ↔ semua"]
  T --> C{"status = closed ?"}
  C -->|"locked = false"| ERR["500 internal (CHECK 23514)"]
  C -->|"locked = true"| S4
  D --> EX["Ekspor PDF/CSV"]
```

**Efek samping / artefak:** `submittedAt/submittedBy`, `closedAt/closedBy`, customer signature fields adalah field bebas; ekspor; tidak ada CAPA otomatis; kriteria/answer inspeksi ada di tabel anak tetapi tidak diekspos registry.

**Cabang/kegagalan:** 401/403/400/404; menutup tanpa `locked` → 500 (error DB tidak dipetakan); `deletedAt` tidak ada di inspeksi (DELETE tidak tersedia → 405).

**Gap/state yang tidak ada di kode (hipotesis):** `approved`, `rejected`, `overdue` tidak ada. Penutupan tidak mewajibkan `closedAt/closedBy` terisi.

---

## Alur 5 — People / Training / PPE

**Aktor:** Admin/HSE; API key `people.*`, `training.*`, `ppe.*`; sistem (compliance scanner) membaca tanggal kedaluwarsa training/PPE.

**Titik masuk:** `/people` (17 rute), `/training` (30 rute), `/ppe` (13 rute), API `/v1/people`, `/v1/training`, `/v1/ppe`, badge read `GET /v1/people/:id/badge`, ekspor badge/sertifikat/wallet-card (`router.tsx` grup B2-4, `batch2-b24.tsx`, `people-badges.ts:31-45`, `entity-registry.ts:117-122`).

**State resmi (enum):**

| Entitas | State | Sumber |
|---|---|---|
| People | `active`, `inactive`, `terminated` | `people_status` — `packages/db/src/schema/org.ts:138`; `batch2.ts:278` |
| Training record | source `class`, `self_paced`, `evaluator`, `external_upload`, `migrated`; certificate `auto`, `photo` | `training.ts:225-231`; `batch2.ts:312-319` |
| Training class attendance | `registered`, `attended`, `no_show`, `cancelled` | `training.ts:142-147` |
| PPE item | `in_stock`, `issued`, `returned`, `out_of_service`, `discarded`, `expired` | `ppe.ts:52-62`; `batch2.ts:340-347` |
| PPE issue action | `issue`, `return`, `replace`, `mark_out_of_service`, `return_to_service`, `return_to_stock`, `expire`, `discard` | `ppe.ts:125-134` |
| PPE inspection | kind `pre_use`, `annual`; result `pass`, `fail`, `n_a`; status `in_progress`, `submitted` | `ppe.ts:183-186` |
| PPE issue report | `open`, `resolved`, `replaced` | `ppe.ts:381` |

**Transisi yang diizinkan:**

| Dari → Ke | Trigger | Siapa | Ditegakkan oleh |
|---|---|---|---|
| People/PPE item/training record: field apa pun | `PATCH` entity terkait | Admin/HSE / API key `*.manage` | Enum + permission |
| PPE `in_stock` ↔ `issued` ↔ `returned`; → `out_of_service`/`discarded`/`expired` (konvensi) | PATCH `status` PPE item | Admin/HSE | Konvensi; enum valid |
| PPE issue action (issue/return/...) | Aksi khusus tabel `ppe_issues` | Admin/HSE | **TIDAK ADA endpoint di BE branch ini** (hanya schema + seed) |
| PPE inspection `in_progress` → `submitted` | Aksi inspeksi PPE | Admin/HSE | **TIDAK ADA endpoint di BE branch ini** |
| Training record dibuat/expires | POST/PATCH `training` | Admin/HSE | `trainingRecordWriteSchema`; tanggal `expiresOn` |
| People terminated | PATCH `status=terminated` + `terminationDate` | Admin/HSE | Field bebas |

**Diagram:**

```mermaid
flowchart TD
  A["Admin/HSE"] --> P["/people · /training · /ppe"]
  P --> G{"Guard + permission"}
  G -->|"gagal"| E["401 / 403 / 404"]
  G -->|"lolos"| L["List + create + detail"]
  L --> H["People: active ↔ inactive ↔ terminated"]
  L --> T["Training record: source + completedOn + expiresOn"]
  L --> Q["PPE item: in_stock ↔ issued ↔ returned → out_of_service / discarded / expired"]
  L -.-> GAP["PPE issue / PPE inspection / training class: BELUM ADA endpoint (gap)"]
  T -.-> C["Compliance scanner: training expiry → pending/expiring/overdue"]
  Q -.-> C2["Compliance scanner: ppe_inspection cadence"]
  L --> B["Badge read / sertifikat / wallet card export"]
  H --> X["Terminated → tidak dihitung compliance?"]
```

**Efek samping / artefak:** badge read (tanpa `badgeToken`); PDF badge/sertifikat/wallet; compliance status dari training record/PPE inspection; soft delete people; audit console.

**Cabang/kegagalan:** 401/403/400/404/500; `signatureAttachmentId` people tidak bisa ditulis lewat API generik (filter sensitif); `userId` people bertipe text; badge butuh `people.manage`.

**Gap/state yang tidak ada di kode (hipotesis):** tidak ada status training `expired` (dihitung compliance), tidak ada status PPE inspection `failed` (result terpisah), tidak ada status people `on_leave`/`contractor`.

---

## Alur 6 — Dokumen / Compliance / Jurnal / Laporan

**Aktor:** Admin/HSE; API key `documents.*`, `compliance.*`, `journals.*`, `reports.*`; **sistem/worker** (compliance scan, escalation, digest, report scheduler, email/PDF worker).

**Titik masuk:** `/documents` (16), `/compliance` (8), `/journals` (6), `/reports` (12), API `/v1/{documents,compliance,compliance-obligations,journals,reports,report-schedules,report-runs,document-books,document-types,document-categories}`, unduh `GET /v1/documents/:id/master`, `GET /v1/documents/:id/versions/:versionId/download`, ekspor (`router.tsx` grup B2-5, `batch2-b25.tsx`, `document-downloads.ts:1-18`, `entity-registry.ts:119-140`).

**State resmi (enum):**

| Entitas | State | Sumber |
|---|---|---|
| Dokumen | `draft`, `published`, `archived`, `under_review` | `document_status` — `documents.ts:38-43`; `batch2.ts:373` |
| Versi dokumen | `version` + `publishedAt` (timestamp, bukan enum) | `documents.ts:107` |
| Review dokumen | outcome `approved_no_change`, `updated`, `retired`; status `in_progress`, `completed` | `documents.ts:318-324` |
| Buku dokumen | `draft`, `published` | `documents.ts:379` |
| Compliance obligation | `active`, `paused`, `archived` | `compliance_obligation_status` — `compliance.ts:79-83`; `batch2.ts:415` |
| Compliance status row | `pending`, `booked`, `in_progress`, `completed`, `overdue`, `expiring`, `waived`, `not_applicable` | `compliance.ts:85-94` |
| Compliance dispatch | `queued`, `enqueued`, `skipped`, `failed` | `compliance.ts:96-101` |
| Jurnal | `draft`, `submitted`, `archived` | `journal_entry_status` — `journals.ts:37`; `batch2.ts:437` |
| Report definition | `state` text bebas (seed: `published`) | `reports.ts:39`; `batch2.ts:466-476` |
| Report run | `queued`, `running`, `succeeded`, `failed`; trigger `scheduled`, `manual` | `reports.ts:155-161` |
| Report delivery | `queued`, `enqueued`, `sent`, `failed` | `reports.ts:242-247` |

**Catatan penting:** `/v1/compliance` **memetakan tabel `documents`**, bukan `compliance_obligations` (kontrak legacy, `entity-registry.ts:120,525`). Kewajiban kepatuhan ada di `/v1/compliance-obligations`.

**Transisi yang diizinkan:**

| Dari → Ke | Trigger | Siapa | Ditegakkan oleh |
|---|---|---|---|
| Dokumen: state apa pun → state apa pun | PATCH `/v1/documents/:id` | Admin/HSE / `documents.manage` | Enum + permission; tidak ada state machine |
| Versi dipublikasikan | Isi `document_versions.publishedAt` | Tidak ada jalur API di branch ini | **Tidak ada endpoint versi di registry**; hanya unduh versi (`document-downloads.ts`); pembuatan versi ada di alur lama/seed |
| Acknowledgment dokumen | Insert session + acknowledgment | User | **Tidak ada endpoint di BE branch ini**; tabel ada (`documents.ts:185,248`) |
| Review dokumen `in_progress` → `completed` | Aksi review | Admin/HSE | **Tidak ada endpoint**; tabel ada |
| Jurnal `draft` → `submitted` → `archived` | PATCH `/v1/journals/:id` | Admin/HSE / `journals.manage` | Enum + permission |
| Compliance obligation `active` ↔ `paused` → `archived` | PATCH `/v1/compliance-obligations/:id` | Admin/HSE / `compliance.assign` | Enum + permission |
| Compliance status row dihitung ulang | Cron worker `compliance_scan` | Sistem | `packages/compliance/src/evaluate.ts:85,119-134`; `apps/worker/src/workers/scheduled.ts:32-40` |
| Dispatch `queued` → `enqueued`/`skipped`/`failed` | Worker | Sistem | `compliance-dispatch-lifecycle` |
| Report run `queued` → `running` → `succeeded`/`failed` | Worker report scheduler | Sistem | `apps/worker/src/lib/report-scheduler.ts`, `workers/reports.ts` |
| Delivery `queued` → `enqueued` → `sent`/`failed` | Worker email | Sistem | `reports.ts:242-247`, `workers/email.ts` |

**Diagram:**

```mermaid
flowchart TD
  A["Admin/HSE"] --> P["/documents · /compliance · /journals · /reports"]
  P --> G{"Guard + permission"}
  G -->|"gagal"| E["401 / 403 / 404"]
  G -->|"lolos"| D["CRUD via /v1/:entity"]
  D --> DOC["Dokumen: draft ↔ under_review ↔ published ↔ archived"]
  D --> JRN["Jurnal: draft → submitted → archived"]
  D --> OB["Obligation: active ↔ paused → archived"]
  DOC --> DL["Unduh master/versi dari R2: documents.manage / documents.read"]
  DOC -.-> VER["Versi baru / acknowledgment / review: BELUM ADA endpoint (gap)"]
  OB --> W["Worker cron compliance_scan"]
  W --> CS["Status row: pending / booked / in_progress / completed / overdue / expiring (+ waived / not_applicable manual)"]
  CS --> ESC["Escalation + digest → notifikasi/email"]
  D --> RPT["Report definition + schedule"]
  RPT --> RW["Worker scheduler → report_run queued → running → succeeded / failed"]
  RW --> DELV["Delivery queued → enqueued → sent / failed"]
  DELV --> MAIL["Email + PDF attachment"]
```

**Efek samping / artefak:** PDF/CSV ekspor; PDF laporan terjadwal + email; R2 `nathara-hse` untuk master/versi (BE-only, tanpa presigned ke FE); audit console ekspor; AI jurnal (`journals/ai`) **non-aktif default** → 503 bila `AI_API_*` tidak ada (`routes/assistant.ts`, gate).

**Cabang/kegagalan:** 401/403/400/404/500; 503 R2/AI belum dikonfigurasi; unduh master butuh `documents.manage`, versi unpublished butuh manage (bukan 403 bocor); versi published bisa `documents.read`.

**Gap/state yang tidak ada di kode (hipotesis):** tidak ada status dokumen `approved`/`effective`/`obsolete`; `state` report definition bukan enum; `waived`/`not_applicable` ada di enum DB tetapi tidak dihasilkan `evaluate.ts` (hanya manual/legacy); tidak ada endpoint acknowledgment/review/versi di BE branch ini.

---

## Alur 7 — Peralatan (Equipment)

**Aktor:** Admin/HSE; API key `equipment.*`; worker maintenance scanner; QR label read.

**Titik masuk:** `/equipment` + 33 anak (termasuk QR labels), API `/v1/equipment[/:id]`, `GET /v1/equipment/qr/labels`, ekspor fleet/inspections (`router.tsx` grup B2-3, `batch2-b23.tsx`, `equipment-labels.ts:31-45`, `entity-registry.ts:116`).

**State resmi (enum):**

| Entitas | State | Sumber |
|---|---|---|
| Equipment item | `in_service`, `out_of_service`, `in_repair`, `lost`, `retired` | `equipment_status` — `equipment.ts:75-81`; `batch2.ts:189-195` |
| Ownership | `owned`, `rented`, `leased` | `equipment.ts:83` |
| Checkout condition | `good`, `fair`, `damaged`, `unusable` | `equipment-checkin-out.ts:27-32` |
| Work order | `open`, `assigned`, `in_progress`, `awaiting_parts`, `repaired`, `verified`, `closed`, `cancelled` | `equipment.ts:314-323` |
| Maintenance dispatch | `queued`, `enqueued`, `failed` | `equipment-maintenance.ts:157-161` |
| Service plan (dihitung) | `paused`, `needs_setup`, `upcoming`, `due`, `overdue` | `packages/db/src/equipment-service.ts:12-16,78-125` |

**Transisi yang diizinkan:**

| Dari → Ke | Trigger | Siapa | Ditegakkan oleh |
|---|---|---|---|
| Equipment item: state apa pun → state apa pun | PATCH `/v1/equipment/:id` | Admin/HSE / `equipment.manage` | Enum + permission |
| `lost` ↔ `in_service` (konvensi) | PATCH `status` + `isMissing`/`missingFoundAt` | Admin/HSE | Field bebas |
| Checkout open → returned | isi return timestamp | Tidak ada aktor via API branch ini | **Partial unique**: satu checkout terbuka per tenant/item (`equipment-checkout-uniqueness.test.ts:9`); **tidak ada endpoint checkout di BE branch ini** |
| Work order state apa pun → state apa pun | Aksi work order | Admin/HSE | **Tidak ada endpoint work order di BE branch ini** |
| Service due → maintenance dispatch `queued` → `enqueued`/`failed` | Worker maintenance scanner | Sistem | `equipment-maintenance-scanner.ts`, `equipment-maintenance-dispatch-policy` |
| QR label dibaca | GET `/v1/equipment/qr/labels?ids=...&token=...` | Admin/HSE / API key `equipment.read.site/all` | Token 11 char, 1..500 id, 409 bila token/scope expired |

**Diagram:**

```mermaid
flowchart TD
  A["Admin/HSE"] --> P["/equipment (33 rute)"]
  P --> G{"Guard + permission equipment.*"}
  G -->|"gagal"| E["401 / 403 / 404"]
  G -->|"lolos"| L["List + create + detail"]
  L --> S["PATCH status item"]
  S --> S1["in_service"]
  S1 --> S2["out_of_service"]
  S1 --> S3["in_repair"]
  S1 --> S4["lost"]
  S1 --> S5["retired"]
  S2 --> S1
  S3 --> S1
  S4 --> S1
  S -.-> X["TANPA state machine: semua ↔ semua"]
  L -.-> CK["Checkout open → returned: tabel ada + partial unique, endpoint BELUM ADA (gap)"]
  L -.-> WO["Work order 8 state: tabel ada, endpoint BELUM ADA (gap)"]
  L --> QR["GET /qr/labels (read JSON, non-PDF)"]
  L --> EX["Ekspor fleet/inspections PDF/CSV"]
  WO -.-> MS["Worker maintenance scanner: due → dispatch queued → enqueued / failed"]
```

**Efek samping / artefak:** labels JSON (PDF menyusul), ekspor PDF/CSV, pembaruan meter (`metersUpdatedAt`), fields missing/lost, dispatcher maintenance, audit console.

**Cabang/kegagalan:** 401/403/400/404/409 (QR token/scope expired), 500 DB; checkout kedua saat masih terbuka → unique violation (500 bila lewat route generik).

**Gap/state yang tidak ada di kode (hipotesis):** tidak ada status item `checked_out` (checkout tabel terpisah), tidak ada status `missing` (pakai `isMissing` boolean), tidak ada endpoint checkout/work order/inspection equipment di BE branch ini.

---

## Alur 8 — Akses / User (SSO)

**Aktor:** User SSO (admin/HSE **atau** user umum G1), IdP Supabase prod, sistem BE (provision, sesi), admin HSE (mapping tenant lewat DB/API key, bukan UI).

**Titik masuk:** `/login` → `GET /v1/auth/sso/login` → IdP → `/auth/callback` (FE) → `POST /v1/auth/sso/exchange`; guard halaman `/v1/auth/me` (A1) / `/v1/auth/general-me` (G1); logout `GET|POST /v1/auth/sso/logout` (`routes/auth.ts:58-250`, `router.tsx:267-304`).

**State resmi (bukan enum DB; state runtime):**

| State | Arti | Sumber |
|---|---|---|
| `anonymous` | belum ada cookie sesi/alur | `session.ts:119-130` |
| `flow-started` | 3 cookie alur (state, verifier, next) 10 menit | `session.ts:162-190` |
| `exchanged` | code ditukar + JWT terverifikasi | `routes/auth.ts:125-171` |
| `provisioned` | user lokal ditaut/dibuat | `provision.ts:57-133` |
| `session-active` | cookie `hse-session` valid, 12 jam | `session.ts:96-117` |
| `session-sliding` | sisa <6 jam → cookie diperbarui | `session.ts:132-150` |
| `session-expired` | exp lewat → 401 → login ulang | `session.ts:115` |
| `logged-out` | cookie dihapus | `routes/auth.ts:220-250` |
| `denied` | role/scope bukan admin+HSE (A1) atau identitas tidak lengkap | `routes/auth.ts:141-199`, `auth.ts:24-57` |

**Transisi yang diizinkan:**

| Dari → Ke | Trigger | Siapa | Ditegakkan oleh |
|---|---|---|---|
| anonymous → flow-started | GET `/v1/auth/sso/login` | User | 302 IdP + 3 cookie alur |
| flow-started → exchanged | POST `/exchange` dengan `code`+`state` cocok | User + BE | state vs cookie; state sekali pakai (`replay.ts`); PKCE |
| exchanged → provisioned | sub/email/role/scope | BE | Guard A1 untuk jalur admin; G1 tanpa role |
| provisioned → session-active | Set-Cookie `hse-session` | BE | HMAC `HSE_APP_SECRET` ≥32 char |
| session-active → session-sliding | request `/me`/`general-me` saat sisa <6 jam | BE | `withSlidingSsoSession` |
| session-active → session-expired | lewat 12 jam | Waktu | exp cookie |
| session-active → logged-out | GET/POST logout | User | clear cookie |
| exchanged → denied | role/scope bukan admin+HSE pada jalur A1 | BE | 403 + audit |
| exchanged → denied | email kosong/invalid, sub kosong, email terikat sub lain | BE | 403 `email-missing`/`sub-missing`/role-scope |

**Diagram (state):**

```mermaid
stateDiagram-v2
  [*] --> Anonymous
  Anonymous --> FlowStarted: GET /v1/auth/sso/login (302 IdP + 3 cookie)
  FlowStarted --> Exchanged: POST /exchange code+state valid
  FlowStarted --> Anonymous: 400 state mismatch / claimed / expired
  Exchanged --> Provisioned: JWT valid + sub/email
  Exchanged --> Denied: 403 role-scope / email-missing / sub-missing
  Exchanged --> Anonymous: 401 sso_failed
  Provisioned --> SessionActive: Set-Cookie hse-session (12 jam)
  SessionActive --> SessionSliding: sisa < 6 jam (re-issue)
  SessionSliding --> SessionActive
  SessionActive --> SessionExpired: exp 12 jam
  SessionActive --> LoggedOut: GET/POST logout
  SessionExpired --> Anonymous: 401 → /login?next=
  LoggedOut --> Anonymous
  Denied --> Anonymous: kembali ke /login
  note right of Denied
    Jalur G1 umum tidak menolak role,
    hanya wajib sub + email valid.
  end note
```

**Guard halaman (FE):**

```mermaid
flowchart TD
  R["Buka rute"] --> A{"Layout?"}
  A -->|"A1 appLayout (bisnis)"| M["GET /v1/auth/me"]
  A -->|"G1 generalLayout"| G["GET /v1/auth/general-me"]
  M -->|"200"| OK["Render"]
  M -->|"401"| L1["/login?next="]
  M -->|"403"| F1["/403"]
  M -->|"503"| MT["/maintenance"]
  G -->|"200"| OK
  G -->|"401"| L1
  G -->|"403"| F2["/403?reason="]
  G -->|"503"| MT
```

**Efek samping / artefak:** user lokal (`supabase_sub` unique, email, nama), tenant mapping `tenant_users` (dipakai untuk `tenantId` entity), audit console `sso.login.success`/`sso.login.denied`, sliding cookie, logout IdP bila `logoutUrl` dikonfigurasi. Tidak ada email/sms/notifikasi login. Invite/verify/kiosk tetap fail-closed.

**Cabang/kegagalan:** 400 state tidak cocok/sudah dipakai; 401 exchange gagal/JWT invalid; 403 role-scope, email-missing, sub-missing, userinfo sub mismatch; 503 SSO belum dikonfigurasi; 429 throttle dari IdP; sesi rusak/expired → 401.

**Gap/state yang tidak ada di kode (hipotesis):** tidak ada state `mfa_required`, `refresh`, `revoked`, `locked`, `invited` (invite dimatikan), `kiosk`; tidak ada server-side session revoke list (cookie stateless); tidak ada UI admin user/role (dihapus SA-HSE-0022); `tenant_user_status` (`active`, `invited`, `suspended`) ada di DB tetapi `invited` tidak dipakai karena invite mati.

---

# Ringkasan 8 Alur (1 Kalimat)

| # | Alur | Ringkasan |
|---|---|---|
| 1 | Insiden | Admin/HSE membuat insiden (default `reported`) lalu bebas memindahkan status `reported → under_investigation → pending_review → closed → reopened` lewat PATCH tanpa state machine; CAPA tidak otomatis. |
| 2 | HIRA | Assessment punya `reviewStatus` (`pending/approved/rejected`) + `signingRevision` + baris tanda tangan per revisi; perubahan konten menginvalidasi tanda tangan via trigger DB, tetapi aksi menandatangani belum ada di BE. |
| 3 | CAPA | CAPA mengalir konvensional `open → in_progress → pending_verification → closed` (atau `cancelled`) via PATCH bebas, dengan `verifiedBy`/`closedAt` sebagai field biasa. |
| 4 | Inspeksi | Inspeksi `draft → in_progress → submitted → closed` bebas di-PATCH, dengan satu aturan DB: status `closed` wajib `locked=true`. |
| 5 | SDM | People/training/PPE item adalah CRUD status bebas (`active/terminated`, sumber training, `in_stock/issued/...`); alur PPE issue/inspection dan training class belum punya endpoint, sedangkan expiry mengalir ke compliance. |
| 6 | Dokumen/Laporan | Dokumen/jurnal/obligation adalah CRUD status bebas; worker menghitung compliance dan menjalankan report `queued → running → succeeded/failed` + delivery email; versi/acknowledgment/review dokumen belum ada endpoint. |
| 7 | Peralatan | Equipment item `in_service/out_of_service/in_repair/lost/retired` bebas di-PATCH; checkout (partial unique satu terbuka), work order 8 state, dan maintenance dispatch ada di DB/worker tetapi endpoint-nya belum diport. |
| 8 | Akses/User | SSO prod: alur login (PKCE+state) → exchange → provision → sesi HMAC 12 jam sliding; A1 khusus `admin+HSE`, G1 umum; ditolak 403 role-scope/email-missing; logout menghapus cookie; tidak ada revoke/refresh/MFA/invite/kiosk. |

# State yang Tidak Ada di Kode (Hipotesis yang Ditolak)

- **Insiden:** `investigation_complete`, `approved`, `rejected`, `overdue` — tidak ada; `inProgress`/`locked` boolean, bukan state.
- **HIRA:** `draft`, `submitted`, `signed`, `closed`; status tanda tangan `pending/signed/expired` — tidak ada (hanya timestamp `requestedAt/requestExpiresAt/signedAt`).
- **CAPA:** `rejected`, `verified`, `overdue` — tidak ada; `verificationRequired` tidak memaksa state.
- **Inspeksi:** `approved`, `rejected`, `overdue` — tidak ada.
- **SDM:** training `expired`, PPE inspection `failed`, people `on_leave` — tidak ada (expiry dihitung compliance; result terpisah).
- **Dokumen:** `approved`, `effective`, `obsolete`; acknowledgment state; report definition enum — tidak ada.
- **Peralatan:** item `checked_out`/`missing`; checkout state enum; service state adalah hasil hitung, bukan kolom.
- **Akses:** `mfa_required`, `refresh`, `revoked`, `locked`, `invited` aktif, `kiosk` — tidak ada.

# Rekomendasi untuk PM

1. **Keputusan produk:** karena tidak ada state machine, transisi bebas adalah risiko integritas data. Bila human ingin alur resmi (mis. insiden hanya boleh `pending_review → closed`), itu **perubahan kode baru** (guard transisi di BE), bukan sekadar dokumentasi. PM perlu memutuskan.
2. **Gap fungsional yang perlu batch lanjutan:** POST tanda tangan HIRA, penulisan `signatureAttachmentId`/`badgeToken`, versi + acknowledgment + review dokumen, checkout/work order/inspection equipment, PPE issue/inspection, training class. Semua ini ada di schema tetapi belum ada endpoint di branch ini.
3. **Mapping membingungkan:** `/v1/compliance` = tabel `documents`; jangan sampai flowchart human salah menggambar compliance obligation.
4. **Error DB:** route generik mengembalikan 500 untuk CHECK/UNIQUE; bila flow human butuh pesan 400/409, perlu pemetaan `pg-error` di handler.
5. **Audit:** saat ini hanya console; bila butuh jejak audit bisnis di DB, perlu batch tersendiri.

---

*Ditulis SA-HSE (analisa read-only) — NOL commit, NOL perubahan code/infra, NOL secret. Verifikasi enum dari pgEnum drizzle + zod edge; transisi dari route PATCH generik; constraint/trigger dari migrasi drizzle; aktor sistem dari worker.*
