/**
 * SA-HSE-0025 Step 2 — decode + validasi ink tanda tangan (murni, tanpa DB/R2).
 *
 * Ink wajib data URL PNG/JPEG base64; byte hasil decode > 0 dan ≤ 2 MiB;
 * magic bytes harus cocok dengan tipe yang dideklarasikan. Error dibedakan
 * `invalid_ink` (400) vs `ink_too_large` (413) agar route memetakan kode
 * envelope yang tepat. Tanpa secret/PII — ink tidak pernah ditulis ke log.
 */
export class SignatureInkError extends Error {
  constructor(
    readonly code: "invalid_ink" | "ink_too_large",
    message: string,
  ) {
    super(message);
    this.name = "SignatureInkError";
  }
}

const DATA_URL_RE = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/]*={0,2})$/s;
const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024;

export type DecodedSignature = {
  bytes: Uint8Array;
  contentType: "image/png" | "image/jpeg";
  extension: "png" | "jpg";
};

export function decodeSignatureDataUrl(value: string): DecodedSignature {
  const match = DATA_URL_RE.exec(value.trim());
  if (!match || !match[2] || match[2].length % 4 !== 0) {
    throw new SignatureInkError("invalid_ink", "Signature must be a base64 PNG or JPEG data URL");
  }
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.length === 0) throw new SignatureInkError("invalid_ink", "Signature is empty");
  if (bytes.length > MAX_SIGNATURE_BYTES) {
    throw new SignatureInkError("ink_too_large", "Signature exceeds 2 MiB");
  }
  if (bytes.toString("base64").replace(/=+$/, "") !== match[2].replace(/=+$/, "")) {
    throw new SignatureInkError("invalid_ink", "Signature base64 payload is malformed");
  }
  const isPng =
    bytes.length >= 8 &&
    bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const isJpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const contentType = match[1] as "image/png" | "image/jpeg";
  if (
    (contentType === "image/png" && !isPng) ||
    (contentType === "image/jpeg" && !isJpeg)
  ) {
    throw new SignatureInkError(
      "invalid_ink",
      "Signature bytes do not match the declared image type",
    );
  }
  return { bytes, contentType, extension: contentType === "image/png" ? "png" : "jpg" };
}
