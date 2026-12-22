import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FieldSelect } from "@/components/maintenance/MaintenanceCommon";
import { maintenanceErrorMessage, useMaintenanceMutation, type MaintenanceListFilter } from "@/hooks/use-maintenance";
import { PRIORITY_LABEL, type MaintenanceWriteAction } from "@/lib/maintenance";
import { clearDialogError, notifyDone, notifyRefused } from "@/lib/maintenance-feedback";
import { tr } from "@/i18n";

export type Run = (action: MaintenanceWriteAction, data: Record<string, unknown>, done?: string) => Promise<boolean>;

export function useRun(tenantId: string): { run: Run; busy: boolean } {
  const mutation = useMaintenanceMutation(tenantId);
  const run: Run = async (action, data, done) => {
    clearDialogError();
    try {
      notifyDone(done, await mutation.mutateAsync({ action, data }));
      return true;
    } catch (error) {
      notifyRefused(maintenanceErrorMessage(error));
      return false;
    }
  };
  return { run, busy: mutation.isPending };
}


export const PRIORITIES = Object.entries(PRIORITY_LABEL).map(([value, label]) => ({ value, label }));

// ─── Listes bornées (audit M-12) : recherche et statut côté base, 15 lignes par page à l'écran ───

export const PAGE_SIZE = 15;

function useDebounced(value: string, ms = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => { const t = setTimeout(() => setDebounced(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return debounced;
}

export function useListFilter(): [MaintenanceListFilter, { search: string; status: string; setSearch: (v: string) => void; setStatus: (v: string) => void }] {
  // Un lien du tableau de bord ou du contrôle ouvre la liste déjà filtrée (?status=…&search=…).
  const [params] = useSearchParams();
  const [search, setSearch] = useState(() => params.get("search") ?? "");
  const [status, setStatus] = useState(() => params.get("status") ?? "");
  const applied = useDebounced(search);
  return [{ search: applied, status }, { search, status, setSearch, setStatus }];
}

export function ListToolbar({ prefix, state, statuses, shown, total }: {
  prefix: string; state: ReturnType<typeof useListFilter>[1]; statuses: { value: string; label: string }[];
  shown: number; total: number;
}) {
  return <div className="mb-3 space-y-1">
    <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="space-y-1"><Label htmlFor={`${prefix}-search`}>{tr("maintenance:audit.search")}</Label>
        <Input id={`${prefix}-search`} value={state.search} maxLength={100} onChange={(e) => state.setSearch(e.target.value)} /></div>
      <FieldSelect id={`${prefix}-status`} label={tr("maintenance:audit.status_filter")} value={state.status} onChange={state.setStatus}
        placeholder={tr("maintenance:audit.all_statuses")} options={statuses} />
    </div>
    {total > shown && <p className="text-xs text-muted-foreground" data-testid={`${prefix}-truncated`}>
      {tr("maintenance:tpl.list_truncated", { shown, total })}</p>}
  </div>;
}
