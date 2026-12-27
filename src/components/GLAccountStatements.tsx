import { useMemo, type ReactNode } from "react";
import { Download, Loader2 } from "lucide-react";
import { Table } from "@/components/ui/table";
import { ExportMenu } from "@/components/ExportMenu";
import { useGlBalance } from "@/hooks/use-gl-books";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { tr } from "@/i18n";
import {
  balanceSheet, incomeStatement, monthEnd, monthStart, periodIssue, type StatementLine, type StatementSection,
} from "@/lib/gl-statements";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { exportTable } from "@/lib/table-export";
import { cn } from "@/lib/utils";

/*
 * Compte de résultat et bilan par comptes de l'écran Rapports. Chaque état lit la balance à l'ouverture de son
 * onglet : la page n'attend plus ces soldes pour afficher les autres rapports.
 */

export interface StatementPeriod { from: string; to: string; loading: boolean }

const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });

/** Message affiché à la place de l'état : période à corriger, chargement, erreur ou aucune écriture. */
function StatementState({ period, q }: { period: StatementPeriod; q: ReturnType<typeof useGlBalance> }) {
  const issue = periodIssue(period.from, period.to);
  if (!period.loading && issue) {
    return <p role="alert" className="text-xs text-destructive">
      {issue === "missing" ? tr("gl:account_statements.period_missing") : tr("gl:account_statements.period_inverted")}</p>;
  }
  if (q.error) return <p role="alert" className="text-xs text-destructive">{tr("gl:account_statements.load_error", { message: (q.error as Error).message })}</p>;
  // isPending et non isLoading : la requête attend d'abord la société, un état vide « équilibré » s'afficherait.
  if (period.loading || q.isPending) {
    return <div role="status" className="flex items-center justify-center gap-2 py-12 text-xs text-muted-foreground">
      <Loader2 aria-hidden="true" className="w-5 h-5 animate-spin text-primary" />{tr("gl:account_statements.loading")}</div>;
  }
  return <p className="bg-card border border-border rounded-lg p-8 text-center text-xs text-muted-foreground">{tr("gl:account_statements.empty")}</p>;
}

const isReady = (period: StatementPeriod, q: ReturnType<typeof useGlBalance>) =>
  !period.loading && !periodIssue(period.from, period.to) && !q.error && !!q.data?.length;

function Kpis({ items, currency, className }: { items: { label: string; value: number; tone?: string }[]; currency: string; className: string }) {
  return (
    <div className={cn("grid gap-3", className)}>
      {items.map((k) => (
        <div key={k.label} className="bg-card border border-border rounded-lg p-3 min-w-0">
          <div className="text-[10px] text-muted-foreground uppercase tracking-wider">{k.label}</div>
          <div className={cn("text-lg font-semibold tabular-nums mt-1 break-words", k.tone ?? "text-foreground")}>{fmt(k.value)} <span className="text-xs font-normal text-muted-foreground">{currency}</span></div>
        </div>
      ))}
    </div>
  );
}

function SectionRows({ title, totalLabel, section, tone }: { title: string; totalLabel: string; section: StatementSection; tone?: string }) {
  return (
    <>
      <tr className="bg-muted/20"><th scope="rowgroup" className="px-3 py-2 text-left font-semibold" colSpan={3}>{title}</th></tr>
      {section.lines.map((l) => (
        <tr key={l.code} className="border-b border-border hover:bg-muted/10">
          <td className="px-3 py-2 pl-6 font-mono">{l.code}</td>
          <td className="px-3 py-2">{l.name}</td>
          <td className={cn("px-3 py-2 text-right font-mono whitespace-nowrap", tone)}>{fmt(l.amount)}</td>
        </tr>
      ))}
      <tr className="bg-muted/30 font-semibold"><td className="px-3 py-2" colSpan={2}>{totalLabel}</td><td className={cn("px-3 py-2 text-right font-mono whitespace-nowrap", tone)}>{fmt(section.total)}</td></tr>
    </>
  );
}

