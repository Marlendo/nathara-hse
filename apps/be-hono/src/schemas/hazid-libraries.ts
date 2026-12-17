/**
 * SA-HSE-0033 P5/P6/P7 — zod edge untuk resource master data HIRA E1 + E2 + E3
 * (`hazard-types`, `hazards`, `hazard-sets`, `tasks`, `assessment-types`,
 * `members`) di `/v1/hazid-libraries`.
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

/* ------------------------------- hazard sets ------------------------------- */

// jsonb `hazard_ids` TIDAK punya FK: semua id wajib diveris ke tenant di BE.
const hazardIds = z.array(uuid).max(500);

export const hazardSetCreateBody = z.strictObject({
  name: name(200),
  description: nullableText(5000),
  hazardIds: hazardIds.optional(),
});

export const hazardSetPatchBody = z
  .strictObject({
    name: name(200).optional(),
    description: nullableText(5000),
    hazardIds: hazardIds.optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Minimal satu field harus dikirim",
  });

export const hazardSetListQuery = z.object({
  q: z.string().trim().max(200).default(""),
  hazardId: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/* ---------------------------------- tasks --------------------------------- */

/** Skor 1..5 (E-P4 / E-N4): 0 atau 6 ditolak 400 oleh schema. */
const score = z.number().int().min(1).max(5);

export const taskCreateBody = z.strictObject({
  name: name(240),
  description: nullableText(5000),
  hazardIds: hazardIds.optional(),
  controls: nullableText(5000),
  swpDocumentId: uuid.nullish(),
  sjpDocumentId: uuid.nullish(),
  preLikelihood: score.nullish(),
  preSeverity: score.nullish(),
  postLikelihood: score.nullish(),
  postSeverity: score.nullish(),
});

export const taskPatchBody = z
  .strictObject({
    name: name(240).optional(),
    description: nullableText(5000),
    hazardIds: hazardIds.optional(),
    controls: nullableText(5000),
    swpDocumentId: uuid.nullish(),
    sjpDocumentId: uuid.nullish(),
    preLikelihood: score.nullish(),
    preSeverity: score.nullish(),
    postLikelihood: score.nullish(),
    postSeverity: score.nullish(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Minimal satu field harus dikirim",
  });

export const taskListQuery = z.object({
  q: z.string().trim().max(200).default(""),
  hazardId: uuid.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/* ---------------------------- assessment types ----------------------------- */

/**
 * SA-HSE-0033 P7 (E3) — jenis penilaian. Enum `style` SUDAH ada di DB
 * (`hazid_assessment_style`), NOL perubahan enum. `availableToGroupIds`
 * (legacy) sengaja tidak diekspos: nilainya tetap `[]` dari server sampai
 * ada keputusan terpisah (D33-16 = fase lanjutan).
 */
export const assessmentTypeStyle = z.enum(["task_based", "hazard_based"]);
const assessmentFlag = z.boolean();

export const assessmentTypeCreateBody = z.strictObject({
  name: name(200),
  description: nullableText(5000),
  style: assessmentTypeStyle.optional(),
  hasPPE: assessmentFlag.optional(),
  hasQuestions: assessmentFlag.optional(),
  hasRiskRatings: assessmentFlag.optional(),
  defaultHazardSetId: uuid.nullish(),
});

export const assessmentTypePatchBody = z
  .strictObject({
    name: name(200).optional(),
    description: nullableText(5000),
    style: assessmentTypeStyle.optional(),
    hasPPE: assessmentFlag.optional(),
    hasQuestions: assessmentFlag.optional(),
    hasRiskRatings: assessmentFlag.optional(),
    defaultHazardSetId: uuid.nullish(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    message: "Minimal satu field harus dikirim",
  });

export const assessmentTypeListQuery = z.object({
  q: z.string().trim().max(200).default(""),
  style: assessmentTypeStyle.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

/* --------------------------------- bersama -------------------------------- */

export const libraryIdParam = z.object({ id: uuid });

/** Panel anggota kumpulan/tugas: tambah & lepas satu hazard. */
export const memberAddBody = z.strictObject({ hazardId: uuid });
export const memberParam = z.object({ id: uuid, hazardId: uuid });
