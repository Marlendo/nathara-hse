/**
 * B2-6 — serializer ekspor TANPA dependency baru (SA-HSE-0012 §6/§7.2).
 *
 * Kontrak HTTP lama dipertahankan persis: CSV `text/csv; charset=utf-8` +
 * `attachment; filename="…"`, PDF `application/pdf` + `inline|attachment`
 * + `Content-Length`, gambar label `image/svg+xml`. Prefetch Next lama
 * dibalas 204. NOL library rendering PDF/QR/kanvas atau dep baru — PDF dibuat
 * dari objek PDF minimal (Helvetica, ASCII/WinAnsi) dan ZIP/XLSX minimal di server.
 *
 * NOL filename/token/secret/isi dokumen masuk audit — lihat `lib/audit.ts`.
 */
import type { Context } from "hono";
import { apiHeaders } from "./http";
import type { Principal } from "./principal";

export type ExportFile = {
  contentType: string;
  filename: string;
  inline?: boolean;
  extraHeaders?: Record<string, string>;
};

/** `isRouterPrefetch` lama — anchor prefetch tidak boleh menjalankan query/audit. */
export function isPrefetch(c: Context): boolean {
  return (
    c.req.header("next-router-prefetch") !== undefined ||
    c.req.header("purpose") === "prefetch" ||
    c.req.header("sec-purpose") === "prefetch"
  );
}

export function prefetchResponse(): Response {
  return new Response(null, { status: 204 });
}

export function safeFilename(value: unknown, fallback: string): string {
  const cleaned = String(value ?? "")
    .replace(/[^\w.\- ]+/g, "_")
    .slice(0, 180);
  return cleaned || fallback;
}

export function timestamped(prefix: string, ext: string): string {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  return `${prefix}-${stamp}.${ext}`;
}

export function fileResponse(
  c: Context,
  principal: Principal,
  body: Uint8Array | string,
  file: ExportFile,
): Response {
  const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
  apiHeaders(c, principal, {
    "Content-Type": file.contentType,
    "Content-Length": String(bytes.byteLength),
    "Content-Disposition": `${file.inline ? "inline" : "attachment"}; filename="${safeFilename(file.filename, "download")}"`,
    "Referrer-Policy": "no-referrer",
    ...(file.extraHeaders ?? {}),
  });
  return c.body(bytes as unknown as ArrayBuffer);
}

/* ----------------------------------- CSV ---------------------------------- */

/** RFC 4180 + hardening formula-injection (kontrak `lib/csv.ts` lama). */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export type CsvColumn = { key: string; label: string };

/** Sama seperti `exportColumnKey` lama — dipakai `?columns=key_1,key_2`. */
export function csvKey(label: string): string {
  return (
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "column"
  );
}

export function csvColumns(labels: readonly string[]): CsvColumn[] {
  const seen = new Map<string, number>();
  return labels.map((label) => {
    const base = csvKey(label);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return { key: count === 0 ? base : `${base}_${count + 1}`, label };
  });
}

/** `selectCsvColumns` lama: `searchParams.getAll('columns')`, fallback semua kolom. */
export function selectCsvColumns(params: URLSearchParams, columns: readonly CsvColumn[]) {
  const requested = params.getAll("columns").flatMap((value) => value.split(",")).filter(Boolean);
  const requestedSet = new Set(requested);
  const indexed = columns.map((column, index) => ({ column, index }));
  const selected = requested.length > 0
    ? indexed.filter(({ column }) => requestedSet.has(column.key))
    : indexed;
  const active = selected.length > 0 ? selected : indexed;
  return {
    headers: active.map(({ column }) => column.label),
    project: (row: readonly unknown[]) => active.map(({ index }) => row[index] ?? ""),
  };
}

export function csvResponse(
  c: Context,
  principal: Principal,
  filename: string,
  headers: readonly string[],
  rows: readonly (readonly unknown[])[],
  options: { bom?: boolean; prefix?: string } = {},
): Response {
  const lines = [headers.map(csvCell).join(","), ...rows.map((row) => row.map(csvCell).join(","))];
  const body = `${options.bom ? "\ufeff" : ""}${lines.join("\r\n")}\r\n`;
  return fileResponse(c, principal, body, {
    contentType: "text/csv; charset=utf-8",
    filename,
    extraHeaders: options.prefix ? { "X-Nathara-Export-Row-Limit": options.prefix } : undefined,
  });
}

