/**
 * B2-8 — viewer WOPI tipis + stub final non-SSO (SA-HSE-0012 §5/§7.2).
 *
 * Viewer TIDAK memuat kredensial: BE membuat tanda tangan WOPI dan mengembalikan
 * URL editor jadi. FE hanya menaruh URL itu ke iframe (`viewerUrl`), tidak
 * pernah membaca/menyimpan kode rahasia (NOL localStorage/sessionStorage).
 *
 * Invite/verify/kiosk sengaja berupa halaman fail-closed TANPA input PIN,
 * grant, kata sandi, atau tautan aktif — SSO satu-satunya jalan masuk.
 */
import { useEffect, useRef, useState } from "react";
import { useParams } from "@tanstack/react-router";
import { apiFetch } from "../lib/api";
import { EmptyState } from "./ui/shared";

type ViewerState = "loading" | "ready" | "disabled" | "error";

export function WopiViewerPage() {
  const params = useParams({ strict: false }) as { fileId?: string };
  const [state, setState] = useState<ViewerState>("loading");
  const [viewerUrl, setViewerUrl] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return; // StrictMode DEV double-invoke: jalan 1x.
    started.current = true;
    const fileId = params.fileId ?? "";
    void apiFetch<{ viewerUrl?: string }>("/wopi/session", {
      method: "POST",
      body: JSON.stringify({ fileId, target: "document", canWrite: true }),
    }).then(({ status, data }) => {
      if (status === 200 && data?.viewerUrl) {
        setViewerUrl(data.viewerUrl);
        setState("ready");
        return;
      }
      if (status === 401) {
        const next = window.location.pathname + window.location.search;
        window.location.assign(`/login?next=${encodeURIComponent(next)}`);
        return;
      }
      setState(status === 503 ? "disabled" : "error");
    });
  }, [params.fileId]);

  return (
    <section className="page">
      <div className="card space-y-3">
        <h1>Editor dokumen</h1>
        {state === "loading" && <EmptyState>Menyiapkan editor…</EmptyState>}
        {state === "disabled" && (
          <p className="muted">
            Editor tidak tersedia untuk Nathara HSE saat ini. Master dokumen tetap dapat
            diunduh lewat aplikasi.
          </p>
        )}
        {state === "error" && (
          <p role="alert">Editor gagal dibuka. Muat ulang halaman atau hubungi admin HSE.</p>
        )}
        <a className="btn" href="/documents">
          Kembali ke dokumen
        </a>
      </div>
      {state === "ready" && viewerUrl && (
        <iframe
          title="Nathara HSE document editor"
          src={viewerUrl}
          className="hse-wopi-frame"
          allow="clipboard-write"
        />
      )}
    </section>
  );
}

/** Halaman mati untuk alur warisan non-SSO — TANPA input kredensial/redirect loop. */
export function FailClosedPage({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <section className="page">
      <div className="card space-y-3">
        <h1>{title}</h1>
        <p className="muted">{description}</p>
        <a className="btn" href="/login">
          Masuk dengan Nathara SSO
        </a>
      </div>
    </section>
  );
}
