/**
 * B2-8 — WOPI (SA-HSE-0012 §5/§7.2).
 *
 * Dua permukaan:
 *  1. `POST /v1/wopi/session` — token DIBUAT DI BE (HKDF/HMAC, lihat lib/wopi),
 *     balikan BERUPA URL editor jadi. FE tidak pernah melihat kredensial.
 *  2. `/wopi/files/:fileId(/contents)` — server-to-server Collabora. Token
 *     diverifikasi di BE, TANPA cookie/session lintas hop. STUB fail-closed:
 *     404 fileId invalid, 401 token invalid, 503 Collabora belum dikonfigurasi,
 *     404 file tidak tersedia (TANPA baca DB/R2 — jujur, bukan 200 palsu).
 *
 * TANPA auth lokal, TANPA better-auth/bcrypt, TANPA log token/body.
 */
import { Hono } from "hono";
import type { Context } from "hono";
import { auditGate, auditReject } from "../lib/audit";
import { isUuid, readBoundedBody } from "../lib/export-format";
import { apiError } from "../lib/http";
import {
  consumeRateLimit,
  csrfGuard,
  requirePrincipal,
  type PrincipalEnv,
} from "../lib/principal";
import { verifyWopiToken, wopiConfigured, wopiViewerUrl, type WopiTarget } from "../lib/wopi";
import { denyNonHseSession } from "../middlewares/guard";

/* --------------------- 1. Mint session (terproteksi) ---------------------- */

export const wopiSessionRoutes = new Hono<PrincipalEnv>();

const TARGETS = new Set<string>(["document", "lesson", "content_item"]);

wopiSessionRoutes.post(
  "/wopi/session",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    const principal = c.get("principal");
    const session = c.get("session");
    // API-key tidak dipakai: WOPI butuh identitas user SSO untuk audit.
    if (!session) {
      auditReject("wopi-session-principal", { status: 403 });
      return apiError(c, 403, "forbidden", "WOPI hanya untuk sesi SSO admin/HSE.");
    }

    const rate = consumeRateLimit(`b28:wopi-session:${session.userId}`, 20, 60);
    for (const [key, value] of Object.entries(rate.headers)) c.header(key, value);
    if (!rate.allowed) {
      auditGate("wopi.session", 429, "rate-limit");
      return apiError(c, 429, "rate_limited", "Terlalu banyak permintaan editor.", {
        retryAfter: rate.retryAfter,
      });
    }

    const parsed = await readBoundedBody(c, 16 * 1024);
    if (!parsed.ok) {
      auditReject("wopi-session-body", { status: parsed.status });
      return apiError(c, parsed.status, "invalid_request", "Body tidak valid.");
    }
    const fileId = parsed.body.fileId;
    if (!isUuid(fileId)) return apiError(c, 400, "invalid_request", "fileId tidak valid.");
    const rawTarget = typeof parsed.body.target === "string" ? parsed.body.target : "document";
    if (!TARGETS.has(rawTarget)) {
      return apiError(c, 400, "invalid_request", "target tidak dikenal.");
    }
    const target = rawTarget as WopiTarget;
    const canWrite = parsed.body.canWrite !== false;

    if (!wopiConfigured()) {
      auditGate("wopi.session", 503, "collabora-unconfigured");
      return apiError(
        c,
        503,
        "feature_disabled",
        "Editor dokumen tidak tersedia untuk Nathara HSE saat ini. Hubungi admin.",
      );
    }

    let viewerUrl: string | null = null;
    try {
      viewerUrl = await wopiViewerUrl({
        fileId,
        target,
        userId: session.userId,
        userName: session.name || session.email,
        canWrite,
      });
    } catch {
      viewerUrl = null;
    }
    if (!viewerUrl) {
      auditGate("wopi.session", 503, "collabora-discovery");
      return apiError(c, 503, "feature_disabled", "Editor tidak dapat dihubungi saat ini.");
    }
    c.header("Cache-Control", "no-store");
    c.header("X-Content-Type-Options", "nosniff");
    auditGate("wopi.session", 200, "issued");
    return c.json({ viewerUrl }, 200);
  },
);

/* ------------- 2. Server-to-server WOPI (fail-closed stub) --------------- */

export const wopiRoutes = new Hono();

wopiRoutes.use("*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  c.header("X-Content-Type-Options", "nosniff");
  await next();
});

/**
 * Urutan kontrak lama dipertahankan: fileId → token → tenant/izin → file.
 * Tenant/izin & isi file TIDAK diport di batch ini → 404 jujur, BUKAN 200.
 */
function gate(c: Context, fileId: string): Response {
  if (!isUuid(fileId)) return c.text("File not found", 404);
  const raw = c.req.query("access_token") ?? "";
  if (!verifyWopiToken(raw, fileId)) {
    return c.text("Invalid or expired WOPI token", 401);
  }
  if (!wopiConfigured()) return c.text("Editor tidak dikonfigurasi.", 503);
  // Token sah, tetapi store file belum diport → jangan beri kesan file ada.
  auditGate("wopi.files", 404, "stub");
  return c.text("File not found", 404);
}

wopiRoutes.get("/files/:fileId", (c) => gate(c, c.req.param("fileId")));

wopiRoutes.post("/files/:fileId", (c) => gate(c, c.req.param("fileId")));

wopiRoutes.get("/files/:fileId/contents", (c) => gate(c, c.req.param("fileId")));

wopiRoutes.post("/files/:fileId/contents", (c) => gate(c, c.req.param("fileId")));
