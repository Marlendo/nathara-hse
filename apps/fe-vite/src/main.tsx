/**
 * Nathara HSE — entry SPA statis (SA-HSE-0011).
 * createRoot (BUKAN hydrateRoot): tidak ada SSR. StrictMode aktif
 * (double-invoke HANYA di DEV, sesuai Context7 /react/react).
 */
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import { router } from "./router";
import "./styles.css";

const rootElement = document.getElementById("root");
if (rootElement && !rootElement.innerHTML) {
  createRoot(rootElement).render(
    <StrictMode>
      <RouterProvider router={router} />
    </StrictMode>,
  );
}
