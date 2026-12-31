import { useTranslation } from "react-i18next";
import { Table } from "@/components/ui/table";
import { useState } from "react";
import { useGLAccounts } from "@/hooks/use-gl-data";
import { useTaxCodes } from "@/hooks/use-tax-codes";
import { lineAccountChoices } from "@/lib/ap-invoice-defaults";

/*
 * Compte d'imputation par ligne de facture fournisseur (V72 `ap_invoice_lines.expense_account_id`).
 * Vide = compte d'achat par défaut (rôle PURCHASES du jeu de comptes du fournisseur). Choisir un compte
 * d'immobilisation (classes 20 à 27) est ce qui permet ensuite de créer la fiche depuis la facture
 * (Immobilisations → « Créer depuis une facture fournisseur ») sans ressaisie.
 */
type WithAccount = { description: string; accountId?: string | null; taxCodeId?: string };

export function LineAccountEditor<L extends WithAccount>({ lines, onChange, idPrefix, disabled = false }: {
  lines: L[]; onChange: (lines: L[]) => void; idPrefix: string; disabled?: boolean;
}) {
  const { t } = useTranslation("procurement");
  const { data: accounts = [] } = useGLAccounts();
  const { data: taxCodes = [] } = useTaxCodes();
  const choices = lineAccountChoices(accounts);
  const used = lines.some((l) => !!l.accountId);
  const [open, setOpen] = useState(used);
  // Le code TVA habituel du compte est proposé sur une ligne qui n'en a pas : un code déjà choisi ne change jamais.
  // Un code désactivé n'est pas proposé : la liste ne le montre pas et la base refuserait la ligne.
  const set = (i: number, value: string) => {
    const habit = (accounts as { id: string; default_tax_code_id?: string | null }[]).find((a) => a.id === value)?.default_tax_code_id;
    const usual = taxCodes.find((c) => c.id === habit && c.active)?.id;
    onChange(lines.map((l, j) => (j === i ? { ...l, accountId: value || null, ...(usual && !l.taxCodeId && "taxCodeId" in l ? { taxCodeId: usual } : {}) } : l)));
  };
  return (
    <div className="space-y-2 text-xs" data-testid={`${idPrefix}-line-accounts`}>
      <label className="inline-flex flex-wrap items-center gap-2 cursor-pointer">
        <input type="checkbox" checked={open || used} disabled={disabled || used} onChange={(e) => setOpen(e.target.checked)} />
        <span className="font-medium text-foreground">{t("line_accounts.post_some_lines_another_account")}</span>
        <span className="text-muted-foreground">{t("line_accounts.otherwise_default_purchase_account_fixed")}</span>
      </label>
      {(open || used) && (
        <div className="overflow-x-auto border border-border rounded">
          <Table aria-label={t("line_accounts.posting_accounts_by_line")} className="w-full">
            <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-1.5">{t("shared.line")}</th><th className="text-left p-1.5">{t("line_accounts.account")}</th></tr></thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i} className="border-t border-border/50">
                  <td className="p-1.5 max-w-[12rem] truncate">{i + 1}. {l.description || "—"}</td>
                  <td className="p-1 min-w-[12rem]">
                    <select aria-label={t("line_accounts.posting_account_line", { line: i + 1 })} value={l.accountId ?? ""} disabled={disabled}
                      className="w-full h-9 sm:h-7 px-1.5 rounded-md border border-input bg-background text-xs"
                      onChange={(e) => set(i, e.target.value)}>
                      <option value="">{t("line_accounts.default_purchase_account")}</option>
                      {choices.map((g) => (
                        <optgroup key={g.label} label={g.label}>
                          {g.accounts.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
                        </optgroup>))}
                      {l.accountId && !choices.some((g) => g.accounts.some((a) => a.id === l.accountId)) &&
                        <option value={l.accountId}>{t("line_accounts.current_account_inactive_not_offered")}</option>}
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
