/**
 * B2-2/B2-3/B2-4 — zod edge untuk domain bisnis (SA-HSE-0012 §7.2):
 * incidents → corrective-actions → hazard-assessments (+ signatures);
 * B2-3: inspections → equipment → locations;
 * B2-4: people → training → ppe (+ badge read non-PDF).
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

/* ---------------------------------------------------------------- inspections */
export const INSPECTION_STATUSES = ["draft", "in_progress", "submitted", "closed"] as const;

export const inspectionWriteSchema = z.looseObject({
  reference: text(120).optional(),
  typeId: uuid.optional(),
  status: z.enum(INSPECTION_STATUSES).optional(),
  locked: z.boolean().optional(),
  occurredAt: z.coerce.date().optional(),
  siteOrgUnitId: uuid.nullish(),
  locationOnSite: nullableText(500),
  inspectorTenantUserId: uuid.nullish(),
  supervisorTenantUserId: uuid.nullish(),
  foremanPersonIds: z.array(uuid).max(100).optional(),
  foremanText: nullableText(500),
  customerOrgUnitId: uuid.nullish(),
  customerContactPersonId: uuid.nullish(),
  customerContactName: nullableText(200),
  customerSignatureAttachmentId: uuid.nullish(),
  customerSignerName: nullableText(200),
  customerSignedAt: z.coerce.date().optional(),
  notes: nullableText(5000),
  submittedAt: z.coerce.date().optional(),
  submittedByTenantUserId: uuid.nullish(),
  closedAt: z.coerce.date().optional(),
  closedByTenantUserId: uuid.nullish(),
  metadata: z.looseObject({}).optional(),
});

/* ------------------------------------------------------------------ equipment */
export const EQUIPMENT_STATUSES = [
  "in_service",
  "out_of_service",
  "in_repair",
  "lost",
  "retired",
] as const;
export const EQUIPMENT_OWNERSHIPS = ["owned", "rented", "leased"] as const;

export const equipmentWriteSchema = z.looseObject({
  typeId: uuid.nullish(),
  categoryId: uuid.nullish(),
  departmentId: uuid.nullish(),
  assetTag: text(240).optional(),
  serialNumber: nullableText(240),
  name: text(240).optional(),
  description: nullableText(5000),
  notes: nullableText(5000),
  qrToken: text(240).optional(),
  status: z.enum(EQUIPMENT_STATUSES).optional(),
  isDraft: z.boolean().optional(),
  manufacturer: nullableText(240),
  model: nullableText(240),
  modelYear: z.number().int().min(1900).max(2200).nullish(),
  purchaseDate: isoDate.nullish(),
  purchasePrice: z.coerce.number().min(0).nullish(),
  purchaseVendor: nullableText(240),
  warrantyExpiresOn: isoDate.nullish(),
  ownership: z.enum(EQUIPMENT_OWNERSHIPS).optional(),
  rentalProvider: nullableText(240),
  rentalEndsOn: isoDate.nullish(),
  vin: nullableText(100),
  licensePlate: nullableText(100),
  registrationExpiresOn: isoDate.nullish(),
  insuranceExpiresOn: isoDate.nullish(),
  currentHours: z.coerce.number().min(0).nullish(),
  currentOdometer: z.number().int().min(0).nullish(),
  metersUpdatedAt: z.coerce.date().optional(),
  fuelType: nullableText(100),
  powerRating: nullableText(100),
  capacity: nullableText(200),
  weight: nullableText(100),
  dimensions: nullableText(200),
  currentSiteOrgUnitId: uuid.nullish(),
  currentHolderPersonId: uuid.nullish(),
  photoAttachmentId: uuid.nullish(),
  manualAttachmentId: uuid.nullish(),
  requiresPreUseInspection: z.boolean().optional(),
  preUseInspectionTypeId: uuid.nullish(),
  lastPreUseInspectionAt: z.coerce.date().optional(),
  isMissing: z.boolean().optional(),
  lastSeenAt: z.coerce.date().optional(),
  lastSeenSiteOrgUnitId: uuid.nullish(),
  lastSeenHolderPersonId: uuid.nullish(),
  missingReportedAt: z.coerce.date().optional(),
  missingLastSeenAt: isoDate.nullish(),
  missingLastSeenLocation: nullableText(500),
  missingNotes: nullableText(5000),
  missingFoundAt: z.coerce.date().optional(),
  bulkQrToken: text(120).nullish(),
  bulkQrGeneratedAt: z.coerce.date().optional(),
  isAvailableForCheckout: z.boolean().optional(),
  metadata: z.looseObject({}).optional(),
});

/* ------------------------------------------------------------------ locations */
export const ORG_UNIT_LEVELS = ["customer", "project", "site", "area"] as const;

export const locationWriteSchema = z.looseObject({
  parentId: uuid.nullish(),
  level: z.enum(ORG_UNIT_LEVELS).optional(),
  name: text(240).optional(),
  code: text(120).nullish(),
  lat: z.number().min(-90).max(90).nullish(),
  lng: z.number().min(-180).max(180).nullish(),
  geofenceMeters: z.number().int().min(0).max(1_000_000).nullish(),
  isEquipmentBase: z.boolean().optional(),
  address: z.looseObject({
    line1: text(240).optional(),
    line2: text(240).optional(),
    city: text(120).optional(),
    region: text(120).optional(),
    postal: text(40).optional(),
    country: text(120).optional(),
  }).optional(),
  metadata: z.looseObject({}).optional(),
});

