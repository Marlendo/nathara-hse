/**
 * SA-HSE-0025 Step 2 — modal kanvas tanda tangan (shared device operator HSE).
 *
 * Canvas pointer-events → data URL PNG dikirim ke endpoint C BE
 * (`POST /v1/hazard-assessments/:id/signatures/:signatureId/sign`).
 * Checkbox reviewed wajib dicentang (atestasi peninjauan isi) sebelum simpan.
 * NOL dependency baru; ink tidak pernah disimpan di browser (hanya memori).
 */
import { useEffect, useRef, useState } from "react";
import { ButtonGroup, actionLabel, termLabel } from "./ui/shared";

type SignaturePadProps = {
  title?: string;
  saving?: boolean;
  error?: string | null;
  onCancel: () => void;
  onSave: (ink: string) => void;
};

const WIDTH = 600;
const HEIGHT = 220;

export function SignaturePad({ title, saving = false, error, onCancel, onSave }: SignaturePadProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const [hasInk, setHasInk] = useState(false);
  const [reviewed, setReviewed] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.lineWidth = 2.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#0f172a";
  }, []);

  function point(event: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * WIDTH,
      y: ((event.clientY - rect.top) / rect.height) * HEIGHT,
    };
  }

  function onDown(event: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    drawingRef.current = true;
    const { x, y } = point(event);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y);
    ctx.stroke();
    setHasInk(true);
  }

  function onMove(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawingRef.current) return;
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) return;
    const { x, y } = point(event);
    ctx.lineTo(x, y);
    ctx.stroke();
    setHasInk(true);
  }

  function onUp() {
    drawingRef.current = false;
  }

  function clear() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, WIDTH, HEIGHT);
    setHasInk(false);
  }

  function save() {
    const canvas = canvasRef.current;
    if (!canvas || !hasInk || !reviewed || saving) return;
    onSave(canvas.toDataURL("image/png"));
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title ?? termLabel("signature")}
    >
      <div className="card w-full max-w-2xl space-y-3">
        <h2 className="text-lg font-semibold">{title ?? termLabel("signature")}</h2>
        <p className="muted">
          Gambar tanda tangan penandatangan pada kotak berikut. Pastikan isi penilaian sudah
          ditinjau sebelum menyimpan.
        </p>
        <div className="overflow-hidden rounded border bg-white">
          <canvas
            ref={canvasRef}
            width={WIDTH}
            height={HEIGHT}
            className="block h-auto w-full cursor-crosshair touch-none"
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={reviewed}
            disabled={saving}
            onChange={(event) => setReviewed(event.target.checked)}
          />
          Saya sudah meninjau isi penilaian
        </label>
        {error && (
          <p role="alert" className="text-sm font-medium text-red-700 dark:text-red-300">
            {error}
          </p>
        )}
        <ButtonGroup alignEnd>
          <button type="button" className="btn" disabled={saving || !hasInk} onClick={clear}>
            Bersihkan
          </button>
          <button type="button" className="btn" disabled={saving} onClick={onCancel}>
            {actionLabel("close")}
          </button>
          <button
            type="button"
            className="btn"
            disabled={saving || !hasInk || !reviewed}
            onClick={save}
          >
            {saving ? "Menyimpan…" : `${actionLabel("save")} ${termLabel("signature")}`}
          </button>
        </ButtonGroup>
      </div>
    </div>
  );
}
