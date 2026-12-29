/**
 * Nathara HSE BE — Hono 5 (SA-HSE-0011). Modular routes/middlewares/schemas,
 * error seragam + audit. Batch 1 = auth + health + me; modul `/v1/*` bisnis
 * diport bertahap (kontrak method/body/header/query TETAP, lihat plan).
 */
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { entityDiscovery } from "./lib/entity-registry";
// B2-7 — modul sisa + AI-gate OFF (handler statis SEBELUM `/:entity`).
import { appsDraftRoutes } from "./routes/apps-draft";
import { assistantRoutes } from "./routes/assistant";
// B2-8 — kompat fail-closed + WOPI server-side + manifest/favicon (SA-0012 §6).
import { compatRoutes } from "./routes/compat";
import { fillRoutes } from "./routes/fill";
// SA-HSE-0016 — G1 umum (sesi+sub+email, filter milik-sendiri).
import { generalRoutes } from "./routes/v1/general";
// SA-HSE-0029 — admin Organisasi + Karyawan (A1, SEBELUM `/:entity`).
import { adminOrgRoutes } from "./routes/v1/admin-org";
import { inviteRoutes } from "./routes/invite";
import { kioskRoutes } from "./routes/kiosk";
import { verifyRoutes } from "./routes/verify";
import { wopiRoutes, wopiSessionRoutes } from "./routes/wopi";
import { errorResponse, type ErrorStatus } from "./lib/errors";
import { requestContext } from "./middlewares/request";
import { authRoutes, logoutCompatRoutes } from "./routes/auth";
import { callbackRoutes } from "./routes/callback";
import { healthRoutes } from "./routes/health";
import { meRoutes } from "./routes/me";
// B2-1 — modul bisnis (SA-HSE-0012). Urutan: static SEBELUM generik `/:entity`.
import { attachmentRoutes } from "./routes/v1/attachments";
import { diagnosticRoutes } from "./routes/v1/diagnostics";
import { documentDownloadRoutes } from "./routes/v1/document-downloads";
import { domainEventRoutes } from "./routes/v1/domain-events";
import { entityRoutes } from "./routes/v1/entity";
// B2-6 — ekspor massal (statik SEBELUM generik `/:entity/:id`).
import { auditLogRoutes } from "./routes/v1/audit-log";
import { exportCsvRoutes } from "./routes/v1/exports-csv";
import { exportPdfRoutes } from "./routes/v1/exports-pdf";
import { exportSpecialRoutes } from "./routes/v1/exports-special";
import { equipmentLabelRoutes } from "./routes/v1/equipment-labels";
import { hazardSignatureRoutes } from "./routes/v1/hazard-signatures";
// SA-HSE-0033 P4 — agregat sebaran risiko (A1, sebelum `/:entity`).
import { hazidRiskRoutes } from "./routes/v1/hazid-risk";
// SA-HSE-0033 P5 — master data HIRA E1 (STATIS SEBELUM generik `/:entity`).
import { hazidLibrariesRoutes } from "./routes/v1/hazid-libraries";
import { metaRoutes } from "./routes/v1/meta";
import { moduleRoutes } from "./routes/v1/modules";
import { pickerRoutes } from "./routes/v1/picker";
import { recordRoutes } from "./routes/v1/records";
import { searchRoutes } from "./routes/v1/search";

export const app = new Hono();

app.onError((err, c) => {
  if (err instanceof HTTPException) {
    return errorResponse(c, err.status as unknown as ErrorStatus, "http_error", err.message);
  }
  // Tidak mencetak body/header/token — hanya nama error ringkas.
  console.error("[hse-api] internal-error", err instanceof Error ? err.name : "unknown");
  return errorResponse(c, 500, "internal_error", "Kesalahan internal.");
});

app.use("*", requestContext);

/** GET /v1 — discovery publik (kontrak lama). DAFTAR SEBELUM sub-app root. */
app.get("/v1", (c) => {
  const origin = new URL(process.env.APP_URL ?? "http://localhost:4000").origin;
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  return c.json({
    name: "Nathara HSE Public API",
    version: "1.0.0",
    documentation: `${origin}/v1/docs`,
    openapi: `${origin}/v1/openapi.json`,
    authentication: "Bearer token — Authorization: Bearer bhs_live_… (atau sesi SSO admin/HSE)",
    entities: entityDiscovery(),
  });
});

