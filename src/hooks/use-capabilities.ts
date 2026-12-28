import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { tr } from "@/i18n";
import { errorText } from "@/i18n/errors";

export interface CapabilityState { capability: string; label: string; module: string; module_active: boolean; enabled: boolean; version: number; changed_at: string | null }
export interface CapabilityRequest {
  id: string; capability: string; module: string; status: "pending" | "approved" | "rejected" | "withdrawn" | "applied" | "expired"; reason: string; mine: boolean;
  requested_by_name: string | null; requested_at: string; decided_by_name: string | null; decided_at: string | null; decision_comment: string | null;
}
export interface CapabilityEvent { seq: number; capability: string; module: string; action: string; actor_name: string | null; reason: string | null; created_at: string }
export interface CapabilityOverview {
  can: { request: boolean; decide: boolean; configure: boolean; audit: boolean };
  states: CapabilityState[]; requests: CapabilityRequest[]; events: CapabilityEvent[];
}
export type CapabilityAction =
  | { type: "request"; state: CapabilityState }
  | { type: "decide"; state: CapabilityState; requestId: string; approve: boolean }
  | { type: "withdraw"; state: CapabilityState; requestId: string }
  | { type: "enable" | "disable"; state: CapabilityState };

const BASE = "/api/v1/admin/capabilities";

export function useCapabilities() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["capabilities", tenantId],
    enabled: Boolean(tenantId),
    retry: false,
    queryFn: async (): Promise<CapabilityOverview> => {
      if (isApiEnabled()) return apiGet<CapabilityOverview>(BASE);
      const { data, error } = await (supabase as any).rpc("capability_overview");
      if (error) throw error;
      return data as CapabilityOverview;
    },
  });
}

async function send(action: CapabilityAction, reason: string): Promise<unknown> {
  const { capability, module, version } = action.state;
  const call = async (path: string, body: Record<string, unknown>, fn: string, args: Record<string, unknown>) => {
    if (isApiEnabled()) return apiPost<unknown>(`${BASE}${path}`, body);
    const { data, error } = await (supabase as any).rpc(fn, args);
    if (error) throw error;
    return data;
  };
  switch (action.type) {
    case "request": return call("/requests", { capability, module, reason }, "request_capability_activation", { _capability: capability, _module: module, _reason: reason });
    case "decide": return call(`/requests/${action.requestId}/decision`, { approve: action.approve, comment: reason },
      "decide_capability_request", { _request_id: action.requestId, _approve: action.approve, _comment: reason });
    case "withdraw": return call(`/requests/${action.requestId}/withdraw`, {}, "withdraw_capability_request", { _request_id: action.requestId });
    default: {
      const enabled = action.type === "enable";
      return call("/state", { capability, module, enabled, expectedVersion: version, reason },
        "set_capability_state", { _capability: capability, _module: module, _enabled: enabled, _expected_version: version, _reason: reason });
    }
  }
}

export function useCapabilityAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ action, reason }: { action: CapabilityAction; reason: string }) => send(action, reason),
    onSuccess: (_, { action }) => {
      toast.success(tr(`settings:capabilities.done.${action.type === "decide" ? (action.approve ? "approve" : "reject") : action.type}`));
    },
    onError: (error) => { toast.error(errorText(error)); },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["capabilities"] });
      void qc.invalidateQueries({ queryKey: ["my-capabilities"] });
    },
  });
}