function StatementCard({ title, amountLabel, exportButton, children }: { title: string; amountLabel: string; exportButton: ReactNode; children: ReactNode }) {
  return (
    <div className="bg-card border border-border rounded-lg">
      <div className="p-3 border-b border-border flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        {exportButton}
      </div>
      <Table aria-label={title} className="w-full text-xs">
        <thead><tr className="border-b border-border bg-muted/30">
          <th className="px-3 py-2 text-left font-medium text-muted-foreground">{tr("gl:reporting.compte")}</th>
          <th className="px-3 py-2 text-left font-medium text-muted-foreground">{tr("gl:reporting.libelle")}</th>
          <th className="px-3 py-2 text-right font-medium text-muted-foreground">{amountLabel}</th>
        </tr></thead>
        <tbody>{children}</tbody>
      </Table>
    </div>
  );
}

const exportLines = (section: string, lines: StatementLine[]) => lines.map((l) => ({ section, code: l.code, name: l.name, amount: l.amount }));
const exportColumns = (amountLabel: string) => [
  { key: "section" as const, header: tr("gl:reporting.rubrique") }, { key: "code" as const, header: tr("gl:reporting.compte") },
  { key: "name" as const, header: tr("gl:reporting.libelle") }, { key: "amount" as const, header: amountLabel },
];

export function IncomeStatementPanel({ period }: { period: StatementPeriod }) {
  const currency = useTenantCurrency();
  const valid = !period.loading && !periodIssue(period.from, period.to);
  const from = valid ? monthStart(period.from) : "", to = valid ? monthEnd(period.to) : "";
  // Sans l'écriture de clôture : elle solde les comptes de gestion et viderait le compte de résultat d'un exercice clos.
  const q = useGlBalance(from, to, false);
  const s = useMemo(() => incomeStatement(q.data ?? []), [q.data]);
  if (!isReady(period, q)) return <StatementState period={period} q={q} />;

  const dates = { from: formatDate(from), to: formatDate(to) };
  const amountLabel = tr("gl:reporting.montant_currency", { currency });
  const netTone = s.net >= 0 ? "text-success" : "text-destructive";
  return (
    <div className="space-y-4" data-testid="gl-income-statement">
      <Kpis currency={currency} className="grid-cols-1 sm:grid-cols-3" items={[
        { label: tr("gl:reporting.total_produits"), value: s.revenue.total, tone: "text-success" },
        { label: tr("gl:reporting.total_charges"), value: s.expense.total },
        { label: tr("gl:reporting.resultat_net"), value: s.net, tone: netTone },
      ]} />
      <StatementCard title={tr("gl:account_statements.income_title", dates)} amountLabel={amountLabel} exportButton={
        <ExportMenu size="sm" variant="outline" className="h-11 sm:h-8 text-xs gap-1" data-testid="btn-export-gl-1" onPick={(f) => exportTable(f, [
          ...exportLines(tr("gl:reporting.produits"), s.revenue.lines), ...exportLines(tr("gl:reporting.charges"), s.expense.lines),
          { section: tr("gl:reporting.resultat_net_2"), code: "", name: "", amount: s.net },
          // Les dates sont aussi dans le nom du fichier : un CSV n'a pas de titre.
        ], exportColumns(amountLabel), `compte-de-resultat-par-comptes-${from}-${to}`, tr("gl:account_statements.income_export_title", dates))}>
          <Download aria-hidden="true" className="w-3 h-3" />{tr("gl:reporting.exporter")}</ExportMenu>}>
        <SectionRows title={tr("gl:reporting.produits")} totalLabel={tr("gl:reporting.total_produits")} section={s.revenue} tone="text-success" />
        <SectionRows title={tr("gl:reporting.charges")} totalLabel={tr("gl:reporting.total_charges")} section={s.expense} />
        <tr className="bg-primary/5 font-bold border-t-2 border-primary/20">
          <td className="px-3 py-2.5" colSpan={2}>{tr("gl:reporting.resultat_net")}</td>
          <td className={cn("px-3 py-2.5 text-right font-mono whitespace-nowrap", netTone)}>{fmt(s.net)}</td>
        </tr>
      </StatementCard>
    </div>
  );
}

