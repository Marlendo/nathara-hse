/**
 * B2-8 — manifest/favicon compat (SA-HSE-0012 §5).
 *
 * Versi statis Nathara HSE: TANPA tenant DB, TANPA cookie, TANPA brand lama.
 * Dipakai sebagai fallback bila nginx belum menyajikan aset statis;
 * `favicon.ico` tetap 308 → `/icon0.svg` (kontrak handler lama).
 */
import { Hono } from "hono";

export const compatRoutes = new Hono();

const ICONS = [
  { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
  { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
  {
    src: "/icons/maskable-512.png",
    sizes: "512x512",
    type: "image/png",
    purpose: "maskable",
  },
];

compatRoutes.get("/manifest.webmanifest", (c) => {
  c.header("Cache-Control", "public, max-age=3600");
  c.header("X-Content-Type-Options", "nosniff");
  return c.json(
    {
      name: "Nathara HSE",
      short_name: "Nathara HSE",
      description: "Health & Safety platform — Nathara",
      start_url: "/",
      display: "standalone",
      background_color: "#ffffff",
      theme_color: "#1B2B4A",
      icons: ICONS,
    },
    200,
  );
});

compatRoutes.get("/favicon.ico", (c) => {
  c.header("Cache-Control", "public, max-age=3600");
  return c.redirect("/icon0.svg", 308);
});
