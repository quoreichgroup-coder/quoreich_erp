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

export type DowntimePoint = {
  point_ref: string; company_ref: string; site_ref: string; line_ref: string; label: string;
  state: "RUNNING" | "STOPPED" | "DEGRADED" | "IDLE" | "STANDBY" | "UNKNOWN";
  observed_at: string | null; observation: string | null;
};

export type DowntimeEvent = {
  id: string; event_no: string; point_ref: string;
  event_state: "STOPPED" | "DEGRADED" | "IDLE" | "STANDBY" | "UNKNOWN";
  started_at: string; ended_at: string | null; planned: boolean;
  reason_code: string | null; observation: string | null; evidence_ref: string | null;
  status: "OPEN" | "CLOSED"; version: number; source_system: "MANUAL_SYNTHETIC";
};

export type DowntimePilotSnapshot = {
  tenant_id: string; points: DowntimePoint[]; events: DowntimeEvent[];
  summary: { total_events: number; open_events: number; closed_stop_seconds: number;
    planned_events: number; unplanned_events: number; unknown_points: number };
  /** Événements de la fenêtre demandée (from / to), toutes pages confondues. */
  matching_events: number; limit: number; offset: number; provisional: true;
};

export const downtimePilotRequest = <T>(tenant: string, action: string, data: Record<string, unknown> = {}) =>
  downtimeRequest<T>("pilot", tenant, action, data);

/** Lignes, points d'arrêt, motifs, quarts et règles (V432). */
export const downtimeMasterRequest = <T>(tenant: string, action: string, data: Record<string, unknown> = {}) =>
  downtimeRequest<T>("master", tenant, action, data);

/** Arrêts réels (V433). */
export const downtimeStopRequest = <T>(tenant: string, action: string, data: Record<string, unknown> = {}) =>
  downtimeRequest<T>("stop", tenant, action, data);

/** Indicateurs provisoires (V434). */
export const downtimeReportRequest = <T>(tenant: string, action: string, data: Record<string, unknown> = {}) =>
  downtimeRequest<T>("report", tenant, action, data);

async function downtimeRequest<T>(area: "pilot" | "master" | "stop" | "report", tenant: string, action: string, data: Record<string, unknown>): Promise<T> {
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

/** Tous les événements qui chevauchent une période : une relève ne doit jamais totaliser la seule première page. */
export async function downtimeEventsBetween(tenant: string, from: Date, to: Date): Promise<DowntimeEvent[]> {
  const events = new Map<string, DowntimeEvent>();
  for (let offset = 0; ; offset += 100) {
    const page = await downtimePilotRequest<DowntimePilotSnapshot>(tenant, "snapshot", { from: from.toISOString(), to: to.toISOString(), limit: 100, offset });
    page.events.forEach((event) => events.set(event.id, event));
    if (page.events.length < 100 || offset + 100 >= page.matching_events) return [...events.values()];
  }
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
