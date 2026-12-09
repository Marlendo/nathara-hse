/**
 * B2-1 — `/v1/diagnostics` (port strict-zod `app/api/diagnostics`).
 * Telemetri OPTIONAL: kegagalan tidak boleh jadi kegagalan aplikasi.
 * NOL body/error text/token masuk log — hanya kode ringkas.
 */
import { Hono } from "hono";
import { auditReject } from "../../lib/audit";
import { appBase } from "../../lib/config";
import { consumeRateLimit, requirePrincipal, type PrincipalEnv } from "../../lib/principal";
import { diagnosticBody } from "../../schemas/v1";

export const diagnosticRoutes = new Hono<PrincipalEnv>();

diagnosticRoutes.post("/", requirePrincipal, async (c) => {
  const principal = c.get("principal");
  const origin = c.req.header("origin");
  let expected: string;
  try {
    expected = new URL(appBase()).origin;
  } catch {
    return c.body(null, 503);
  }
  if (
    !origin ||
    origin !== expected ||
    (c.req.header("sec-fetch-site") && c.req.header("sec-fetch-site") !== "same-origin")
  ) {
    auditReject("diagnostic-origin", { status: 403 });
    return c.body(null, 403);
  }
  if (c.req.header("content-type")?.split(";")[0]?.trim() !== "application/json") {
    return c.body(null, 415);
  }
  const rate = consumeRateLimit(
    `browser-diagnostics:${principal.kind === "apiKey" ? principal.id : principal.session.supabaseSub}`,
    30,
    60,
  );
  if (!rate.allowed) {
    c.header("Retry-After", "60");
    return c.body(null, 429);
  }
  const raw = await c.req.text().catch(() => "");
  if (raw.length > 4096) return c.body(null, 400);
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return c.body(null, 400);
  }
  const parsed = diagnosticBody.safeParse(json);
  if (!parsed.success) return c.body(null, 400);
  auditReject(
    `diagnostic-${parsed.data.kind}`.slice(0, 64),
    { reason: parsed.data.routeFamily },
  );
  c.header("Cache-Control", "no-store");
  return c.body(null, 204);
});
