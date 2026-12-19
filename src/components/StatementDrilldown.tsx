import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table } from "@/components/ui/table";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable } from "@/lib/table-export";
import { dateFr } from "@/lib/document-pdf";
import { sourceLabel } from "@/lib/gl-labels";
import { useStatementAccounts, type StatementAccount } from "@/hooks/use-statement-drilldown";
import { useGlLedger } from "@/hooks/use-gl-books";
import { useGLAccounts } from "@/hooks/use-gl-data";
import { cn } from "@/lib/utils";

const fmt = (n: number) => Number(n || 0).toLocaleString("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

export interface DrillLine { line_code: string; label: string; amount: number }

/**
 * Forage d'une rubrique (G-12) : rubrique → comptes (somme = montant affiché) → écritures du compte sur la période →
 * pièce, ouverte dans Grand livre → Transactions. Chaque niveau s'exporte en CSV, Excel ou PDF.
 * `ledgerFrom` est le début de la période du grand livre : pour le bilan, le report à nouveau du compte y est repris.
 */
export function StatementDrilldown({ layout, layoutName, line, from, ledgerFrom, to, currency, onClose }: {
  layout: string; layoutName: string; line: DrillLine; from: string | null; ledgerFrom: string; to: string; currency: string; onClose: () => void;
}) {
  const accounts = useStatementAccounts(layout, from, to, line.line_code);
  const { data: chart = [] } = useGLAccounts();
  const [account, setAccount] = useState<StatementAccount | null>(null);
  // Le tableau des flux rend des codes : l'identifiant du compte se retrouve dans le plan de la société.
  const accountId = account ? account.account_id ?? (chart as { id: string; code: string }[]).find((a) => a.code === account.account_code)?.id ?? null : null;
  const total = (accounts.data ?? []).reduce((s, a) => s + a.amount, 0);
  const period = from ? `du ${dateFr(from)} au ${dateFr(to)}` : `au ${dateFr(to)}`;
  const base = `${layout.toLowerCase()}-${line.line_code.toLowerCase()}-${to}`;

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-4xl max-h-[85vh] overflow-y-auto" data-testid="statement-drilldown">
        <DialogHeader>
          <DialogTitle>{account ? `${account.account_code} — ${account.account_name}` : `${line.line_code} — ${line.label}`}</DialogTitle>
          <p className="text-xs text-muted-foreground">{layoutName}, {period}. Montant de la rubrique : <span className="font-semibold tabular-nums">{fmt(line.amount)} {currency}</span></p>
        </DialogHeader>
        {account
          ? <AccountLedger account={account} accountId={accountId} from={ledgerFrom} to={to} currency={currency} base={base} onBack={() => setAccount(null)} />
          : (
            <section aria-label="Comptes de la rubrique" className="space-y-2">
              <div className="flex justify-end">
                <ExportMenu size="sm" variant="outline" className="h-8 text-xs" data-testid="btn-export-drill-accounts" disabled={!accounts.data?.length}
                  onPick={(f) => exportTable(f, (accounts.data ?? []).map((a) => ({ compte: a.account_code, intitule: a.account_name,
                    sens: a.side === "debit" ? "Débit" : a.side === "credit" ? "Crédit" : "", montant: a.amount })),
                  [{ key: "compte", header: "Compte" }, { key: "intitule", header: "Intitulé" }, { key: "sens", header: "Sens" },
                    { key: "montant", header: `Montant (${currency})` }], `${base}-comptes`, `${line.line_code} ${line.label} — ${period}`)}>Exporter</ExportMenu>
              </div>
              {accounts.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
              {accounts.isError && <p className="text-xs text-destructive" role="alert">{(accounts.error as Error).message}</p>}
              {accounts.data && (
                <Table aria-label="Comptes de la rubrique" className="w-full text-xs">
                  <thead><tr className="bg-muted/30 text-muted-foreground">
                    <th className="px-3 py-2 text-left">Compte</th><th className="text-left">Intitulé</th><th className="text-left">Sens</th><th className="text-right pr-3">Montant ({currency})</th>
                  </tr></thead>
                  <tbody>
                    {accounts.data.length === 0 && <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">Aucun compte mouvementé dans cette rubrique.</td></tr>}
                    {accounts.data.map((a) => (
                      <tr key={`${a.account_code}-${a.side ?? ""}`} className="border-t border-border/50" data-testid="drill-account">
                        <td className="px-3 py-1"><Button variant="link" className="h-auto p-0 font-mono text-xs" onClick={() => setAccount(a)}>{a.account_code}</Button></td>
                        <td>{a.account_name}</td><td>{a.side === "debit" ? "Débit" : a.side === "credit" ? "Crédit" : ""}</td>
                        <td className={cn("text-right pr-3 tabular-nums", a.amount < 0 && "text-destructive")}>{fmt(a.amount)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr className="font-semibold border-t border-border"><td className="px-3 py-2" colSpan={3}>Total des comptes</td>
                    <td className="text-right pr-3 tabular-nums" data-testid="drill-total">{fmt(total)}</td></tr></tfoot>
                </Table>
              )}
            </section>
          )}
      </DialogContent>
    </Dialog>
  );
}

function AccountLedger({ account, accountId, from, to, currency, base, onBack }: {
  account: StatementAccount; accountId: string | null; from: string; to: string; currency: string; base: string; onBack: () => void;
}) {
  const q = useGlLedger(from, to, accountId, false);
  const rows = useMemo(() => q.data ?? [], [q.data]);
  return (
    <section aria-label="Écritures du compte" className="space-y-2">
      <div className="flex flex-wrap justify-between gap-2">
        <Button size="sm" variant="outline" className="h-8 text-xs" onClick={onBack}><ArrowLeft className="w-3.5 h-3.5 mr-1" /> Comptes de la rubrique</Button>
        <ExportMenu size="sm" variant="outline" className="h-8 text-xs" data-testid="btn-export-drill-ledger" disabled={rows.length === 0}
          onPick={(f) => exportTable(f, rows.map((l) => ({ date: dateFr(l.entry_date), piece: l.piece_number ?? "", journal: l.journal_code ?? "",
            libelle: l.line_kind === "opening" ? "Report à nouveau" : l.label ?? sourceLabel(l.source), debit: Number(l.debit), credit: Number(l.credit), solde: Number(l.balance) })),
          [{ key: "date", header: "Date" }, { key: "piece", header: "Pièce" }, { key: "journal", header: "Journal" }, { key: "libelle", header: "Libellé" },
            { key: "debit", header: `Débit (${currency})` }, { key: "credit", header: `Crédit (${currency})` }, { key: "solde", header: `Solde (${currency})` }],
          `${base}-${account.account_code}`, `Compte ${account.account_code} ${account.account_name}`)}>Exporter</ExportMenu>
      </div>
      {!accountId && <p className="text-xs text-destructive" role="alert">Compte {account.account_code} introuvable dans le plan de la société.</p>}
      {q.isLoading && <Loader2 className="w-4 h-4 animate-spin" />}
      {q.error && <p className="text-xs text-destructive" role="alert">{(q.error as Error).message}</p>}
      {accountId && !q.isLoading && (
        <Table aria-label={`Écritures du compte ${account.account_code}`} className="w-full text-xs">
          <thead><tr className="bg-muted/30 text-muted-foreground">
            {["Date", "Pièce", "Journal", "Libellé", "Débit", "Crédit", "Solde"].map((h, i) => <th key={h} className={cn("px-3 py-2", i >= 4 ? "text-right" : "text-left")}>{h}</th>)}
          </tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={7} className="p-4 text-center text-muted-foreground">Aucun mouvement sur la période.</td></tr>}
            {rows.map((l, i) => (
              <tr key={`${l.entry_id ?? "ouverture"}-${i}`} className={cn("border-t border-border/50", l.line_kind === "opening" && "italic")} data-testid="drill-ledger-line">
                <td className="px-3 py-1 whitespace-nowrap">{dateFr(l.entry_date)}</td>
                <td className="font-mono whitespace-nowrap">{l.entry_id
                  ? <Link className="text-primary underline" to={`/journal/transactions?entry=${l.entry_id}`}>{l.piece_number ?? "Pièce"}</Link> : "—"}</td>
                <td>{l.journal_code ?? ""}</td>
                <td>{l.line_kind === "opening" ? "Report à nouveau" : l.label ?? sourceLabel(l.source)}</td>
                <td className="text-right tabular-nums">{Number(l.debit) ? fmt(l.debit) : ""}</td>
                <td className="text-right tabular-nums">{Number(l.credit) ? fmt(l.credit) : ""}</td>
                <td className="text-right pr-3 tabular-nums">{fmt(l.balance)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  );
}
