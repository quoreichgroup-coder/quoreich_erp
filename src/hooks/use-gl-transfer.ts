import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { useMyAccess } from "@/hooks/use-my-access";
import { tr } from "@/i18n";
import { catalogError } from "@/lib/catalog-message";

export type TransferModule = "AR" | "AP" | "PURCHASING" | "INVENTORY" | "TREASURY" | "EXPENSES" | "PAYROLL" | "ASSETS" | "MAINTENANCE" | "PRODUCTION";
export interface TransferSettings {
  module_code: TransferModule;
  timing: "on_post" | "on_request";
  batch_mode: "append" | "new";
  consolidation: "none" | "account_period" | "account_period_source";
}
export interface TransferRow {
  journal_code: string; period: string; group_key: string; grouped: boolean;
  account_code: string; account_name: string; debit: number; credit: number; entry_count: number;
  cost_center: string | null; department: string | null; project: string | null;
  analytics: { axis_id: string; value_id: string; axis_label: string; value_label: string }[];
}
export interface TransferPreview {
  module_code: TransferModule; to: string; token: string; entry_count: number; rows: TransferRow[];
}
/** V494 : simulation d'une sélection ; `older` = écritures plus anciennes du même journal laissées en attente. */
export interface SelectionPreview extends Omit<TransferPreview, "module_code"> {
  modules: TransferModule[]; older: { count: number; oldest: string | null };
}
export interface TransferChoice { entries?: string[]; batches?: string[] }
export interface TransferResult { posted: number; grouped: number; consolidated_entries: number; batches: { journal: string; period: string; batch: string }[] }
export interface TransferOrigin {
  id: string; entry_number: string; piece_number: string | null; entry_date: string; description: string | null;
  source: string; status: string; reversal_entry_id: string | null;
  lines: { account_code: string; account_name: string; description: string | null; debit: number; credit: number }[];
}
const db = supabase as unknown as { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };
async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(name, args);
  if (error) throw error;
  if (data == null) throw await catalogError("gl", () => tr("gl:messages.server_unavailable"));
  return data as T;
}

export function useGlTransferOrigins(entryId: string) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["gl-transfer-origins", tenantId, isApiEnabled() ? "api" : "supabase", entryId],
    enabled: Boolean(tenantId && entryId), retry: false,
    queryFn: () => isApiEnabled() ? apiGet<TransferOrigin[]>(`/api/v1/gl/journal-entries/${encodeURIComponent(entryId)}/origins`)
      : rpc<TransferOrigin[]>("gl_transfer_origins", { _entry_id: entryId }),
  });
}

export function useGlTransferWorkflow(module: TransferModule) {
  const { data: tenantId } = useTenantId();
  const { data: access } = useMyAccess();
  const can = Boolean(tenantId && access?.permissions.includes("accounting.transfer"));
  const client = useQueryClient();
  const key = ["gl-transfer", tenantId, isApiEnabled() ? "api" : "supabase", module];
  const path = `/api/v1/gl/transfers/${module}`;
  const requireScope = async () => { if (!can) throw await catalogError("gl", () => tr("gl:messages.transfer_denied")); };
  const settings = useQuery({
    queryKey: key, enabled: can, retry: false,
    queryFn: async () => { await requireScope(); return isApiEnabled() ? apiGet<TransferSettings>(`${path}/settings`) : rpc<TransferSettings>("gl_transfer_configuration", { _module: module }); },
  });
  const save = useMutation({
    retry: false,
    mutationFn: async (values: TransferSettings) => { await requireScope(); return isApiEnabled() ? apiPut<TransferSettings>(`${path}/settings`, values) : rpc<TransferSettings>("save_gl_transfer_configuration", { _module: module, _values: values }); },
    onSuccess: (saved) => client.setQueryData(key, saved),
  });
  const simulate = useMutation({
    retry: false,
    mutationFn: async (to: string) => { await requireScope(); return isApiEnabled() ? apiGet<TransferPreview>(`${path}/preview?to=${encodeURIComponent(to)}`) : rpc<TransferPreview>("gl_transfer_snapshot", { _module: module, _to: to }); },
  });
  const transfer = useMutation({
    retry: false,
    mutationFn: async ({ to, token }: { to: string; token: string }) => { await requireScope(); return isApiEnabled() ? apiPost<TransferResult>(`${path}/post`, { to, token }) : rpc<TransferResult>("transfer_gl_snapshot", { _module: module, _to: to, _token: token }); },
    onSuccess: async () => {
      // Existing ledger consumers have different key prefixes; refresh active readers after posting.
      await client.invalidateQueries({ refetchType: "active" });
    },
  });
  return { settings, save, simulate, transfer };
}

/** Transfert d'écritures ou de lots choisis (V494) : la base contrôle le droit, chaque module et le jeton de simulation. */
export function useGlSelectionTransfer() {
  const client = useQueryClient();
  const path = "/api/v1/gl/transfers/selection";
  const simulate = useMutation({
    retry: false,
    mutationFn: ({ entries, batches }: TransferChoice) => isApiEnabled() ? apiPost<SelectionPreview>(`${path}/preview`, { entries, batches })
      : rpc<SelectionPreview>("gl_transfer_selection_snapshot", { _entries: entries ?? null, _batches: batches ?? null }),
  });
  const transfer = useMutation({
    retry: false,
    mutationFn: ({ entries, batches, token }: TransferChoice & { token: string }) => isApiEnabled() ? apiPost<TransferResult>(`${path}/post`, { entries, batches, token })
      : rpc<TransferResult>("transfer_gl_selection", { _token: token, _entries: entries ?? null, _batches: batches ?? null }),
    onSuccess: async () => { await client.invalidateQueries({ refetchType: "active" }); },
  });
  return { simulate, transfer };
}

export const TRANSFER_MODULES: TransferModule[] = ["AR", "AP", "PURCHASING", "INVENTORY", "TREASURY", "EXPENSES", "PAYROLL", "ASSETS", "MAINTENANCE", "PRODUCTION"];

/**
 * WP06 : mode de passage de chaque module, lu par la même route que le panneau (même clé de cache). Sans le droit
 * accounting.transfer, rien n'est lu : la mise en route affiche alors seulement le lien vers l'écran.
 */
export function useGlTransferOverview(enabled = true) {
  const { data: tenantId } = useTenantId();
  const { data: access } = useMyAccess();
  const can = Boolean(enabled && tenantId && access?.permissions.includes("accounting.transfer"));
  // Une seule requête (pas useQueries : il alourdirait le paquet TanStack du premier écran). Chaque module est lu à
  // part ; un module inactif refuse la lecture (require_gl_transfer_access) : il est nommé dans « unread ».
  const overview = useQuery({
    queryKey: ["gl-transfer-overview", tenantId, isApiEnabled() ? "api" : "supabase"],
    enabled: can, retry: false,
    queryFn: async () => {
      const results = await Promise.allSettled(TRANSFER_MODULES.map((module) => isApiEnabled()
        ? apiGet<TransferSettings>(`/api/v1/gl/transfers/${module}/settings`)
        : rpc<TransferSettings>("gl_transfer_configuration", { _module: module })));
      return {
        settings: results.flatMap((r) => (r.status === "fulfilled" && r.value ? [r.value] : [])),
        unread: TRANSFER_MODULES.filter((_, i) => results[i].status === "rejected"),
      };
    },
  });
  return { can, isPending: can && overview.isPending, settings: overview.data?.settings ?? [], unread: overview.data?.unread ?? [] };
}
