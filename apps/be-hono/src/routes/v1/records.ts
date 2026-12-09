/** B2-1 — `/v1/records/sync`: batch edit compare-and-set (kontrak body TETAP). */
import { Hono } from "hono";
import { auditReject } from "../../lib/audit";
import { getEntityRow, patchEntityRow, publicApiEntity } from "../../lib/entity-registry";
import { apiError, apiHeaders } from "../../lib/http";
import { csrfGuard, hasPermission, requirePrincipal, type PrincipalEnv } from "../../lib/principal";
import { recordSyncBody } from "../../schemas/v1";

export const recordRoutes = new Hono<PrincipalEnv>();

recordRoutes.post("/sync", requirePrincipal, csrfGuard, async (c) => {
  const principal = c.get("principal");
  const parsed = recordSyncBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) {
    return apiError(c, 400, "invalid_request", "Body sinkronisasi tidak valid.", {
      issues: parsed.error.issues.slice(0, 10).map((i) => i.path.join(".")),
    });
  }
  const results: Array<{ entity: string; id: string; status: number; ok: boolean }> = [];
  for (const edit of parsed.data.edits) {
    const entity = publicApiEntity(edit.entity);
    const permission = entity?.patchPermission ?? null;
    if (!entity || !hasPermission(principal, permission)) {
      auditReject("record-sync-permission", { reason: edit.entity.slice(0, 32) });
      results.push({ entity: edit.entity, id: edit.id, status: 403, ok: false });
      continue;
    }
    try {
      const current = await getEntityRow(entity, principal, edit.id);
      if (!current) {
        results.push({ entity: edit.entity, id: edit.id, status: 404, ok: false });
        continue;
      }
      if (edit.baseValue !== undefined && current[edit.field] !== edit.baseValue) {
        results.push({ entity: edit.entity, id: edit.id, status: 409, ok: false });
        continue;
      }
      const updated = await patchEntityRow(entity, principal, edit.id, { [edit.field]: edit.value });
      results.push({ entity: edit.entity, id: edit.id, status: updated ? 200 : 404, ok: Boolean(updated) });
    } catch {
      auditReject("record-sync-error", { reason: "write" });
      results.push({ entity: edit.entity, id: edit.id, status: 500, ok: false });
    }
  }
  apiHeaders(c, principal);
  return c.json({
    applied: results.filter((r) => r.ok).length,
    results,
  });
});
