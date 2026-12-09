/** B2-1 — skema zod edge. Zod 4.6.7 (+ @hono/zod-validator 0.9.1). */
import { z } from "zod";

export const idParam = z.object({ id: z.uuid("Record id must be a uuid") });
export const entityParam = z.object({
  entity: z.string().min(1).max(80).regex(/^[a-z0-9-]+$/),
});
export const entityRecordParam = entityParam.extend({ id: z.uuid("Record id must be a uuid") });

export const entityQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  q: z.string().max(200).default(""),
  sort: z.string().max(60).default("id"),
  order: z.enum(["asc", "desc"]).default("desc"),
});

/** Body tulis generik: JSON objek datar/bersarang terbatas, tanpa kunci sensitif. */
export const entityWriteBody = z
  .looseObject({})
  .superRefine((value, ctx) => {
    const entries = Object.entries(value);
    if (entries.length === 0 || entries.length > 120) {
      ctx.addIssue({ code: "custom", message: "Body must contain 1-120 fields" });
    }
    const walk = (node: unknown, depth: number) => {
      if (depth > 6) {
        ctx.addIssue({ code: "custom", message: "Body nesting too deep" });
        return;
      }
      if (Array.isArray(node)) {
        if (node.length > 200) ctx.addIssue({ code: "custom", message: "Array too large" });
        node.forEach((item) => walk(item, depth + 1));
      } else if (node && typeof node === "object") {
        for (const [key, item] of Object.entries(node)) {
          if (/^(password|secret|token|service[_]role|api[_-]?key|authorization)$/i.test(key)) {
            ctx.addIssue({ code: "custom", message: "Sensitive field is not allowed" });
          }
          walk(item, depth + 1);
        }
      }
    };
    for (const [, item] of entries) walk(item, 0);
  });

export const idempotencyHeader = z
  .string()
  .regex(/^[A-Za-z0-9._:-]{1,128}$/, "Idempotency-Key must be 1-128 URL-safe characters");

export const searchQuery = z.object({
  q: z.string().trim().min(2).max(100),
});

export const pickerQuery = z.object({
  lookup: z.string().min(1).max(100),
  query: z.string().max(100).default(""),
  selected: z.string().max(200).default(""),
  contextId: z.string().max(200).default(""),
});

const MAX_SYNC_EDITS = 100;

export const recordSyncBody = z.strictObject({
  edits: z
    .array(
      z.strictObject({
        entity: z.string().min(1).max(80),
        id: z.uuid(),
        field: z.string().min(1).max(80),
        value: z.unknown(),
        baseValue: z.unknown().optional(),
        deviceId: z.string().max(100).optional(),
      }),
    )
    .min(1)
    .max(MAX_SYNC_EDITS),
});

export const attachmentUploadBody = z.strictObject({
  fileName: z.string().min(1).max(180),
  contentType: z
    .string()
    .regex(/^(image|application|text|video|audio)\/[A-Za-z0-9.+-]{1,60}$/)
    .default("application/octet-stream"),
  contentBase64: z.string().min(1).max(16 * 1024 * 1024),
});

export const attachmentQuery = z.object({
  cap: z.string().max(200).default(""),
});

export const DIAGNOSTIC_KINDS = [
  "unhandled_error",
  "unhandled_rejection",
  "react_boundary",
  "deployment_stale",
  "smoke",
  "event_loop_delay",
] as const;
export const DIAGNOSTIC_ERROR_TYPES = [
  "runtime",
  "network",
  "render",
  "action",
  "unknown",
] as const;
export const DIAGNOSTIC_ROUTE_FAMILIES = [
  "dashboard",
  "incidents",
  "inspections",
  "people",
  "equipment",
  "training",
  "documents",
  "my",
  "other",
] as const;

/** Edge zod ketat — mirror `apps/web/src/app/api/diagnostics/route.ts`. */
export const diagnosticBody = z
  .strictObject({
    kind: z.enum(DIAGNOSTIC_KINDS),
    routeFamily: z.enum(DIAGNOSTIC_ROUTE_FAMILIES),
    deviceId: z.uuid(),
    clientRelease: z.string().regex(/^[a-f0-9]{40}$/).optional(),
    errorType: z.enum(DIAGNOSTIC_ERROR_TYPES),
    digest: z.string().regex(/^\d{1,20}$/).optional(),
    positions: z
      .array(z.string().max(240).regex(/^\/assets\/[A-Za-z0-9_./-]+\.js:\d{1,7}:\d{1,7}$/))
      .max(5)
      .default([]),
    delayMs: z.number().int().min(3_000).max(30_000).optional(),
    reason: z.enum(["version_mismatch", "action_not_found"]).optional(),
  })
  .refine(
    (event) =>
      event.kind === "event_loop_delay" ? event.delayMs !== undefined : event.delayMs === undefined,
    { message: "delayMs hanya untuk event_loop_delay" },
  );

export const domainEventParam = z.object({ id: z.uuid() });
