/**
 * Nathara HSE BE — Hono 5 (SA-HSE-0011). Modular routes/middlewares/schemas,
 * error seragam + audit. Batch 1 = auth + health + me; modul `/v1/*` bisnis
 * diport bertahap (kontrak method/body/header/query TETAP, lihat plan).
 */
import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { errorResponse, type ErrorStatus } from "./lib/errors";
import { requestContext } from "./middlewares/request";
import { authRoutes } from "./routes/auth";
import { callbackRoutes } from "./routes/callback";
import { healthRoutes } from "./routes/health";
import { meRoutes } from "./routes/me";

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

app.route("/v1/auth/sso", authRoutes);
// Kompat redirect_uri produksi (allowlist exact): IdP → GET /api/auth/sso/callback.
app.route("/api/auth/sso", callbackRoutes);
app.route("/v1/auth", meRoutes);
app.route("/v1", healthRoutes);

app.notFound((c) => errorResponse(c, 404, "not_found", "Tidak ditemukan."));
