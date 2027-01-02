import { useTranslation } from "react-i18next";
import { useEffect } from "react";
import { tr } from "@/i18n";
import { Label } from "@/components/ui/label";
import { useTreasuryAccountChoices } from "@/hooks/use-treasury-accounts";
import { accountsForMethod, defaultAccountFor, KIND_LABEL, kindForMethod } from "@/lib/treasury-accounts";

/*
 * Compte de trésorerie d'un règlement (V70) : les comptes actifs du type du mode de paiement, le
 * compte par défaut présélectionné. Sans compte de ce type, rien à choisir : la base passe l'écriture
 * sur le rôle du paramétrage comptable (Banque, Caisse ou Monnaie électronique).
 */
export function TreasuryAccountSelect({ id, method, value, onChange }: { id: string; method: string; value: string; onChange: (v: string) => void }) {
  useTranslation("treasury", { useSuspense: false });
  const { data: accounts = [], isPending } = useTreasuryAccountChoices();
  const list = accountsForMethod(accounts, method);
  const fallback = defaultAccountFor(accounts, method);
  // Changement de mode : le compte par défaut du nouveau type.
  useEffect(() => {
    // Tant que les comptes ne sont pas lus, un compte déjà choisi (ligne de relevé) est gardé.
    if (!isPending && !list.some((a) => a.id === value)) onChange(fallback);
  }, [method, fallback, isPending]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="space-y-1.5">
      <Label className="text-xs" htmlFor={id}>{tr("treasury:common.treasury_account")}</Label>
      {list.length === 0 ? (
        <p id={id} className="h-8 flex items-center text-[11px] text-muted-foreground">{tr("treasury:common.no_account", { kind: KIND_LABEL[kindForMethod(method)] })}</p>
      ) : (
        <select id={id} className="w-full h-8 px-2 rounded-md border border-input bg-background text-xs" value={value} onChange={(e) => onChange(e.target.value)}>
          {list.map((a) => <option key={a.id} value={a.id}>{a.name}{a.is_default ? ` ${tr("treasury:common.default_suffix")}` : ""}</option>)}
        </select>
      )}
    </div>
  );
}
