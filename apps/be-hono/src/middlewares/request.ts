/**
 * Konteks request /v1/*: header keamanan API. CSP untuk HTML statis dipasang
 * nginx (§10.1 SA) — BE HANYA melayani /v1/*, bukan HTML.
 */
import { createMiddleware } from "hono/factory";

export const requestContext = createMiddleware(async (c, next) => {
  if (c.req.path.startsWith("/v1/")) {
    c.header("x-content-type-options", "nosniff");
    c.header("referrer-policy", "strict-origin-when-cross-origin");
    c.header("cache-control", "no-store");
  }
  await next();
});