app.route("/v1/auth/sso", authRoutes);
// Alias logout menu FE — STATIS SEBELUM generik `/:entity/:id` (app.ts:123).
app.route("/v1/auth", logoutCompatRoutes);
// Kompat redirect_uri produksi (allowlist exact): IdP → GET /api/auth/sso/callback.
app.route("/api/auth/sso", callbackRoutes);
app.route("/v1/auth", meRoutes);
app.route("/v1", healthRoutes);
// B2-1 — endpoint publik (kontrak lama) + endpoint terproteksi (401 jujur).
app.route("/v1", metaRoutes); // /app-version, /health/ready
app.route("/v1", moduleRoutes); // /apps, /briefs, /docs, /openapi.json
app.route("/v1/attachments", attachmentRoutes); // POST "/" + GET "/:id" (+ R2)
app.route("/v1/search", searchRoutes); // GET "/" (A1 — global)
app.route("/v1/general", generalRoutes); // G1 — milik-sendiri, SEBELUM `/:entity`
app.route("/v1/admin", adminOrgRoutes); // SA-HSE-0029 — A1 Organisasi+Karyawan, SEBELUM `/:entity`
app.route("/v1/picker-options", pickerRoutes); // GET "/"
app.route("/v1/records", recordRoutes); // POST "/sync"
app.route("/v1/diagnostics", diagnosticRoutes); // POST "/"
app.route("/v1/internal/domain-events", domainEventRoutes); // POST "/:id"
// B2-2 — STATIS SEBELUM generik `/:entity/:id` (route signatures spesifik).
app.route("/v1/hazard-assessments", hazardSignatureRoutes); // GET "/:id/signatures"
// SA-HSE-0033 P4 — STATIS SEBELUM generik: GET "/risk-summary".
app.route("/v1/hazard-assessments", hazidRiskRoutes);
// SA-HSE-0033 P5 — STATIS SEBELUM generik: /v1/hazid-libraries/*.
app.route("/v1/hazid-libraries", hazidLibrariesRoutes);
// B2-3 — STATIS SEBELUM generik: GET /v1/equipment/qr/labels (read JSON, non-PDF).
app.route("/v1/equipment/qr", equipmentLabelRoutes); // GET "/labels"
// B2-5 — STATIS SEBELUM generik: master + versi/download (R2 via BE).
app.route("/v1/documents", documentDownloadRoutes);
// B2-6 — STATIS SEBELUM generik: export.csv/pdf/certificate/qr/labels.
// SA-HSE-0033 P9 — STATIS SEBELUM generik: /v1/audit-log[/export.csv].
app.route("/v1", auditLogRoutes);
app.route("/v1", exportCsvRoutes);
app.route("/v1", exportPdfRoutes);
app.route("/v1", exportSpecialRoutes);
// B2-7 — STATIS SEBELUM generik: chat/ai/turn + draft-save + by-key/fill.
app.route("/v1", assistantRoutes);
app.route("/v1", appsDraftRoutes);
app.route("/v1", fillRoutes);
// B2-8 — session token WOPI (STATIS SEBELUM generik `/:entity`).
app.route("/v1", wopiSessionRoutes); // POST /wopi/session — token CUMAN di BE
app.route("/wopi", wopiRoutes); // server-to-server Collabora (401/404/503 jujur)
app.route("/invite", inviteRoutes); // 404 jujur — TANPA grant/PIN lokal
app.route("/verify", verifyRoutes); // 404 jujur — TANPA token verifikasi lokal
app.route("/", kioskRoutes); // 404 jujur — TANPA kiosk PIN/session lokal
app.route("/", compatRoutes); // manifest.webmanifest + favicon.ico compat
app.route("/v1", entityRoutes); // GENERIK TERAKHIR: /:entity, /:entity/:id

app.notFound((c) => errorResponse(c, 404, "not_found", "Tidak ditemukan."));
