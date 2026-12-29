import type { SupabaseClient } from "@supabase/supabase-js";
import { apiPost, isApiEnabled } from "@/api/client";
import { supabase } from "@/integrations/supabase/client";
import { tr } from "@/i18n";
import type { DowntimePreview } from "@/lib/downtime-preview";

/** supabase-js rend un objet simple : sans cette classe, l'écran perd le motif du refus. */
export class DowntimeRequestError extends Error {
  constructor(message: string, readonly code?: string) { super(message); }
}

export type DowntimeStagedBatch = {
  tenant_id: string;
  batch_id: string;
  received_count: number;
  status: "PENDING_REVIEW";
};

/** Lignes, points d'arrêt, motifs, quarts et règles (V432). */
export const downtimeMasterRequest = <T>(tenant: string, action: string, data: Record<string, unknown> = {}) =>
  downtimeRequest<T>("master", tenant, action, data);

/** Arrêts réels (V433). */
export const downtimeStopRequest = <T>(tenant: string, action: string, data: Record<string, unknown> = {}) =>
  downtimeRequest<T>("stop", tenant, action, data);

/** Indicateurs provisoires (V434). */
export const downtimeReportRequest = <T>(tenant: string, action: string, data: Record<string, unknown> = {}) =>
  downtimeRequest<T>("report", tenant, action, data);

/** Relevés de quart (V563). */
export const downtimeShiftRequest = <T>(tenant: string, action: string, data: Record<string, unknown> = {}) =>
  downtimeRequest<T>("shift", tenant, action, data);

/** Rapports officiels (V566). */
export const downtimeOfficialRequest = <T>(tenant: string, action: string, data: Record<string, unknown> = {}) =>
  downtimeRequest<T>("official", tenant, action, data);

async function downtimeRequest<T>(area: "master" | "stop" | "report" | "shift" | "official", tenant: string, action: string, data: Record<string, unknown>): Promise<T> {
  const payload = { ...data, expected_tenant: tenant };
  let result: T;
  if (isApiEnabled()) {
    result = await apiPost<T>(`/api/v1/downtime/${area}/${action}`, payload);
  } else {
    const response = await (supabase as SupabaseClient).rpc(`downtime_${area}`, { _action: action, _data: payload }).retry(false);
    if (response.error) throw new DowntimeRequestError(response.error.message, response.error.code);
    result = response.data as T;
  }
  if (!result || typeof result !== "object" || !("tenant_id" in result) || result.tenant_id !== tenant) {
    throw new DowntimeRequestError(tr("downtime:tenantMismatch"), "42501");
  }
  return result;
}

export function syntheticStageRows(preview: DowntimePreview): Record<string, string>[] {
  return preview.rows.map(row => ({ ...row.values, source_line: String(row.line) }));
}

export async function stageSyntheticDowntimeBatch(tenant: string, fileSha256: string, preview: DowntimePreview): Promise<DowntimeStagedBatch> {
  const data = { expected_tenant: tenant, file_sha256: fileSha256, rows: syntheticStageRows(preview) };
  let result: DowntimeStagedBatch;
  if (isApiEnabled()) {
    result = await apiPost<DowntimeStagedBatch>("/api/v1/downtime/imports/stage_synthetic_batch", data);
  } else {
    const response = await (supabase as SupabaseClient).rpc("downtime_import", { _action: "stage_synthetic_batch", _data: data }).retry(false);
    if (response.error) throw new DowntimeRequestError(response.error.message, response.error.code);
    result = response.data as DowntimeStagedBatch;
  }
  if (result?.tenant_id !== tenant || result.status !== "PENDING_REVIEW" || result.received_count !== preview.rows.length) {
    throw new DowntimeRequestError(tr("downtime:tenantMismatch"), "42501");
  }
  return result;
}
