/** B2-1 — app-version + health/ready (cache 5 dtk, DB + Redis sentral). */
import { connect } from "node:net";
import { Hono } from "hono";
import { checkCentralDb } from "../../lib/db";

export const metaRoutes = new Hono();

metaRoutes.get("/app-version", (c) => {
  c.header("Cache-Control", "no-store");
  return c.json({ version: process.env.APP_VERSION ?? process.env.DEPLOYMENT_VERSION ?? "unknown" });
});

const CACHE_MS = 5_000;
let cached: { ready: boolean; expiresAt: number } | undefined;
let pending: Promise<boolean> | undefined;

async function checkRedisCentral(): Promise<boolean> {
  const raw = process.env.REDIS_URL?.trim();
  if (!raw) return false;
  try {
    const url = new URL(raw);
    const port = Number(url.port || 6379);
    if (!Number.isSafeInteger(port) || port < 1 || port > 65535) return false;
    return await new Promise<boolean>((resolve) => {
      let done = false;
      const finish = (value: boolean) => {
        if (done) return;
        done = true;
        resolve(value);
      };
      try {
        const socket = connect({ host: url.hostname, port });
        socket.setTimeout(1200);
        socket.on("connect", () => socket.write("PING\r\n"));
        socket.on("data", (chunk) => {
          finish(/^\+PONG/i.test(chunk.toString()));
          socket.destroy();
        });
        socket.on("error", () => finish(false));
        socket.on("timeout", () => {
          socket.destroy();
          finish(false);
        });
      } catch {
        finish(false);
      }
    });
  } catch {
    return false;
  }
}

async function runChecks(): Promise<boolean> {
  const [db, redis] = await Promise.all([checkCentralDb(), checkRedisCentral()]);
  return db.ok && redis;
}

async function isReady(): Promise<boolean> {
  const now = Date.now();
  if (cached && cached.expiresAt > now) return cached.ready;
  pending ??= runChecks().finally(() => {
    pending = undefined;
  });
  const ready = await pending;
  cached = { ready, expiresAt: Date.now() + CACHE_MS };
  return ready;
}

metaRoutes.get("/health/ready", async (c) => {
  const ready = await isReady();
  c.header("Cache-Control", "no-store");
  return c.json(
    {
      status: ready ? "ready" : "unavailable",
      version: process.env.APP_VERSION ?? "unknown",
    },
    ready ? 200 : 503,
  );
});
