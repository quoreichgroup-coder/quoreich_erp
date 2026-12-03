import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useHrPayrollComponentHistory } from "@/hooks/use-hr-data";
import { useTenantProfiles } from "@/hooks/use-rbac-data";
import { describeComponentChanges } from "@/lib/payroll-component-history";

/** V179 : qui a changé quoi sur une rubrique, et quand (valeur avant / après, champ par champ). */
export function PayrollComponentHistoryDialog({ component, onClose }: { component: { id: string; code: string; label: string } | null; onClose: () => void }) {
  const history = useHrPayrollComponentHistory(component?.id ?? null);
  const profiles = useTenantProfiles();
  const who = (id: string | null) => id === null ? "Reprise de l'existant"
    : profiles.data?.find((p) => p.id === id)?.full_name || "Utilisateur de la société";
  return <Dialog open={!!component} onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent className="max-w-3xl max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Historique de la rubrique {component?.code}</DialogTitle>
        <DialogDescription>{component?.label} · chaque création et modification, la plus récente d'abord.</DialogDescription>
      </DialogHeader>
      {history.isLoading && <p className="text-sm text-muted-foreground">Chargement…</p>}
      {history.isError && <p role="alert" className="text-sm text-destructive">Historique illisible : {(history.error as Error).message}</p>}
      {history.isSuccess && history.data.length === 0 && <p className="text-sm text-muted-foreground">Aucune modification enregistrée.</p>}
      <ol className="space-y-3" aria-label="Modifications de la rubrique">
        {(history.data ?? []).map((row) => {
          const changes = describeComponentChanges(row);
          return <li key={row.seq} className="rounded border border-border p-3 text-sm">
            <p className="font-medium">{row.action === "created" ? "Création" : "Modification"} · {new Date(row.changed_at).toLocaleString("fr-FR")} · {who(row.changed_by)}</p>
            <div className="mt-2 overflow-x-auto"><table className="w-full text-xs">
              <thead><tr className="text-left text-muted-foreground"><th className="p-1 font-medium">Champ</th>{row.action === "updated" && <th className="p-1 font-medium">Avant</th>}<th className="p-1 font-medium">{row.action === "updated" ? "Après" : "Valeur"}</th></tr></thead>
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
