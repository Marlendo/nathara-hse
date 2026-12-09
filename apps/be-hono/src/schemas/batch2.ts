/**
 * B2-2 — zod edge untuk tiga domain kritis K3 (SA-HSE-0012 §7.2):
 * incidents → corrective-actions → hazard-assessments (+ signatures).
 *
 * Kontrak method/body/query TETAP vs `apps/web/src/lib/api/write.ts`
 * (`incidentCreate`, `incidentPatch`, `correctiveActionCreate`,
 * `correctiveActionPatch`) + `api/hazard-assessments/[id]/signatures/route.ts`.
 *
 * Semua field didefinisikan OPTIONAL: validator hanya memeriksa bentuk nilai
 * yang dikirim klien (enum/ujian panjang/uuid/tanggal). Field yang tidak
 * dikirim TIDAK diinject — DB schema yang memegang default (kontrak lama).
 * `z.looseObject()` = unknown key tetap lolos & diteruskan ke entity-registry
 * (yang memfilter kolom tabel) — jadi tidak ada field lama yang putus.
 *
 * Zod 4.6.7 (+ @hono/zod-validator 0.9.1). NOL dep baru (SA §12).
 */
import { z } from "zod";

const uuid = z.uuid("Expected a uuid");
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected a date (YYYY-MM-DD)");
const text = (max: number) => z.string().max(max);
const nullableText = (max: number) => z.string().max(max).nullish();

/* ------------------------------------------------------------------ incidents */
export const INCIDENT_TYPES = [
  "injury",
  "illness",
  "near_miss",
  "property_damage",
  "environmental",
  "security",
  "other",
] as const;
export const INCIDENT_SEVERITIES = [
  "first_aid_only",
  "medical_aid",
  "lost_time",
  "fatality",
  "no_injury",
] as const;
export const INCIDENT_STATUSES = [
  "reported",
  "under_investigation",
  "pending_review",
  "closed",
  "reopened",
] as const;

export const incidentWriteSchema = z.looseObject({
  type: z.enum(INCIDENT_TYPES).optional(),
  severity: z.enum(INCIDENT_SEVERITIES).optional(),
  status: z.enum(INCIDENT_STATUSES).optional(),
  reference: text(120).optional(),
  title: text(240).optional(),
  description: nullableText(5000),
  occurredAt: z.coerce.date().optional(),
  reportedAt: z.coerce.date().optional(),
  siteOrgUnitId: uuid.nullish(),
  location: nullableText(500),
  weather: nullableText(200),
  departmentId: uuid.nullish(),
  supervisorPersonId: uuid.nullish(),
  reportedByTenantUserId: uuid.nullish(),
  foremanText: nullableText(200),
  externalPeopleInvolved: nullableText(1000),
  witnesses: nullableText(1000),
  eventsLeadingUp: nullableText(5000),
  immediateActionTaken: nullableText(5000),
  ppeWorn: nullableText(1000),
  criticalInjury: z.boolean().optional(),
  ministryOfLabourNotified: z.boolean().optional(),
  firstAidGiven: z.boolean().optional(),
  firstAidProvider: nullableText(200),
  firstAidNotes: nullableText(5000),
  medicalAttentionReceived: z.boolean().optional(),
  emsCalled: z.boolean().optional(),
  hospitalName: nullableText(300),
  actualSeverity: z.number().int().min(1).max(5).nullish(),
  potentialSeverity: z.number().int().min(1).max(5).nullish(),
  processExperience: z.number().int().min(1).max(5).nullish(),
  crewResponse: z.number().int().min(1).max(5).nullish(),
  siteConditions: z.number().int().min(1).max(5).nullish(),
  experiencePersonName: nullableText(200),
  severityRating: z.number().int().min(1).max(5).nullish(),
  rootCause: nullableText(5000),
  inProgress: z.boolean().optional(),
  locked: z.boolean().optional(),
  assignedInvestigatorTenantUserId: uuid.nullish(),
  classificationId: uuid.nullish(),
});

