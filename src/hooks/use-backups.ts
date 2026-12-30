import { tr } from "@/i18n";
import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { activeRequest, type BackupOverview } from "@/lib/backups";

const BASE = "/api/v1/admin/backups";

async function call(path: string, body: Record<string, unknown>, fn: string, args: Record<string, unknown>) {
  if (isApiEnabled()) return apiPost<unknown>(`${BASE}${path}`, body);
  const { data, error } = await (supabase as any).rpc(fn, args);
  if (error) throw error;
  return data;
}

export function useBackups() {
  const qc = useQueryClient();
  const { data: tenantId } = useTenantId();
  const query = useQuery({
    queryKey: ["backups", tenantId],
    enabled: Boolean(tenantId),
    retry: false,
    // Le service travaille hors de l'application : on relit tant qu'une demande est en cours.
    refetchInterval: (q) => (activeRequest(q.state.data) ? 4_000 : 60_000),
    queryFn: async (): Promise<BackupOverview> => {
      if (isApiEnabled()) return apiGet<BackupOverview>(BASE);
      const { data, error } = await (supabase as any).rpc("backup_overview");
      if (error) throw error;
      return data as BackupOverview;
    },
  });
  // Un rechargement remplace toutes les données de la société : rien de ce qui est en mémoire n'est encore vrai.
  const loading = useRef<string | null>(null);
  useEffect(() => {
    const current = activeRequest(query.data);
    if (current?.kind === "load") loading.current = current.id;
    else if (loading.current) {
      const ended = query.data?.requests.find((r) => r.id === loading.current);
      loading.current = null;
      if (ended?.status === "done") void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "backups" });
    }
  }, [query.data, qc]);
  return query;
}

function useBackupMutation<T>(run: (v: T) => Promise<unknown>, message: (v: T) => string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (_, v) => { toast.success(message(v)); },
    onError: (e: Error) => { toast.error(e.message); },
    onSettled: () => qc.invalidateQueries({ queryKey: ["backups"] }),
  });
}

export const useRequestDump = () => useBackupMutation(
  (v: { reason: string }) => call("/dumps", v, "request_company_dump", { _reason: v.reason }),
  () => tr("platform:backups.toast.dump_requested"));

export const useRequestLoad = () => useBackupMutation(
  (v: { archiveId: string; companyName: string; reason: string }) => call("/loads", v, "request_company_load",
    { _archive_id: v.archiveId, _company_name: v.companyName, _reason: v.reason }),
  () => tr("platform:backups.toast.load_requested"));

export const useDecideLoad = () => useBackupMutation(
  (v: { id: string; approve: boolean; comment: string }) => call(`/requests/${v.id}/decision`, { approve: v.approve, comment: v.comment },
    "decide_company_load", { _request_id: v.id, _approve: v.approve, _comment: v.comment }),
  (v) => (v.approve ? tr("platform:backups.toast.load_approved") : tr("platform:backups.toast.load_rejected")));

export const useCancelBackup = () => useBackupMutation(
  (v: { id: string }) => call(`/requests/${v.id}/cancel`, {}, "cancel_backup_request", { _request_id: v.id }),
  () => tr("platform:backups.toast.request_cancelled"));