export function BalanceSheetPanel({ period }: { period: StatementPeriod }) {
  const currency = useTenantCurrency();
  const valid = !period.loading && !periodIssue(period.from, period.to);
  const to = valid ? monthEnd(period.to) : "";
  // Avec l'écriture de clôture : le résultat d'un exercice clos doit figurer en capitaux propres.
  const q = useGlBalance(valid ? monthStart(period.from) : "", to, true);
  const s = useMemo(() => balanceSheet(q.data ?? []), [q.data]);
  if (!isReady(period, q)) return <StatementState period={period} q={q} />;

  const date = formatDate(to);
  const amountLabel = tr("gl:reporting.solde_currency", { currency });
  const openResultLabel = tr("gl:account_statements.open_result");
  return (
    <div className="space-y-4" data-testid="gl-balance-sheet">
      <Kpis currency={currency} className="grid-cols-1 sm:grid-cols-2 lg:grid-cols-4" items={[
        { label: tr("gl:reporting.total_actif"), value: s.assets.total },
        { label: tr("gl:reporting.total_passif"), value: s.liabilities.total },
        { label: tr("gl:reporting.capitaux_propres"), value: s.equity.total },
        { label: openResultLabel, value: s.openResult },
      ]} />
      <StatementCard title={tr("gl:account_statements.balance_title", { date })} amountLabel={amountLabel} exportButton={
        <ExportMenu size="sm" variant="outline" className="h-11 sm:h-8 text-xs gap-1" data-testid="btn-export-gl-2" onPick={(f) => exportTable(f, [
          ...exportLines(tr("gl:reporting.actif"), s.assets.lines), ...exportLines(tr("gl:reporting.passif"), s.liabilities.lines),
          ...exportLines(tr("gl:reporting.capitaux_propres_2"), s.equity.lines),
          { section: openResultLabel, code: "", name: "", amount: s.openResult },
        ], exportColumns(amountLabel), `bilan-par-comptes-${to}`, tr("gl:reporting.bilan_par_comptes_au_editedon", { editedOn: date }))}>
          <Download aria-hidden="true" className="w-3 h-3" />{tr("gl:reporting.exporter")}</ExportMenu>}>
        <SectionRows title={tr("gl:reporting.actif")} totalLabel={tr("gl:reporting.total_actif")} section={s.assets} />
        <SectionRows title={tr("gl:reporting.passif")} totalLabel={tr("gl:reporting.total_passif")} section={s.liabilities} />
        <SectionRows title={tr("gl:reporting.capitaux_propres")} totalLabel={tr("gl:reporting.total_capitaux_propres")} section={s.equity} />
        <tr className="bg-muted/30 font-semibold" data-testid="gl-open-result"><td className="px-3 py-2" colSpan={2}>{openResultLabel}</td><td className="px-3 py-2 text-right font-mono whitespace-nowrap">{fmt(s.openResult)}</td></tr>
        <tr className={cn("font-semibold border-t-2", s.balanced ? "text-success bg-success/5" : "text-destructive bg-destructive/5")}>
          <td className="px-3 py-2.5" colSpan={3}>
            {s.balanced ? tr("gl:reporting.equilibre_actif_passif_capitaux_propres_resultat")
              : tr("gl:reporting.actif_v0_passif_cp_resultat_v1", { v0: fmt(s.assets.total), v1: fmt(s.liabilitiesAndEquity) })}
          </td>
        </tr>
      </StatementCard>
    </div>
  );
}