/* --------------------------------------------------------- corrective actions */
export const CA_SEVERITIES = ["low", "medium", "high", "critical"] as const;
export const CA_STATUSES = [
  "open",
  "in_progress",
  "pending_verification",
  "closed",
  "cancelled",
] as const;
export const CA_SOURCES = [
  "inspection",
  "incident",
  "near_miss",
  "observation",
  "audit",
  "jsha",
  "other",
] as const;

export const correctiveActionWriteSchema = z.looseObject({
  reference: text(120).optional(),
  title: text(240).optional(),
  description: nullableText(5000),
  severity: z.enum(CA_SEVERITIES).optional(),
  status: z.enum(CA_STATUSES).optional(),
  assignedByTenantUserId: uuid.nullish(),
  ownerTenantUserId: uuid.nullish(),
  siteOrgUnitId: uuid.nullish(),
  assignedOn: isoDate.nullish(),
  dueOn: isoDate.nullish(),
  rootCause: nullableText(5000),
  actionTaken: nullableText(5000),
  source: z.enum(CA_SOURCES).optional(),
  sourceEntityType: nullableText(100),
  sourceEntityId: uuid.nullish(),
  sourceFormResponseId: uuid.nullish(),
  verificationRequired: z.boolean().optional(),
  verificationNotes: nullableText(5000),
  verifiedByTenantUserId: uuid.nullish(),
  closedAt: z.coerce.date().optional(),
  locked: z.boolean().optional(),
});

/* -------------------------------------------------------- hazard assessments */
export const HAZID_REVIEW_STATUSES = ["pending", "approved", "rejected"] as const;

export const hazidAssessmentWriteSchema = z.looseObject({
  reference: text(120).optional(),
  occurredAt: z.coerce.date().optional(),
  siteOrgUnitId: uuid.nullish(),
  locationOnSite: nullableText(500),
  projectOrgUnitId: uuid.nullish(),
  supervisorTenantUserId: uuid.nullish(),
  supervisorPersonId: uuid.nullish(),
  reportedByTenantUserId: uuid.nullish(),
  assessmentTypeId: uuid.nullish(),
  jobScope: nullableText(5000),
  signingRevision: z.number().int().min(1).max(10_000).optional(),
  inProgress: z.boolean().optional(),
  locked: z.boolean().optional(),
  reviewStatus: z.enum(HAZID_REVIEW_STATUSES).optional(),
  reviewNote: nullableText(5000),
});

/** Peta entitas B2-2 → validator. Entitas lain memakai `entityWriteBody` (B2-1). */
const B2_2_SCHEMAS: Record<string, z.ZodType> = {
  incidents: incidentWriteSchema,
  "corrective-actions": correctiveActionWriteSchema,
  "hazard-assessments": hazidAssessmentWriteSchema,
};

export type BodyValidation = { ok: true } | { ok: false; issues: string[] };

/**
 * Jalankan edge-zod untuk entitas B2-2. Kembalikan `ok` untuk entitas lain
 * (kontrak generik B2-1 tidak diubah). Tidak pernah mengubah body asli —
 * hasil parse DIBUANG, hanya issue yang dipakai untuk error 400 seragam.
 */
export function validateEntityWriteBody(entity: string, body: unknown): BodyValidation {
  const schema = B2_2_SCHEMAS[entity];
  if (!schema) return { ok: true };
  const parsed = schema.safeParse(body);
  if (parsed.success) return { ok: true };
  return {
    ok: false,
    issues: parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "(body)"}: ${issue.message}`)
      .slice(0, 20),
  };
}

/* ------------------------------------------------ signatures roster (GET) */
/** Prefix `crew*` mengikuti `parsePrefixedListParams(..., 'crew', ...)` lama. */
export const signatureRosterQuery = z.object({
  crewPage: z.coerce.number().int().min(1).max(10_000).default(1),
  crewPerPage: z.coerce.number().int().min(5).max(100).default(25),
  crewSort: z.literal("name").default("name"),
  crewDir: z.enum(["asc", "desc"]).default("asc"),
});

export const signatureParam = z.object({
  id: z.uuid("Record id must be a uuid"),
});
