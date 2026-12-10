import { Table } from "@/components/ui/table";
import { useState } from "react";
import { useGLAccounts } from "@/hooks/use-gl-data";
import { lineAccountChoices } from "@/lib/ap-invoice-defaults";

/*
 * Compte d'imputation par ligne de facture fournisseur (V72 `ap_invoice_lines.expense_account_id`).
 * Vide = compte d'achat par défaut (rôle PURCHASES du jeu de comptes du fournisseur). Choisir un compte
 * d'immobilisation (classes 20 à 27) est ce qui permet ensuite de créer la fiche depuis la facture
 * (Immobilisations → « Créer depuis une facture fournisseur ») sans ressaisie.
 */
type WithAccount = { description: string; accountId?: string | null };

export function LineAccountEditor<L extends WithAccount>({ lines, onChange, idPrefix, disabled = false }: {
  lines: L[]; onChange: (lines: L[]) => void; idPrefix: string; disabled?: boolean;
}) {
  const { data: accounts = [] } = useGLAccounts();
  const choices = lineAccountChoices(accounts);
  const used = lines.some((l) => !!l.accountId);
  const [open, setOpen] = useState(used);
  const set = (i: number, value: string) => onChange(lines.map((l, j) => (j === i ? { ...l, accountId: value || null } : l)));
  return (
    <div className="space-y-2 text-xs" data-testid={`${idPrefix}-line-accounts`}>
      <label className="inline-flex flex-wrap items-center gap-2 cursor-pointer">
        <input type="checkbox" checked={open || used} disabled={disabled || used} onChange={(e) => setOpen(e.target.checked)} />
        <span className="font-medium text-foreground">Imputer certaines lignes sur un autre compte</span>
        <span className="text-muted-foreground">(sinon le compte d'achat par défaut ; une immobilisation va en classe 2)</span>
      </label>
      {(open || used) && (
        <div className="overflow-x-auto border border-border rounded">
          <Table aria-label="Comptes d'imputation par ligne" className="w-full">
            <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-1.5">Ligne</th><th className="text-left p-1.5">Compte</th></tr></thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i} className="border-t border-border/50">
                  <td className="p-1.5 max-w-[12rem] truncate">{i + 1}. {l.description || "—"}</td>
                  <td className="p-1 min-w-[12rem]">
                    <select aria-label={`Compte d'imputation ligne ${i + 1}`} value={l.accountId ?? ""} disabled={disabled}
                      className="w-full h-9 sm:h-7 px-1.5 rounded-md border border-input bg-background text-xs"
                      onChange={(e) => set(i, e.target.value)}>
                      <option value="">Compte d'achat par défaut</option>
                      {choices.map((g) => (
                        <optgroup key={g.label} label={g.label}>
                          {g.accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                        </optgroup>))}
                      {l.accountId && !choices.some((g) => g.accounts.some((a) => a.id === l.accountId)) &&
                        <option value={l.accountId}>Compte actuel (inactif ou non proposé)</option>}
                    </select>
                  </td>
                </tr>))}
            </tbody>
          </Table>
        </div>
      )}
    </div>
  );
}
