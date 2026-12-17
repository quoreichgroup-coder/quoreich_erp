import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useHrPayrollComponentHistory } from "@/hooks/use-hr-data";
import { useTenantProfiles } from "@/hooks/use-rbac-data";
import { describeComponentChanges } from "@/lib/payroll-component-history";

import { tr } from "@/i18n";
import { formatDateTime } from "@/lib/locale-format";
/** V179 : qui a changé quoi sur une rubrique, et quand (valeur avant / après, champ par champ). */
export function PayrollComponentHistoryDialog({ component, onClose }: { component: { id: string; code: string; label: string } | null; onClose: () => void }) {
  const history = useHrPayrollComponentHistory(component?.id ?? null);
  const profiles = useTenantProfiles();
  const who = (id: string | null) => id === null ? tr("hr:payroll_component_history_dialog.reprise_de_l_existant")
    : profiles.data?.find((p) => p.id === id)?.full_name || tr("hr:payroll_component_history_dialog.utilisateur_de_la_societe");
  return <Dialog open={!!component} onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent className="max-w-3xl max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{tr("hr:payroll_component_history_dialog.historique_de_la_rubrique")}{" "}{component?.code}</DialogTitle>
        <DialogDescription>{component?.label}{" "}{tr("hr:payroll_component_history_dialog.chaque_creation_et_modification_la_plus")}</DialogDescription>
      </DialogHeader>
      {history.isLoading && <p className="text-sm text-muted-foreground">{tr("hr:payroll_component_history_dialog.chargement")}</p>}
      {history.isError && <p role="alert" className="text-sm text-destructive">{tr("hr:payroll_component_history_dialog.historique_illisible")}{" "}{(history.error as Error).message}</p>}
      {history.isSuccess && history.data.length === 0 && <p className="text-sm text-muted-foreground">{tr("hr:payroll_component_history_dialog.aucune_modification_enregistree")}</p>}
      <ol className="space-y-3" aria-label={tr("hr:payroll_component_history_dialog.modifications_de_la_rubrique")}>
        {(history.data ?? []).map((row) => {
          const changes = describeComponentChanges(row);
          return <li key={row.seq} className="rounded border border-border p-3 text-sm">
            <p className="font-medium">{row.action === "created" ? tr("hr:payroll_component_history_dialog.creation") : tr("hr:payroll_component_history_dialog.modification")} · {formatDateTime(row.changed_at)} · {who(row.changed_by)}</p>
            <div className="mt-2 overflow-x-auto"><table className="w-full text-xs">
              <thead><tr className="text-left text-muted-foreground"><th className="p-1 font-medium">{tr("hr:payroll_component_history_dialog.champ")}</th>{row.action === "updated" && <th className="p-1 font-medium">{tr("hr:payroll_component_history_dialog.avant")}</th>}<th className="p-1 font-medium">{row.action === "updated" ? tr("hr:payroll_component_history_dialog.apres") : tr("hr:payroll_component_history_dialog.valeur")}</th></tr></thead>
              <tbody>{changes.map((c) => <tr key={c.field} className="border-t border-border/60">
                <td className="p-1">{c.label}</td>{row.action === "updated" && <td className="p-1 break-all">{c.before}</td>}<td className="p-1 break-all">{c.after}</td>
              </tr>)}</tbody>
            </table></div>
          </li>;
        })}
      </ol>
    </DialogContent>
  </Dialog>;
}
