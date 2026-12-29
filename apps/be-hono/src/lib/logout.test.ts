/**
 * Regresi logout FE (`href="/v1/auth/logout"` di `pages.tsx` / `batch2-b27.tsx`).
 *
 * Sebelum fix, GET `/v1/auth/logout` jatuh ke generik `/:entity/:id`
 * (`app.ts` → `routes/v1/entity.ts:176-177` → `entityRecordParam` z.uuid)
 * dan membalas `400 {"error":{"code":"invalid_request","message":
 * "Record id must be a uuid"}}` untuk sesi admin/HSE atau API-key.
 *
 * Test memakai `app` ASLI dari `../app` (urutan route produksi) TANPA mock DB:
 * jalur logout memang tidak melakukan operasi DB apa pun — termasuk tidak
 * pernah memanggil sync `display_role` (SA-0039 hanya di jalur login).
 * Jalankan: `bun test apps/be-hono/src/lib/logout.test.ts`
 */
import { describe, expect, test } from "bun:test";
import { app } from "../app";
import { createSsoSessionCookie } from "./session";

// Env uji lokal (nilai palsu khusus test, BUKAN secret produksi).
process.env.APP_URL = "http://localhost:4000";
process.env.HSE_APP_SECRET = `test-${"x".repeat(48)}`;
process.env.SSO_AUTHORIZATION_URL = "https://sso.example.test/authorize";
process.env.SSO_TOKEN_URL = "https://sso.example.test/token";
process.env.SUPABASE_ANON_KEY = "test-anon-key-bukan-asli";
delete process.env.SSO_LOGOUT_URL;

const ORIGIN = "http://localhost:4000";

function cookieFor(userId: string, role = "admin", scope = "HSE"): string {
  return createSsoSessionCookie({
    userId,
    supabaseSub: userId, // sub SSO format bebas, BUKAN uuid
    email: `${userId}@example.test`,
    name: "Pengguna Uji",
    role,
    scope,
  }).split(";")[0] as string;
}

/** Identitas non-UUID khas sub SSO Nathara (bukan uuid). */
const NON_UUID_SUB = "sso-sub-non-uuid-123";
const NON_UUID_COOKIE = cookieFor(NON_UUID_SUB);
const GENERAL_NON_UUID_COOKIE = cookieFor("sso-sub-umum-456", "user", "UMUM");

function cookiesOf(res: Response): string[] {
  return typeof (res.headers as any).getSetCookie === "function"
    ? (res.headers as any).getSetCookie()
    : [res.headers.get("set-cookie") ?? ""];
}

describe("logout Nathara HSE — alias /v1/auth/logout & /v1/auth/sso/logout", () => {
  test("GET /v1/auth/logout dengan principal non-UUID → 302 /login + cookie dibersihkan", async () => {
    for (const path of ["/v1/auth/logout", "/v1/auth/sso/logout"]) {
      const res = await app.request(path, {
        headers: { cookie: NON_UUID_COOKIE, origin: ORIGIN },
      });
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe("/login");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(cookiesOf(res).some((s) => s.startsWith("hse-session=;"))).toBe(true);
      expect(await res.text()).toBe(""); // TANPA JSON error mentah
    }
  });

  test("GET /v1/auth/logout sesi umum non-UUID → 302 /login + cookie dibersihkan", async () => {
    const res = await app.request("/v1/auth/logout", {
      headers: { cookie: GENERAL_NON_UUID_COOKIE, origin: ORIGIN },
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/login");
    expect(cookiesOf(res).some((s) => s.startsWith("hse-session=;"))).toBe(true);
  });

  test("GET /v1/auth/logout tanpa sesi tetap idempoten (302, bukan 400/500)", async () => {
    const res = await app.request("/v1/auth/logout", {
      headers: { origin: ORIGIN },
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/login");
    expect(cookiesOf(res).some((s) => s.startsWith("hse-session=;"))).toBe(true);
  });

  test("POST /v1/auth/logout non-UUID → 200 {ok:true} + cookie dibersihkan; CSRF asing tetap 403", async () => {
    const res = await app.request("/v1/auth/logout", {
      method: "POST",
      headers: { cookie: NON_UUID_COOKIE, origin: ORIGIN },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(cookiesOf(res).some((s) => s.startsWith("hse-session=;"))).toBe(true);

    const csrf = await app.request("/v1/auth/logout", {
      method: "POST",
      headers: { cookie: NON_UUID_COOKIE, origin: "https://evil.example" },
    });
    expect(csrf.status).toBe(403);
    expect(cookiesOf(csrf).some((s) => s.startsWith("hse-session=;"))).toBe(false);
  });

  test("redirect IdP logout tetap dipakai bila SSO_LOGOUT_URL terkonfigurasi", async () => {
    const saved = process.env.SSO_LOGOUT_URL;
    process.env.SSO_LOGOUT_URL = "https://sso.example.test/logout";
    try {
      const res = await app.request("/v1/auth/logout", {
        headers: { cookie: NON_UUID_COOKIE, origin: ORIGIN },
      });
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toContain("https://sso.example.test/logout");
      expect(res.headers.get("location")).toContain("post_logout_redirect_uri=");
      expect(cookiesOf(res).some((s) => s.startsWith("hse-session=;"))).toBe(true);
    } finally {
      if (saved === undefined) delete process.env.SSO_LOGOUT_URL;
      else process.env.SSO_LOGOUT_URL = saved;
    }
  });
});
