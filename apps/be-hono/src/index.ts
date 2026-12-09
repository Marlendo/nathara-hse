/**
 * Nathara HSE BE — Hono 5 di runtime Bun (SA-HSE-0011).
 * Port = BE_UPSTREAM `http://hse-api:4000` (env PORT, default 4000).
 */
import { app } from "./app";

const port = Number(process.env.PORT ?? 4000);
if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
  throw new Error("[hse-api] PORT tidak valid");
}

const server = Bun.serve({ fetch: app.fetch, port, hostname: "0.0.0.0" });
console.log(`[hse-api] ready on :${server.port}`);
