/**
 * SA-HSE-0025 Step 2 — unit test decode ink tanda tangan (U8–U13, tanpa DB/R2).
 * Jalankan: `bun test apps/be-hono/src/lib/signature-ink.test.ts`
 */
import { describe, expect, test } from "bun:test";
import { SignatureInkError, decodeSignatureDataUrl } from "./signature-ink";

// PNG 1×1 transparan (67 byte) — fixture publik standar.
const PNG_1X1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
// JPEG minimal: SOI + APP0/JFIF … EOI (magic FF D8 FF … FF D9).
const JPEG_MIN = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
  Buffer.from("JFIF\0", "binary"),
  Buffer.alloc(9),
  Buffer.from([0xff, 0xd9]),
]);
const JPEG_URL = `data:image/jpeg;base64,${JPEG_MIN.toString("base64")}`;

function expectCode(fn: () => unknown, code: "invalid_ink" | "ink_too_large") {
  try {
    fn();
  } catch (err) {
    expect(err instanceof SignatureInkError).toBe(true);
    expect((err as SignatureInkError).code).toBe(code);
    return;
  }
  throw new Error(`expected SignatureInkError ${code}`);
}

describe("signature-ink (SA-0025 Step 2)", () => {
  test("U8: data URL PNG 1×1 valid → decode ok image/png", () => {
    const decoded = decodeSignatureDataUrl(PNG_1X1);
    expect(decoded.contentType).toBe("image/png");
    expect(decoded.extension).toBe("png");
    expect(decoded.bytes.length).toBeGreaterThan(0);
  });

  test("U9: data URL JPEG valid → extension jpg", () => {
    const decoded = decodeSignatureDataUrl(JPEG_URL);
    expect(decoded.contentType).toBe("image/jpeg");
    expect(decoded.extension).toBe("jpg");
  });

  test("U10: prefix bukan data:image/png|jpeg → invalid_ink", () => {
    expectCode(() => decodeSignatureDataUrl("data:image/gif;base64,R0lGODdh"), "invalid_ink");
    expectCode(() => decodeSignatureDataUrl("https://example.test/x.png"), "invalid_ink");
    expectCode(() => decodeSignatureDataUrl("data:image/png,R0lHM"), "invalid_ink");
  });

  test("U11: base64 rusak / panjang tidak %4 → invalid_ink", () => {
    expectCode(() => decodeSignatureDataUrl("data:image/png;base64,AAA"), "invalid_ink");
    expectCode(() => decodeSignatureDataUrl("data:image/png;base64,AA=A"), "invalid_ink");
    expectCode(() => decodeSignatureDataUrl("data:image/png;base64,"), "invalid_ink");
  });

  test("U12: magic bytes tidak cocok tipe → invalid_ink", () => {
    // Byte JPEG dideklarasikan PNG dan sebaliknya.
    expectCode(
      () => decodeSignatureDataUrl(`data:image/png;base64,${JPEG_MIN.toString("base64")}`),
      "invalid_ink",
    );
    expectCode(
      () =>
        decodeSignatureDataUrl(
          `data:image/jpeg;base64,${PNG_1X1.replace("data:image/png;base64,", "")}`,
        ),
      "invalid_ink",
    );
  });

  test("U13: byte > 2 MiB → ink_too_large", () => {
    const big = Buffer.alloc(2 * 1024 * 1024 + 1);
    big.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expectCode(
      () => decodeSignatureDataUrl(`data:image/png;base64,${big.toString("base64")}`),
      "ink_too_large",
    );
  });
});
