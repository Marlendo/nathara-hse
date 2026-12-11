/**
 * Modul auth SSO — port 1:1 BFF Next (`/api/auth/sso/*`) ke Hono
 * (`/v1/auth/sso/*`), SA-HSE-0011 §4/§7. PKCE/verifier/anon key TETAP di BE.
 * FE hanya memegang code+state di URL yang dibuang segera.
 */
import { Hono, type Context } from "hono";
import { zValidator } from "@hono/zod-validator";
import { auditReject } from "../lib/audit";
import { getSsoConfig, requireSsoConfig } from "../lib/config";
import { errorResponse } from "../lib/errors";
import {
  buildAuthorizeUrl,
  createNonce,
  createPkcePair,
  createState,
  exchangeAuthCode,
} from "../lib/flow";
import { SsoEmailLinkRequiredError, provisionUser } from "../lib/provision";
import { claimState, isClaimed } from "../lib/replay";
import {
  clearSsoFlowCookies,
  clearSsoSessionCookie,
  createSsoFlowCookies,
  createSsoSessionCookie,
  readSsoFlowCookies,
  readSsoSession,
  safeNext,
} from "../lib/session";
import { SsoAccessDeniedError } from "../lib/verify";
import { csrfGuard } from "../middlewares/csrf";
import { exchangeSchema } from "../schemas/auth";

export const authRoutes = new Hono();

function notConfigured(c: Parameters<typeof errorResponse>[0], message: string) {
  auditReject("idp-reject", { reason: "not-configured" });
  return errorResponse(c, 503, "sso_not_configured", message);
}

function safeSession(header: string | null) {
  try {
    return readSsoSession(header);
  } catch {
    return null;
  }
}

/** GET /v1/auth/sso/login — initiate 1 tombol (302 IdP + 3 cookie alur). */
authRoutes.get("/login", (c) => {
  const config = getSsoConfig();
  if (!config.authorizationUrl || !config.clientId || !config.callbackUrl) {
    return notConfigured(c, "SSO belum dikonfigurasi. Hubungi admin HSE.");
  }
  const state = createState();
  const nonce = createNonce();
  const { verifier, challenge } = createPkcePair();
  const next = safeNext(c.req.query("next"));
  const res = new Response(null, {
    status: 302,
    headers: {
      location: buildAuthorizeUrl({ state, nonce, codeChallenge: challenge }),
      "cache-control": "no-store",
    },
  });
  // Urutan: cookie alur DULU, TANPA cookie sesi saat initiate.
  for (const cookie of createSsoFlowCookies({ state, nonce, verifier, next })) {
    res.headers.append("set-cookie", cookie);
  }
  return res;
});

/**
 * Inti exchange SSO — SUMBER TUNGGAL untuk POST /v1/auth/sso/exchange dan
 * GET kompat /api/auth/sso/callback (redirect_uri allowlist produksi PM).
 * Kedua route memanggil fungsi ini: TANPA duplikasi logika. Kontrak TETAP —
 * state vs cookie alur, idempotensi, SATU POST edge sso-token (JSON + apikey
 * anon BE-only, TANPA role layanan istimewa/TANPA retry), provision, urutan cookie.
 */
