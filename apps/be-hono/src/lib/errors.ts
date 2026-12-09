import type { Context } from "hono";

/** Format error seragam SEMUA endpoint: { error: { code, message, details? } }. */
export type ErrorStatus =
  | 400
  | 401
  | 403
  | 404
  | 405
  | 408
  | 409
  | 413
  | 422
  | 415
  | 429
  | 500
  | 502
  | 503;

export function errorResponse(
  c: Context,
  status: ErrorStatus,
  code: string,
  message: string,
  details?: unknown,
) {
  const body: { error: { code: string; message: string; details?: unknown } } = {
    error: { code, message },
  };
  if (details !== undefined) body.error.details = details;
  return c.json(body, status);
}
