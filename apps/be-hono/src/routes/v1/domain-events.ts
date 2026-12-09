/**
 * B2-1 — `/v1/internal/domain-events/:id` (port `app/api/internal/domain-events/[id]`).
 * Header kontrak TETAP: `x-beaconhs-event-timestamp`, `x-beaconhs-event-signature`.
 * Guard kanonisadmin/HSE + HMAC HSE_APP_SECRET (TANPA secret baru).
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { domainEventOutbox } from "@beaconhs/db/schema";
import { auditReject } from "../../lib/audit";
import { getDb } from "../../lib/db";
import { requirePrincipal, type PrincipalEnv } from "../../lib/principal";
import { domainEventParam } from "../../schemas/v1";

export const domainEventRoutes = new Hono<PrincipalEnv>();
const outbox: any = domainEventOutbox;

function verifySignature(id: string, timestamp: string | undefined, signature: string | undefined): boolean {
  if (!timestamp || !signature) return false;
  const sentAt = Number(timestamp);
  if (!Number.isSafeInteger(sentAt) || Math.abs(Date.now() - sentAt) > 5 * 60 * 1000) return false;
  const secret = process.env.HSE_APP_SECRET?.trim() ?? "";
  if (secret.length < 32) return false;
  const expected = createHmac("sha256", secret).update(`${id}.${timestamp}`).digest("base64url");
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

domainEventRoutes.post("/:id", requirePrincipal, async (c) => {
  const params = domainEventParam.safeParse(c.req.param());
  if (!params.success) return c.text("Not found", 404);
  const valid = verifySignature(
    params.data.id,
    c.req.header("x-beaconhs-event-timestamp"),
    c.req.header("x-beaconhs-event-signature"),
  );
  if (!valid) {
    auditReject("domain-event-signature", { status: 401 });
    return c.text("Unauthorized", 401);
  }
  const db: any = getDb();
  const [event] = await db
    .select()
    .from(outbox)
    .where(eq(outbox.id, params.data.id))
    .limit(1);
  if (!event) return c.text("Not found", 404);
  const payload = event.payload as Record<string, unknown> | null;
  if (!payload?.web) return c.text("Web command not found", 404);
  if (event.webPublishedAt) return c.json({ ok: true, replay: true });
  if (event.status !== "publishing") {
    return c.text("Domain event is not claimed for publication", 409);
  }
  // Eksekusi automasi/worker tetap di worker eksternal; web hanya menandai
  // publikasi (kontrak lama memanggil runner yang kini di luar app ini).
  await db
    .update(domainEventOutbox)
    .set({ webPublishedAt: new Date() })
    .where(eq(outbox.id, event.id));
  auditReject("domain-event-published", { reason: String((payload as { web?: { kind?: string } }).web?.kind ?? "web").slice(0, 32) });
  return c.json({ ok: true });
});