export async function runSsoExchange(c: Context, code: string, state: string) {
  const config = getSsoConfig();
  try {
    requireSsoConfig(config);
  } catch (err) {
    return notConfigured(c, err instanceof Error ? err.message : String(err));
  }

  const cookieHeader = c.req.header("cookie") ?? null;
  const flow = readSsoFlowCookies(cookieHeader);
  if (!flow || flow.state !== state) {
    auditReject("state-mismatch");
    return errorResponse(c, 400, "sso_state", "State tidak cocok. Mulai masuk kembali.");
  }
  const next = safeNext(flow.next);

  // Idempotensi: state terklaim + sesi sah → lanjut TANPA exchange kedua.
  if (isClaimed(state)) {
    if (safeSession(cookieHeader)) {
      const res = c.json({ next });
      for (const cookie of clearSsoFlowCookies()) res.headers.append("set-cookie", cookie);
      res.headers.set("cache-control", "no-store");
      return res;
    }
    auditReject("state-mismatch", { reason: "claimed" });
    return errorResponse(c, 400, "sso_state", "State sudah dipakai. Mulai masuk kembali.");
  }
  if (!claimState(state).ok) {
    auditReject("state-mismatch", { reason: "claimed" });
    return errorResponse(c, 400, "sso_state", "State sudah dipakai. Mulai masuk kembali.");
  }

  try {
    // Satu code = SATU POST edge. TANPA role layanan istimewa, TANPA retry.
    const { claims, email } = await exchangeAuthCode({
      code,
      codeVerifier: flow.verifier,
      redirectUri: config.callbackUrl,
    });
    const user = await provisionUser({
      sub: claims.sub,
      email,
      name: claims.name,
      role: claims.role,
      scope: claims.scope,
    });
    const res = c.json({ next });
    // URUTAN WAJIB: sapu cookie alur DULU, baru cookie sesi.
    for (const cookie of clearSsoFlowCookies()) res.headers.append("set-cookie", cookie);
    res.headers.append(
      "set-cookie",
      createSsoSessionCookie({
        userId: user.userId,
        supabaseSub: claims.sub,
        email,
        name: claims.name ?? "",
        role: claims.role,
        scope: claims.scope,
      }),
    );
    res.headers.set("cache-control", "no-store");
    return res;
  } catch (err) {
    // Label audit stabil: reason dari verify (role-mismatch/scope-missing/
    // claim-shape) diteruskan; email kosong (F4) punya label sendiri.
    // Browser tetap menerima 403 generik yang sama — kontrak tidak diubah.
    if (err instanceof SsoAccessDeniedError) {
      auditReject("role-scope", { reason: err.auditReason ?? "role-mismatch" });
      return errorResponse(c, 403, "forbidden", "Akun Anda tidak memiliki akses HSE — hubungi admin.");
    }
    if (err instanceof SsoEmailLinkRequiredError) {
      auditReject("role-scope", { reason: "email-missing" });
      return errorResponse(c, 403, "forbidden", "Akun Anda tidak memiliki akses HSE — hubungi admin.");
    }
    auditReject("jwt-invalid", { reason: "exchange-failed" });
    return errorResponse(c, 401, "sso_failed", "Pertukaran SSO gagal. Silakan coba lagi.");
  }
}

/** POST /v1/auth/sso/exchange — callback mesin (code sekali pakai). */
authRoutes.post(
  "/exchange",
  csrfGuard,
  zValidator("json", exchangeSchema, (result, c) => {
    if (!result.success) {
      return errorResponse(c, 400, "invalid_body", "Body harus { code, state }.");
    }
  }),
  async (c) => {
    const { code, state } = c.req.valid("json");
    return runSsoExchange(c, code, state);
  },
);

/** GET /v1/auth/sso/logout — hapus sesi + redirect (IdP bila terkonfigurasi). */
authRoutes.get("/logout", (c) => {
  const config = getSsoConfig();
  let location = "/login";
  if (config.logoutUrl) {
    try {
      const url = new URL(config.logoutUrl);
      url.searchParams.set("client_id", config.clientId);
      url.searchParams.set("post_logout_redirect_uri", `${config.appUrl}/login`);
      location = url.toString();
    } catch {
      location = "/login";
    }
  }
  const res = new Response(null, {
    status: 302,
    headers: { location, "cache-control": "no-store" },
  });
  res.headers.append("set-cookie", clearSsoSessionCookie());
  for (const cookie of clearSsoFlowCookies()) res.headers.append("set-cookie", cookie);
  return res;
});

/** POST /v1/auth/sso/logout — hapus sesi aplikasi (CSRF dijaga). */
authRoutes.post("/logout", csrfGuard, (c) => {
  const res = c.json({ ok: true });
  res.headers.append("set-cookie", clearSsoSessionCookie());
  for (const cookie of clearSsoFlowCookies()) res.headers.append("set-cookie", cookie);
  res.headers.set("cache-control", "no-store");
  return res;
});

/** /sso/link — OTP-linking warisan DIMATIKAN (SA V3 stub fail-closed). */
authRoutes.all("/link", (c) =>
  errorResponse(c, 404, "not_found", "Pengaitan akun tidak aktif. Gunakan SSO Nathara."),
);
