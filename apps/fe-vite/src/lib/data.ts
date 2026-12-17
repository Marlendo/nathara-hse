/**
 * B2-1 — pemanggil data same-origin `/v1/*` untuk dashboard/search/my.
 * HANYA endpoint publik FE; secret (anon key, PKCE, HSE_APP_SECRET) tetap BE.
 * Kontrak response mengikuti handler lama (`SearchResponse`, entity page).
 */
import { apiFetch, type ApiResult } from "./api";

export type EntityPage<T = Record<string, unknown>> = {
  entity: string;
  data: T[];
  total: number;
  limit: number;
  offset: number;
};

export type SearchItem = { id: string; label: string; sublabel?: string; href: string };
export type SearchGroup = {
  type:
    | "incidents"
    | "corrective_actions"
    | "people"
    | "equipment"
    | "documents"
    | "hazid_assessments";
  total: number;
  items: SearchItem[];
};
export type SearchResponse = { q: string; groups: SearchGroup[] };

export async function listEntity<T = Record<string, unknown>>(
  entity: string,
  params: { limit?: number; offset?: number; q?: string; status?: string } = {},
): Promise<ApiResult<EntityPage<T>>> {
  const search = new URLSearchParams();
  if (params.limit) search.set("limit", String(params.limit));
  if (params.offset) search.set("offset", String(params.offset));
  if (params.q) search.set("q", params.q);
  // Filter status dikirim sebagai query param request SAJA — tidak menyentuh
  // URL/history halaman. "all" = tanpa filter (default dropdown "Semua").
  if (params.status && params.status !== "all") search.set("status", params.status);
  const suffix = search.size ? `?${search.toString()}` : "";
  return apiFetch<EntityPage<T>>(`/${entity}${suffix}`);
}

export async function globalSearch(q: string): Promise<ApiResult<SearchResponse>> {
  return apiFetch<SearchResponse>(`/search?q=${encodeURIComponent(q)}`);
}

/* --------------------- SA-HSE-0033 P4 — sebaran risiko HIRA ---------------- */
export type RiskBandKey = "low" | "medium" | "high";

export type RiskSummary = {
  basis: "pre" | "post";
  activeOnly: boolean;
  total: number;
  rated: number;
  unrated: number;
  bands: Array<{ key: RiskBandKey; label: string; color: string; count: number }>;
  matrixConfigured: boolean;
  source: "matrix" | "threshold";
};

/** A1 admin/HSE (BE yang menjaga guard); default basis post + HIRA aktif. */
export async function fetchRiskSummary(): Promise<ApiResult<RiskSummary>> {
  return apiFetch<RiskSummary>("/hazard-assessments/risk-summary?basis=post&active=1");
}

/** SA-HSE-0016 — G1: `?scope=mine` dipaksa, BE memfilter tenant + pemilik. */
export async function listMineEntity<T = Record<string, unknown>>(
  entity: string,
  params: { limit?: number; offset?: number; q?: string } = {},
): Promise<ApiResult<EntityPage<T>>> {
  const search = new URLSearchParams({ scope: "mine" });
  if (params.limit) search.set("limit", String(params.limit));
  if (params.offset) search.set("offset", String(params.offset));
  if (params.q) search.set("q", params.q);
  return apiFetch<EntityPage<T>>(`/general/entities/${entity}?${search.toString()}`);
}

export async function generalSearch(q: string): Promise<ApiResult<SearchResponse>> {
  return apiFetch<SearchResponse>(
    `/general/search?q=${encodeURIComponent(q)}&scope=mine`,
  );
}