/* -------------------------------------------------------------------- people */
export const PEOPLE_STATUSES = ["active", "inactive", "terminated"] as const;

export const personWriteSchema = z.looseObject({
  // users.id = text (bukan uuid) di schema org.ts — ikuti tipe kolom asli.
  userId: nullableText(200),
  employeeNo: nullableText(120),
  externalEmployeeId: nullableText(120),
  firstName: text(240).optional(),
  lastName: text(240).optional(),
  formalName: nullableText(240),
  dateOfBirth: isoDate.nullish(),
  hireDate: isoDate.nullish(),
  terminationDate: isoDate.nullish(),
  departmentId: uuid.nullish(),
  tradeId: uuid.nullish(),
  crewId: uuid.nullish(),
  locationOrgUnitId: uuid.nullish(),
  email: nullableText(320),
  phone: nullableText(80),
  photoAttachmentId: uuid.nullish(),
  managerPersonId: uuid.nullish(),
  signatureAttachmentId: uuid.nullish(),
  // badgeToken disaring `safeRow`/`insertEntityRow` (SENSITIVE /token/i).
  badgeToken: nullableText(240),
  emergencyContactName: nullableText(240),
  emergencyContactPhone: nullableText(80),
  notes: nullableText(5000),
  status: z.enum(PEOPLE_STATUSES).optional(),
  groupIds: z.array(uuid).max(500).optional(),
  titleIds: z.array(uuid).max(500).optional(),
  metadata: z.looseObject({}).optional(),
});

/* ------------------------------------------------------------------ training */
export const TRAINING_RECORD_SOURCES = [
  "class",
  "self_paced",
  "evaluator",
  "external_upload",
  "migrated",
] as const;
export const TRAINING_CERTIFICATE_TYPES = ["auto", "photo"] as const;

export const trainingRecordWriteSchema = z.looseObject({
  personId: uuid.nullish(),
  courseId: uuid.nullish(),
  source: z.enum(TRAINING_RECORD_SOURCES).optional(),
  classId: uuid.nullish(),
  score: z.number().int().min(0).max(1000).nullish(),
  grade: z.number().int().min(0).max(100).nullish(),
  completedOn: isoDate.optional(),
  expiresOn: isoDate.nullish(),
  instructor: nullableText(240),
  evaluatorPersonId: uuid.nullish(),
  certificateType: z.enum(TRAINING_CERTIFICATE_TYPES).nullish(),
  certificateAttachmentId: uuid.nullish(),
  issuedByTenantUserId: uuid.nullish(),
  details: nullableText(5000),
  notes: nullableText(5000),
});

/* ----------------------------------------------------------------------- ppe */
export const PPE_ITEM_STATUSES = [
  "in_stock",
  "issued",
  "returned",
  "out_of_service",
  "discarded",
  "expired",
] as const;

export const ppeItemWriteSchema = z.looseObject({
  typeId: uuid.optional(),
  serialNumber: nullableText(200),
  size: nullableText(80),
  status: z.enum(PPE_ITEM_STATUSES).optional(),
  isDraft: z.boolean().optional(),
  currentHolderPersonId: uuid.nullish(),
  purchaseDate: isoDate.nullish(),
  expiresOn: isoDate.nullish(),
  notes: nullableText(5000),
  lastInspectionOn: isoDate.nullish(),
  nextInspectionDue: isoDate.nullish(),
  lastAnnualInspectionOn: isoDate.nullish(),
  nextAnnualInspectionDue: isoDate.nullish(),
  metadata: z.looseObject({}).optional(),
});

/** Peta entitas → validator edge. Entitas lain memakai `entityWriteBody` (B2-1). */
const ENTITY_EDGE_SCHEMAS: Record<string, z.ZodType> = {
  incidents: incidentWriteSchema,
  "corrective-actions": correctiveActionWriteSchema,
  "hazard-assessments": hazidAssessmentWriteSchema,
  inspections: inspectionWriteSchema,
  equipment: equipmentWriteSchema,
  locations: locationWriteSchema,
  "org-units": locationWriteSchema,
  // B2-4 — SDM: people + training + ppe.
  people: personWriteSchema,
  training: trainingRecordWriteSchema,
  ppe: ppeItemWriteSchema,
};

export type BodyValidation = { ok: true } | { ok: false; issues: string[] };

/**
 * Jalankan edge-zod untuk entitas B2-2/B2-3/B2-4. Kembalikan `ok` untuk entitas lain
 * (kontrak generik B2-1 tidak diubah). Tidak pernah mengubah body asli —
 * hasil parse DIBUANG, hanya issue yang dipakai untuk error 400 seragam.
 */
export function validateEntityWriteBody(entity: string, body: unknown): BodyValidation {
  const schema = ENTITY_EDGE_SCHEMAS[entity];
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
