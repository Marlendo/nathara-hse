/**
 * B2-7 — gate fitur NON-AKTIF (AI + builder draft/fill).
 *
 * Putusan SA-HSE-0012 §7.2 / §5: AI TIDAK diaktifkan sebelum batch AI
 * disetujui. Handler B2-7 sengaja berupa STUB fail-closed: TANPA pemanggilan
 * provider/AI, TANPA query tulis, TANPA prompt/body/token yang dicatat.
 * Kontrak method/urutan guard/body-limit/header tetap mengikuti handler lama;
 * hanya tahap eksekusi fitur yang diganti 503 jujur.
 *
 * NOL env secret baru. TANDA tangan human (PM+SA) diperlukan untuk mengubah
 * flag ini — BUKAN sekadar env AI_API_*, karena NOL provider asing dipanggil.
 */
import type { Context } from "hono";
import { auditGate } from "./audit";
import { apiError } from "./http";
import type { Principal } from "./principal";
import { consumeRateLimit } from "./principal";

/** Dimatikan secara eksplisit — perubahan = change-request PM/SA. */
export const B27_FEATURE_GATE_ENABLED = false;

/** Kunci rate-limit internal: id/principal saja, TANPA token/emailMENTAH. */
export function gateRateKey(principal: Principal): string {
  if (principal.kind === "apiKey") return `apikey:${principal.id}`;
  return `session:${principal.session.userId}`;
}

export function applyGateHeaders(c: Context, headers: Record<string, string>): void {
  for (const [key, value] of Object.entries(headers)) c.header(key, value);
}

/**
 * Rate-limit ringan in-memory (warisan `consumeRateLimit`). Mengembalikan
 * response 429 bila kuota habis, atau `null` bila boleh lanjut.
 */
export function gateRateLimit(
  c: Context,
  principal: Principal,
  endpoint: string,
  limit: number,
  windowSeconds: number,
): Response | null {
  const rate = consumeRateLimit(`b27:${endpoint}:${gateRateKey(principal)}`, limit, windowSeconds);
  applyGateHeaders(c, rate.headers);
  if (rate.allowed) return null;
  auditGate(endpoint, 429, "rate-limit");
  return apiError(c, 429, "rate_limited", "Terlalu banyak permintaan. Coba lagi beberapa saat.", {
    retryAfter: rate.retryAfter,
  });
}

/**
 * Respons gate 503 jujur. `extraHeaders` dipakai untuk header kontrak lama
 * (`x-conversation-id` pada chat) — sudah disanitasi oleh pemanggil.
 */
export function gateDisabled(
  c: Context,
  endpoint: string,
  message: string,
  extraHeaders: Record<string, string> = {},
): Response {
  applyGateHeaders(c, extraHeaders);
  auditGate(endpoint, 503, "disabled");
  return apiError(c, 503, "feature_disabled", message, {
    enabled: B27_FEATURE_GATE_ENABLED,
  });
}