/* ---------------------------------- XLSX ---------------------------------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[i] = value >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of bytes) value = CRC_TABLE[(value ^ byte) & 0xff]! ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

/** ZIP "stored" (tanpa kompresi) — cukup untuk XLSX minimal yang bisa dibuka. */
function zipStored(files: readonly { name: string; data: Uint8Array }[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = new TextEncoder().encode(file.name);
    const crc = crc32(file.data);
    const local = new Uint8Array(30 + name.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, 0x04034b50, true);
    view.setUint16(4, 20, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, file.data.length, true);
    view.setUint32(22, file.data.length, true);
    view.setUint16(26, name.length, true);
    local.set(name, 30);
    chunks.push(local, file.data);

    const entry = new Uint8Array(46 + name.length);
    const centralView = new DataView(entry.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, file.data.length, true);
    centralView.setUint32(24, file.data.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint32(42, offset, true);
    entry.set(name, 46);
    central.push(entry);
    offset += local.length + file.data.length;
  }
  const centralSize = central.reduce((sum, entry) => sum + entry.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, files.length, true);
  endView.setUint16(10, files.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  return new Uint8Array([...chunks, ...central, end].flatMap((chunk) => Array.from(chunk)));
}

const xmlEscape = (value: unknown) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

function excelColumn(index: number): string {
  let value = index + 1;
  let out = "";
  while (value > 0) {
    value -= 1;
    out = String.fromCharCode(65 + (value % 26)) + out;
    value = Math.floor(value / 26);
  }
  return out;
}

/** Workbook XLSX satu sheet (header + baris) — kontrak `format=xlsx` lama. */
export function buildXlsx(headers: readonly string[], rows: readonly (readonly unknown[])[]): Uint8Array {
  const all = [headers, ...rows];
  const sheetRows = all
    .map((row, rowIndex) =>
      `<row r="${rowIndex + 1}">${row
        .map((cell, colIndex) => {
          const value =
            typeof cell === "number" || typeof cell === "boolean"
              ? String(cell)
              : cell instanceof Date
                ? cell.toISOString()
                : String(cell ?? "");
          const ref = `${excelColumn(colIndex)}${rowIndex + 1}`;
          return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
        })
        .join("")}</row>`,
    )
    .join("");
  const encoder = new TextEncoder();
  return zipStored([
    {
      name: "[Content_Types].xml",
      data: encoder.encode(
        '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
      ),
    },
    {
      name: "_rels/.rels",
      data: encoder.encode(
        '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
      ),
    },
    {
      name: "xl/workbook.xml",
      data: encoder.encode(
        '<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Export" sheetId="1" r:id="rId1"/></sheets></workbook>',
      ),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: encoder.encode(
        '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
      ),
    },
    {
      name: "xl/worksheets/sheet1.xml",
      data: encoder.encode(
        `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${sheetRows}</sheetData></worksheet>`,
      ),
    },
  ]);
}

/* ----------------------------------- PDF ---------------------------------- */

function pdfText(value: unknown): string {
  return String(value ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[^\x20-\x7e]/g, "?")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .slice(0, 180);
}

/**
 * PDF minimal sah (catalog/pages/page/font/contents + xref). Cukup untuk
 * "PDF terbuka" pada smoketest; TANPA layout engine berat atau dep baru.
 */
export function buildPdf(title: string, lines: readonly string[]): Uint8Array {
  const content = [
    "BT",
    "/F1 14 Tf",
    "72 770 Td",
    "15 TL",
    `(${pdfText(title)}) Tj`,
    ...lines.slice(0, 54).flatMap((line) => ["T*", `(${pdfText(line)}) Tj`]),
    "ET",
  ].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(pdf);
}

export function pdfResponse(
  c: Context,
  principal: Principal,
  title: string,
  lines: readonly string[],
  filename: string,
  inline = true,
  extraHeaders?: Record<string, string>,
): Response {
  return fileResponse(c, principal, buildPdf(title, lines), {
    contentType: "application/pdf",
    filename: filename.endsWith(".pdf") ? filename : `${filename}.pdf`,
    inline,
    extraHeaders,
  });
}

/** Label image B2-3 — SVG inline, TANPA library raster. */
export function labelImageResponse(
  c: Context,
  principal: Principal,
  lines: readonly string[],
  filename = "equipment-labels.svg",
): Response {
  const esc = (value: unknown) =>
    String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .slice(0, 180);
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="240" viewBox="0 0 400 240">',
    '<rect width="400" height="240" fill="#ffffff"/>',
    '<rect x="4" y="4" width="392" height="232" fill="none" stroke="#0f172a" stroke-width="2"/>',
    '<text x="20" y="42" font-family="Helvetica,Arial,sans-serif" font-size="20" font-weight="bold" fill="#0f172a">NATHARA HSE</text>',
    ...lines.slice(0, 8).map((line, index) =>
      `<text x="20" y="${72 + index * 22}" font-family="Helvetica,Arial,sans-serif" font-size="14" fill="#0f172a">${esc(line)}</text>`,
    ),
    "</svg>",
  ].join("\n");
  return fileResponse(c, principal, svg, {
    contentType: "image/svg+xml; charset=utf-8",
    filename: filename.endsWith(".svg") ? filename : `${filename}.svg`,
    inline: true,
  });
}

/** UUID ketat — kontrak `isUuid` lama (404 untuk parameter invalid). */
export function isUuid(value: unknown): value is string {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value ?? ""));
}

/** Body JSONPOST dibatasi (kontrak 400/413/408 lama, TANPA dep parser). */
export async function readBoundedBody(
  c: Context,
  maxBytes = 256 * 1024,
): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; status: 400 | 413 }> {
  const header = c.req.header("content-length");
  if (header && Number(header) > maxBytes) return { ok: false, status: 413 };
  try {
    const raw = await c.req.text();
    if (raw.length > maxBytes) return { ok: false, status: 413 };
    if (!raw) return { ok: false, status: 400 };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, status: 400 };
    }
    return { ok: true, body: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, status: 400 };
  }
}
