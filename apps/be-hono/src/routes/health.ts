/**
 * GET /v1/health — probe READ-ONLY (select 1 ke DB sentral).
 * TANPA secret di response; hanya boolean + alasan numerik/nama error.
 */
import { Hono } from "hono";
import { checkCentralDb } from "../lib/db";

export const healthRoutes = new Hono();

healthRoutes.get("/health", async (c) => {
  const db = await checkCentralDb();
  return c.json({
    ok: db.ok,
    db,
    redis: { central: Boolean(process.env.REDIS_URL?.trim()) },
    storage: {
      r2: Boolean(
        process.env.R2_ENDPOINT?.trim() &&
          process.env.R2_ACCESS_KEY_ID?.trim() &&
          process.env.R2_SECRET_ACCESS_KEY?.trim(),
      ),
      bucket: "nathara-hse",
    },
    worker: { external: true },
  });
});
