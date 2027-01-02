import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import type { ConsolidatedKpiRow } from "@/hooks/use-consolidated-cfo";
import { formatNumber } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";

type Props = {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  kpiKey: keyof ConsolidatedKpiRow | null;
  kpiLabel: string;
  isMoney: boolean;
  rows: ConsolidatedKpiRow[];
  source: string;
  onCloseAutoFocus?: (event: Event) => void;
};

const fmt = (v: number, ccy: string, money: boolean) =>
  money
    ? `${formatNumber(v, { maximumFractionDigits: 0 })} ${ccy}`
    : formatNumber(v, { maximumFractionDigits: 3 });

export function KpiDrilldownDialog({
  open, onOpenChange, kpiKey, kpiLabel, isMoney, rows, source, onCloseAutoFocus,
}: Props) {
  useTranslation("pilotage");
  const total = kpiKey ? rows.reduce((s, r) => s + Number(r[kpiKey] ?? 0), 0) : 0;
  const currencies = Array.from(new Set(rows.map((r) => r.currency)));
  // Des montants de devises différentes ne s'additionnent pas : ni total ni part.
  const mixed = isMoney && currencies.length > 1;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl" data-testid="kpi-drilldown" aria-modal="true" onCloseAutoFocus={onCloseAutoFocus}>
        <DialogHeader>
          <DialogTitle>{tr("pilotage:breakdown.title", { kpi: kpiLabel })}</DialogTitle>
          <DialogDescription>
            {tr("pilotage:breakdown.source")} <span className="font-mono text-xs">{source}</span>
          </DialogDescription>
        </DialogHeader>
        {kpiKey && (
          <div className="overflow-x-auto">
            <Table aria-label={tr("pilotage:breakdown.table")}>
              <TableHeader>
                <TableRow>
                  <TableHead>{tr("pilotage:shared.company")}</TableHead>
                  <TableHead>{tr("pilotage:shared.currency")}</TableHead>
                  <TableHead className="text-right">{kpiLabel}</TableHead>
                  <TableHead className="text-right">{tr("pilotage:breakdown.share")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => {
                  const v = Number(r[kpiKey] ?? 0);
                  const pct = total !== 0 ? (v / total) * 100 : 0;
                  return (
                    <TableRow key={r.tenant_id}>
                      <TableCell className="font-medium">{r.tenant_name}</TableCell>
                      <TableCell>{r.currency}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {fmt(v, r.currency, isMoney)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">
                        {mixed ? "—" : `${pct.toFixed(1)}%`}
                      </TableCell>
                    </TableRow>
                  );
                })}
                <TableRow className="bg-muted/40 font-semibold">
                  <TableCell colSpan={2}>{tr("pilotage:shared.consolidated_total")}</TableCell>
                  <TableCell className="text-right tabular-nums">{mixed ? "—" : fmt(total, currencies[0] ?? "", isMoney)}</TableCell>
                  <TableCell className="text-right">{mixed ? "—" : "100%"}</TableCell>
                </TableRow>
              </TableBody>
            </Table>
            {mixed && <p className="mt-2 text-xs text-muted-foreground">{tr("pilotage:shared.mixed_currencies")}</p>}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
