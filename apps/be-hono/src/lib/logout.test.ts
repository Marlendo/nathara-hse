/**
 * Logout LOKAL aplikasi (keputusan human 2026-12-29, selaras Siakad/LMS/SPMB)
 * + regresi menu FE `href="/v1/auth/logout"` (`pages.tsx` / `batch2-b27.tsx`).
 *
 * Sebelum fix alias, GET `/v1/auth/logout` jatuh ke generik `/:entity/:id`
 * (`app.ts` → `routes/v1/entity.ts:176-177` → `entityRecordParam` z.uuid)
 * dan membalas `400 {"error":{"code":"invalid_request","message":
 * "Record id must be a uuid"}}` untuk sesi admin/HSE atau API-key.
 *
 * Logout TIDAK redirect ke IdP: 4 cookie aplikasi dibersihkan + 302 ke
 * `${APP_URL}/login`; sesi IdP sengaja dibiarkan hidup agar Masuk berikutnya
 * satu-klik. Test memakai `app` ASLI dari `../app` (urutan route produksi)
 * TANPA mock DB: jalur logout tidak melakukan operasi DB apa pun — termasuk
 * tidak pernah memanggil sync `display_role` (SA-0039 hanya di jalur login).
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
const LOCAL_LOGIN = `${ORIGIN}/login`;
const CLEARED_COOKIE_NAMES = [
  "hse-session",
  "hse-sso-state",
  "hse-sso-verifier",
  "hse-sso-next",
];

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

function expectFourCookiesCleared(res: Response): void {
  const setCookies = cookiesOf(res);
  for (const name of CLEARED_COOKIE_NAMES) {
    const found = setCookies.find((s) => s.startsWith(`${name}=;`));
    expect(found !== undefined).toBe(true);
    expect(found).toContain("Path=/");
    expect(found).toContain("Max-Age=0");
    expect(found).toContain("HttpOnly");
    expect(found).toContain("SameSite=Lax");
  }
}

describe("logout Nathara HSE LOKAL — /v1/auth/logout & /v1/auth/sso/logout", () => {
  test("(d) GET principal non-UUID (admin + umum, kedua path) → 302 /login lokal + 4 cookie bersih", async () => {
    for (const path of ["/v1/auth/logout", "/v1/auth/sso/logout"]) {
      for (const cookie of [NON_UUID_COOKIE, GENERAL_NON_UUID_COOKIE]) {
        const res = await app.request(path, {
          headers: { cookie, origin: ORIGIN },
        });
        expect(res.status).toBe(302);
        expect(res.headers.get("location")).toBe(LOCAL_LOGIN);
        expect(res.headers.get("cache-control")).toBe("no-store");
        expectFourCookiesCleared(res);
        expect(await res.text()).toBe(""); // TANPA JSON error mentah
      }
    }
  });

  test("(b) GET tanpa sesi tetap idempoten 302 /login lokal + 4 cookie bersih (bukan 400/500)", async () => {
    const res = await app.request("/v1/auth/logout", {
      headers: { origin: ORIGIN },
    });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe(LOCAL_LOGIN);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expectFourCookiesCleared(res);
    expect(await res.text()).toBe("");
  });

  test("(c) POST non-UUID → 200 {ok:true} + 4 cookie bersih, TANPA redirect IdP; CSRF asing 403", async () => {
    for (const path of ["/v1/auth/logout", "/v1/auth/sso/logout"]) {
      const res = await app.request(path, {
        method: "POST",
        headers: { cookie: NON_UUID_COOKIE, origin: ORIGIN },
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
      expect(res.headers.get("location")).toBeNull();
      expect(res.headers.get("cache-control")).toBe("no-store");
      expectFourCookiesCleared(res);
    }

    const noSession = await app.request("/v1/auth/logout", {
      method: "POST",
      headers: { origin: ORIGIN },
    });
    expect(noSession.status).toBe(200);
    expect(await noSession.json()).toEqual({ ok: true });
    expectFourCookiesCleared(noSession);

    const csrf = await app.request("/v1/auth/logout", {
      method: "POST",
      headers: { cookie: NON_UUID_COOKIE, origin: "https://evil.example" },
    });
    expect(csrf.status).toBe(403);
    expect(cookiesOf(csrf).some((s) => s.startsWith("hse-session=;"))).toBe(false);
  });

  test("(a) SSO_LOGOUT_URL terkonfigurasi pun → GET 302 /login lokal, 4 cookie bersih, body 0", async () => {
    const saved = process.env.SSO_LOGOUT_URL;
    process.env.SSO_LOGOUT_URL = "https://sso.example.test/logout";
    try {
      for (const path of ["/v1/auth/logout", "/v1/auth/sso/logout"]) {
        const res = await app.request(path, {
          headers: { cookie: NON_UUID_COOKIE, origin: ORIGIN },
        });
        expect(res.status).toBe(302);
        expect(res.headers.get("location")).toBe(LOCAL_LOGIN);
        expect(res.headers.get("location")).not.toContain("sso.example.test");
        expectFourCookiesCleared(res);
        expect(await res.text()).toBe("");
      }
    } finally {
      if (saved === undefined) delete process.env.SSO_LOGOUT_URL;
      else process.env.SSO_LOGOUT_URL = saved;
    }
  });
});
