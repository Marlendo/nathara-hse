/**
 * Modul auth SSO — port 1:1 BFF Next (`/api/auth/sso/*`) ke Hono
 * (`/v1/auth/sso/*`), SA-HSE-0011 §4/§7. PKCE/verifier/anon key TETAP di BE.
 * FE hanya memegang code+state di URL yang dibuang segera.
 */
import { Hono, type Context } from "hono";
import { zValidator } from "@hono/zod-validator";
import { auditReject } from "../lib/audit";
import { appBase, getSsoConfig, requireSsoConfig } from "../lib/config";
import { errorResponse } from "../lib/errors";
import {
  buildAuthorizeUrl,
  createNonce,
  createPkcePair,
  createState,
  exchangeAuthCode,
  exchangeAuthCodeForGeneral,
} from "../lib/flow";
import {
  SsoEmailLinkRequiredError,
  provisionGeneralUser,
  provisionUser,
  syncEmployeeDisplayRole,
} from "../lib/provision";
import { claimState, isClaimed } from "../lib/replay";
import {
  SSO_DETECT_NEXT,
  classifyNext,
  clearSsoFlowCookies,
  clearSsoSessionCookie,
  createSsoFlowCookies,
  createSsoSessionCookie,
  isDetectNext,
  isGeneralNext,
  readSsoFlowCookies,
  readSsoSession,
  safeNext,
} from "../lib/session";
import { HSE_REQUIRED_ROLE, HSE_REQUIRED_SCOPE } from "../lib/config";
import { SsoAccessDeniedError, SsoJwtError } from "../lib/verify";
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
  // SA-0016 §5e: generik/absen → sentinel detect-role; eksplisit → allowlist.
  const next = classifyNext(c.req.query("next"));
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
  // Sentinel kelas-C TIDAK melewati safeNext; keluar generik = konstanta.
  const detect = isDetectNext(flow.next);
  const next = detect ? SSO_DETECT_NEXT : safeNext(flow.next);
  const generalPath = detect || isGeneralNext(next);

  // Idempotensi: state terklaim + sesi sah → lanjut TANPA exchange kedua.
  if (isClaimed(state)) {
    if (safeSession(cookieHeader)) {
      const res = c.json({ next: detect ? "/dashboard" : next });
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
    // Jalur umum memakai verifier WITHOUT role-guard (kripto identik) supaya
    // non-HSE sempat terdeteksi; deep-link sensitif tetap verifier A1 exact.
    const exchangeInput = {
      code,
      codeVerifier: flow.verifier,
      redirectUri: config.callbackUrl,
    };
    const { claims, email } = generalPath
      ? await exchangeAuthCodeForGeneral(exchangeInput)
      : await exchangeAuthCode(exchangeInput);

    // Detect-role PASCA-exchange, otoritatif dari KLAIM (bukan dari gema FE).
    const adminByClaim =
      claims.role === HSE_REQUIRED_ROLE && claims.scope === HSE_REQUIRED_SCOPE;
    if (!detect && !generalPath && !adminByClaim) {
      auditReject("role-scope", { reason: "session-guard" });
      return errorResponse(c, 403, "forbidden", "Akun Anda tidak memiliki akses HSE — hubungi admin.");
    }
    const user =
      detect || generalPath ? (adminByClaim ? provisionUser : provisionGeneralUser) : provisionUser;
    const provisioned = await user({
      sub: claims.sub,
      email,
      name: claims.name,
      role: claims.role,
      scope: claims.scope,
    });
    // SA-HSE-0039: sync DISPLAY-ONLY peran dari klaim terverifikasi — UPDATE
    // tenant_users milik userId ini. DILARANG INSERT (SA-0031 manual-only).
    // Fail-soft: gagal sync TIDAK menggagalkan login; log tersanitasi tanpa PII.
    try {
      await syncEmployeeDisplayRole(provisioned.userId, claims);
    } catch {
      auditReject("employee-role-sync", { reason: "update-failed" });
    }
    // SA-HSE-0031 (keputusan human) — keanggotaan HSE MANUAL-ONLY:
    // login/exchange TIDAK PERNAH membuat/mengaktifkan `tenant_users`.
    // Akun SSO tetap diprovision di `users` (tampil di Karyawan); admin
    // menambahkan anggota secara eksplisit dari halaman Organisasi.
    // Jalur otomatis lama SA-0028 dimatikan.
    // Konstanta internal untuk generik — kebal open-redirect by construction.
    const responseNext = detect ? "/dashboard" : next;
    const res = c.json({ next: responseNext });
    // URUTAN WAJIB: sapu cookie alur DULU, baru cookie sesi.
    for (const cookie of clearSsoFlowCookies()) res.headers.append("set-cookie", cookie);
    res.headers.append(
      "set-cookie",
      createSsoSessionCookie({
        userId: provisioned.userId,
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
      auditReject("identity", { reason: "email-missing" });
      return errorResponse(
        c,
        403,
        "forbidden",
        "Lengkapi email SSO Anda untuk melanjutkan.",
        { reason: "email-missing" },
      );
    }
    if (err instanceof SsoJwtError && err.code === "sub-missing") {
      auditReject("identity", { reason: "sub-missing" });
      return errorResponse(
        c,
        403,
        "forbidden",
        "Identitas SSO tidak lengkap. Masuk kembali dengan Nathara SSO.",
        { reason: "sub-missing" },
      );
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

/**
 * GET logout LOKAL aplikasi (keputusan human 2026-12-29, selaras Siakad/LMS/
 * SPMB): HAPUS redirect ke IdP logout — sesi IdP sengaja dibiarkan hidup
 * supaya Masuk berikutnya satu-klik (tanpa password). Selalu bersihkan 4
 * cookie aplikasi + 302 ke `${APP_URL}/login` (konstanta internal, BUKAN input
 * user). Idempoten tanpa sesi. `SSO_LOGOUT_URL` tidak lagi dipakai handler ini.
 */
export function ssoLogoutResponse(_c: Context): Response {
  const res = new Response(null, {
    status: 302,
    headers: { location: `${appBase()}/login`, "cache-control": "no-store" },
  });
  res.headers.append("set-cookie", clearSsoSessionCookie());
  for (const cookie of clearSsoFlowCookies()) res.headers.append("set-cookie", cookie);
  return res;
}

/** POST logout LOKAL — hapus 4 cookie aplikasi (CSRF dijaga); tanpa redirect IdP; idempoten tanpa sesi. */
export function ssoLogoutPostResponse(c: Context): Response {
  const res = c.json({ ok: true });
  res.headers.append("set-cookie", clearSsoSessionCookie());
  for (const cookie of clearSsoFlowCookies()) res.headers.append("set-cookie", cookie);
  res.headers.set("cache-control", "no-store");
  return res;
}

authRoutes.get("/logout", ssoLogoutResponse);
authRoutes.post("/logout", csrfGuard, ssoLogoutPostResponse);

/**
 * Alias STATIS `/v1/auth/logout` yang dipakai menu FE (`pages.tsx`,
 * `batch2-b27.tsx`). Wajib didaftarkan SEBELUM generik `/:entity/:id`
 * (`app.ts`) — tanpa alias ini, GET logout jatuh ke `entityRecordParam`
 * (`schemas/v1.ts`) dan membalas 400 "Record id must be a uuid".
 * Satu handler dengan `/v1/auth/sso/logout`, NOL operasi DB/sesi server.
 */
export const logoutCompatRoutes = new Hono();
logoutCompatRoutes.get("/logout", ssoLogoutResponse);
logoutCompatRoutes.post("/logout", csrfGuard, ssoLogoutPostResponse);

/** /sso/link — OTP-linking warisan DIMATIKAN (SA V3 stub fail-closed). */
authRoutes.all("/link", (c) =>
  errorResponse(c, 404, "not_found", "Pengaitan akun tidak aktif. Gunakan SSO Nathara."),
);
