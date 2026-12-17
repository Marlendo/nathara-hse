/**
 * SA-HSE-0033 P5 — zod edge untuk resource master data HIRA E1
 * (`hazard-types` + `hazards`) di `/v1/hazid-libraries`.
 *
 * Body MUTlak `strictObject`: field server-managed (`tenantId`, `id`,
 * `createdAt`, `updatedAt`, `deletedAt`) ditolak 400 bila dikirim klien.
 * PATCH wajib membawa minimal satu field yang boleh diubah.
 * NOL dependency baru (zod 4.6.7 sudah ada), NOL perubahan enum/DB.
 */
import { z } from "zod";

const uuid = z.uuid("Expected a uuid");
const name = (max: number) => z.string().trim().min(1).max(max);
const nullableText = (max: number) => z.string().trim().max(max).nullish();
const color = z
  .string()
  .trim()
  .regex(/^#[0-9a-fA-F]{6}$/, "Expected a hex color (#rrggbb)");

/* ------------------------------- hazard types ------------------------------ */

export const hazardTypeCreateBody = z.strictObject({
  name: name(200),
  description: nullableText(5000),
  color: color.optional(),
  iconKey: nullableText(64),
});

export const hazardTypePatchBody = z
  .strictObject({
    name: name(200).optional(),
    description: nullableText(5000),
    color: color.optional(),
    iconKey: nullableText(64),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Minimal satu field harus dikirim",
  });

export const hazardTypeListQuery = z.object({
  q: z.string().trim().max(200).default(""),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/* --------------------------------- hazards -------------------------------- */

export const hazardCreateBody = z.strictObject({
  name: name(240),
  description: nullableText(5000),
  hazardTypeId: uuid.nullish(),
  standardControls: nullableText(5000),
  risks: nullableText(5000),
  photoAttachmentId: uuid.nullish(),
});

export const hazardPatchBody = z
  .strictObject({
    name: name(240).optional(),
    description: nullableText(5000),
    hazardTypeId: uuid.nullish(),
    standardControls: nullableText(5000),
    risks: nullableText(5000),
    photoAttachmentId: uuid.nullish(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Minimal satu field harus dikirim",
  });

export const hazardListQuery = z.object({
  q: z.string().trim().max(200).default(""),
  typeId: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/* --------------------------------- bersama -------------------------------- */

export const libraryIdParam = z.object({ id: uuid });
