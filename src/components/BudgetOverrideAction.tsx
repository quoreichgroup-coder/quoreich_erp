import { tr } from "@/i18n";
import { appPrompt } from "@/lib/app-dialogs";
import { Button } from "@/components/ui/button";
import { useMyAccess } from "@/hooks/use-my-access";
import { useBudgetControlSettings, useBudgetOverrideDocument, type BudgetOverrideDocType } from "@/hooks/use-budget-control";
import { budgetCanBlock, isMissingBudget } from "@/lib/budget-warning";

type OverridableDocument = { id: string; budget_warning?: string | null; budget_override_reason?: string | null };

/**
 * Dérogation budgétaire d'une facture fournisseur ou d'une note de frais (V476) : rappel du dépassement signalé
 * par la base et, tant que la pièce est modifiable (brouillon ou rejetée), bouton « Autoriser le dépassement »
 * pour le titulaire du droit budget.override — motif obligatoire, même appel que pour une commande.
 * Textes dans « common » : le composant vit dans les écrans d'autres modules que le Budget.
 */
export function BudgetOverrideAction({ docType, doc, editable }: { docType: BudgetOverrideDocType; doc: OverridableDocument; editable: boolean }) {
  const { data: access } = useMyAccess();
  const allowed = editable && !doc.budget_override_reason && (access?.permissions ?? []).includes("budget.override");
  return (
    <>
      {doc.budget_warning && (
        <span className="text-[10px] text-warning" data-testid="budget-warning" title={doc.budget_warning}>
          {doc.budget_override_reason ? tr("common:budget_override.warning_authorized") : tr(isMissingBudget(doc.budget_warning) ? "common:budget_override.missing" : "common:budget_override.warning")}
        </span>)}
      {allowed && <OverrideButton docType={docType} id={doc.id} />}
    </>
  );
}

/** À part : les paramètres du budget ne sont lus que pour qui peut accorder la dérogation. */
function OverrideButton({ docType, id }: { docType: BudgetOverrideDocType; id: string }) {
  const { data: settings } = useBudgetControlSettings();
  const override = useBudgetOverrideDocument();
  if (!budgetCanBlock(settings)) return null;
  return (
    <Button size="sm" variant="outline" className="h-7 text-[11px]" data-testid="budget-override" disabled={override.isPending}
      onClick={async () => {
        const reason = await appPrompt(tr("common:budget_override.prompt"));
        if (reason && reason.trim()) override.mutate({ docType, id, reason: reason.trim() });
      }}>{tr("common:budget_override.action")}</Button>
  );
}
