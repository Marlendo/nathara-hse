/**
 * B2-7 — assistant/chat + journals/ai + feedback/turn (3 handler AI-gate OFF).
 *
 * Port kontrak dari `apps/web/src/app/(app)/assistant/chat/route.ts`,
 * `(app)/journals/ai/route.ts`, `(app)/feedback/turn/route.ts`:
 * method POST, urutan auth → permission → body-limit → validasi → kesiapan AI,
 * header `x-conversation-id` pada chat, status 400/401/403/413/429/503 jujur.
 *
 * AI TIDAK DIPANGGIL (SA-HSE-0012 §5/§7.2): stub fail-closed 503, audit
 * `action=feature-gate`, rate-limit in-memory. TANPA env AI_API_*, TANPA
 * provider asing, TANPA prompt/conversation id yang masuk log.
 */
import { Hono } from "hono";
import type { Context } from "hono";
import { auditReject } from "../lib/audit";
import { isUuid, readBoundedBody } from "../lib/export-format";
import { apiError } from "../lib/http";
import { gateDisabled, gateRateLimit } from "../lib/gate";
import {
  csrfGuard,
  hasPermission,
  requirePrincipal,
  type Principal,
  type PrincipalEnv,
} from "../lib/principal";
import { denyNonHseSession } from "../middlewares/guard";

export const assistantRoutes = new Hono<PrincipalEnv>();

const WRITING_MODES = new Set(["tidy", "expand", "continue", "rephrase", "fix", "bulletize", "summarize"]);
const MAX_JOURNAL_SOURCE = 8_000;
const MAX_FEEDBACK_TEXT = 4_000;

function deny(
  c: Context<PrincipalEnv>,
  principal: Principal,
  endpoint: string,
  permissions: readonly string[],
  message: string,
): Response | null {
  if (permissions.some((permission) => hasPermission(principal, permission))) return null;
  auditReject(`b27-${endpoint}-permission`, { status: 403 });
  return apiError(c, 403, "forbidden", message);
}

function invalid(c: Context<PrincipalEnv>, message: string): Response {
  auditReject("b27-ai-request", { status: 400 });
  return apiError(c, 400, "invalid_request", message);
}

/* ---------------------------- POST /assistant/chat -------------------------- */
assistantRoutes.post(
  "/assistant/chat",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    const principal = c.get("principal");
    const denied = deny(c, principal, "assistant-chat", ["assistant.use"], "Akses assistant tidak diizinkan.");
    if (denied) return denied;

    const limited = gateRateLimit(c, principal, "assistant-chat", 10, 60);
    if (limited) return limited;

    const parsed = await readBoundedBody(c, 128 * 1024);
    if (!parsed.ok) {
      auditReject("b27-assistant-chat-body", { status: parsed.status });
      return apiError(c, parsed.status, "invalid_request", "Body tidak valid.");
    }
    const rawConversationId = parsed.body.conversationId ?? null;
    const conversationId = rawConversationId === null ? null : String(rawConversationId);
    if (conversationId !== null && !isUuid(conversationId)) return invalid(c, "conversationId tidak valid.");
    const prompt = parsed.body.prompt;
    if (typeof prompt !== "string" || prompt.trim().length === 0) return invalid(c, "Prompt kosong.");

    // Header kontrak lama dipertahankan; isinya sudah tervalidasi UUID.
    const headers: Record<string, string> = {};
    if (conversationId) headers["x-conversation-id"] = conversationId;
    return gateDisabled(
      c,
      "assistant.chat",
      "Assistant AI tidak tersedia untuk Nathara HSE saat ini. Hubungi admin.",
      headers,
    );
  },
);

/* ----------------------------- POST /journals/ai ---------------------------- */
assistantRoutes.post(
  "/journals/ai",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    const principal = c.get("principal");
    const denied = deny(c, principal, "journals-ai", [
      "journals.create",
      "journals.update.own",
      "journals.assign",
    ], "Akses bantuan penulisan jurnal tidak diizinkan.");
    if (denied) return denied;

    const limited = gateRateLimit(c, principal, "journals-ai", 20, 60);
    if (limited) return limited;

    const parsed = await readBoundedBody(c, 64 * 1024);
    if (!parsed.ok) {
      auditReject("b27-journals-ai-body", { status: parsed.status });
      return apiError(c, parsed.status, "invalid_request", "Body tidak valid.");
    }
    const mode = parsed.body.mode;
    if (typeof mode !== "string" || !WRITING_MODES.has(mode)) return invalid(c, "Mode tidak valid.");
    const text = parsed.body.text;
    if (typeof text !== "string" || text.trim().length === 0) return invalid(c, "Teks kosong.");
    if (text.length > MAX_JOURNAL_SOURCE) return apiError(c, 413, "invalid_request", "Teks terlalu panjang.");

    return gateDisabled(c, "journals.ai", "Bantuan penulisan AI tidak tersedia untuk Nathara HSE saat ini.");
  },
);

/* --------------------------- POST /feedback/turn ---------------------------- */
assistantRoutes.post(
  "/feedback/turn",
  denyNonHseSession,
  requirePrincipal,
  csrfGuard,
  async (c) => {
    const principal = c.get("principal");
    const denied = deny(c, principal, "feedback-turn", ["feedback.use"], "Akses masukan tidak diizinkan.");
    if (denied) return denied;

    const limited = gateRateLimit(c, principal, "feedback-turn", 10, 60);
    if (limited) return limited;

    const parsed = await readBoundedBody(c, 32 * 1024);
    if (!parsed.ok) {
      auditReject("b27-feedback-turn-body", { status: parsed.status });
      return apiError(c, parsed.status, "invalid_request", "Body tidak valid.");
    }
    const text = parsed.body.text;
    if (typeof text !== "string" || text.trim().length === 0) return invalid(c, "Laporan kosong.");
    if (text.length > MAX_FEEDBACK_TEXT) return apiError(c, 413, "invalid_request", "Laporan terlalu panjang.");
    const sessionId = parsed.body.sessionId ?? null;
    if (sessionId !== null && !isUuid(String(sessionId))) return invalid(c, "sessionId tidak valid.");

    return gateDisabled(c, "feedback.turn", "Layanan masukan AI tidak tersedia untuk Nathara HSE saat ini.");
  },
);
