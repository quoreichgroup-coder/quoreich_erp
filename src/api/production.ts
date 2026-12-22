import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { apiPost, isApiEnabled } from "@/api/client";
import { tr } from "@/i18n";

export class ProductionRequestError extends Error {
  constructor(message: string, readonly code?: string) { super(message); }
}

export function productionErrorCode(error: unknown): string | undefined {
  return error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : undefined;
}

export const productionKeys = {
  scope: (tenant: string) => ["production", tenant, isApiEnabled() ? "api" : "supabase"] as const,
};

async function request<T>(tenant: string, domain: "boms" | "structure" | "resources" | "routings" | "versions" | "forecasts" | "settings" | "orders", action: string, data: Record<string, unknown>): Promise<T> {
  const payload = { ...data, expected_tenant: tenant };
  let result: unknown;
  if (isApiEnabled()) {
    result = await apiPost<unknown>(`/api/v1/production/${domain}/${action}`, payload);
  } else {
    const fn = { boms: "production_bom", structure: "production_bom_structure", resources: "production_resources", routings: "production_routing", versions: "production_version", forecasts: "production_forecast", settings: "production_settings", orders: "production_order" }[domain];
    const response = await (supabase as SupabaseClient).rpc(fn,
      { _action: action, _data: payload }).retry(false);
    if (response.error) throw new ProductionRequestError(response.error.message, response.error.code);
    result = response.data;
  }
  if (!result || typeof result !== "object" || !("tenant_id" in result) || result.tenant_id !== tenant) {
    throw new ProductionRequestError(tr("production:tenantMismatch"), "42501");
  }
  return result as T;
}

export const productionBomRequest = <T>(tenant: string, action: string, data: Record<string, unknown> = {}) =>
  request<T>(tenant, "boms", action, data);
export const productionStructureRequest = <T>(tenant: string, action: string, data: Record<string, unknown> = {}) =>
  request<T>(tenant, "structure", action, data);
export const productionResourceRequest = <T>(tenant: string, action: string, data: Record<string, unknown> = {}) =>
  request<T>(tenant, "resources", action, data);
export const productionRoutingRequest = <T>(tenant: string, action: string, data: Record<string, unknown> = {}) =>
  request<T>(tenant, "routings", action, data);
export const productionVersionRequest = <T>(tenant: string, action: string, data: Record<string, unknown> = {}) =>
  request<T>(tenant, "versions", action, data);
export const productionForecastRequest = <T>(tenant: string, action: string, data: Record<string, unknown> = {}) =>
  request<T>(tenant, "forecasts", action, data);
export const productionSettingsRequest = <T>(tenant: string, action: string, data: Record<string, unknown> = {}) =>
  request<T>(tenant, "settings", action, data);
export const productionOrderRequest = <T>(tenant: string, action: string, data: Record<string, unknown> = {}) =>
  request<T>(tenant, "orders", action, data);
