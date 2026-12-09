import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Nathara HSE — SPA statis (Vite 7.3.8 / plugin-react 5.2.0), SA-HSE-0011.
 *
 * `dist/` = html + css + js, 0 secret. PKCE/anon key/HSE_APP_SECRET TIDAK
 * pernah masuk bundle: FE hanya memanggil `/v1/*` same-origin. `VITE_*`
 * (bila dipakai) = publik SAJA, di-bake saat build — DILARANG anon/service key.
 */
export default defineConfig({
  plugins: [react()],
  server: {
    // Dev-only: BE Hono berjalan di :4000. Produksi = nginx proxy /v1/.
    proxy: {
      "/v1": { target: "http://localhost:4000", changeOrigin: true },
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
    target: "es2022",
  },
});
