/** GET /v1/auth/me — guard tipis untuk FE; 401 jujur, 403 jelas (BUKAN redirect). */
import { Hono } from "hono";
import { withSlidingSsoSession } from "../lib/session";
import { requireSso } from "../middlewares/auth";

export const meRoutes = new Hono();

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
