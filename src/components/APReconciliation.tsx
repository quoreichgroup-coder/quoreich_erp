import { useTranslation } from "react-i18next";
import { useAPAging, useAPLedgerAt } from "@/hooks/use-ap-data";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { payableGap } from "@/lib/ar-aging";
import { formatNumber } from "@/lib/locale-format";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n";

const fmt = (n: number) => formatNumber(Number(n || 0), { maximumFractionDigits: 2 });

/** Rapprochement de la balance âgée fournisseurs avec les comptes 401 à la même date (tableau de bord et rapports). */
export function APReconciliation({ asOf }: { asOf: string }) {
  useTranslation(["payables", "receivables"]);
  const base = useBaseCurrency();
  const aging = useAPAging(asOf);
  const ledger = useAPLedgerAt(asOf);
  const error = (aging.error ?? ledger.error) as Error | null;
  const total = (aging.data ?? []).reduce((s, d) => s + Number(d.outstanding), 0);
  const g = aging.data && ledger.data !== undefined ? payableGap(total, ledger.data) : undefined;
  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-xs" data-testid="ap-aging-reconciliation">
      <span className="text-muted-foreground">{tr("payables:reporting.reconciliation")}</span>
      {error ? <span role="alert" className="text-destructive">{tr("payables:reporting.ledger_unavailable", { message: error.message })}</span>
        : g === undefined ? <span className="text-muted-foreground">{tr("payables:reporting.computing")}</span>
        : g === null ? <span className="text-muted-foreground">{tr("receivables:aging.no_ledger")}</span>
        : <span className={cn("font-medium", g.gap === 0 ? "text-success" : "text-destructive")}>
            {tr("payables:reporting.reconciliation_line", { aging: fmt(total), ledger: fmt(g.books), gap: fmt(g.gap), currency: base })}{g.gap === 0 ? tr("payables:reporting.agreed") : ""}
            {g.pending !== 0 && <span className="font-normal text-muted-foreground"> · {tr("receivables:aging.pending", { amount: fmt(g.pending) })}</span>}
          </span>}
    </div>
  );
}
