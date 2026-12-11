/** GET /v1/auth/me — guard tipis untuk FE; 401 jujur, 403 jelas (BUKAN redirect). */
import { Hono } from "hono";
import { withSlidingSsoSession } from "../lib/session";
import { requireGeneralSession, requireSso } from "../middlewares/auth";

export const meRoutes = new Hono();

/**
 * SA-HSE-0016 — G1: identitas minimal, TANPA role/scope/permission agen.
 * FE memakainya untuk guard umum + sapaan; semua keputusan otorisasi di BE.
 */
meRoutes.get("/general-me", requireGeneralSession, (c) => {
  const session = c.get("session");
  const res = c.json({
    user: { id: session.userId, email: session.email, name: session.name },
    session: { id: "sso" },
  });
  return withSlidingSsoSession(res, c.req.header("cookie") ?? null);
});

/** A1 — kontrak lama TETAP (role/scope untuk nav admin kosmetik). */
meRoutes.get("/me", requireSso, (c) => {
  const session = c.get("session");
  const res = c.json({
    user: {
      id: session.userId,
      email: session.email,
      name: session.name,
      role: session.role,
      scope: session.scope,
    },
    session: { id: "sso" },
  });
  return withSlidingSsoSession(res, c.req.header("cookie") ?? null);
});
