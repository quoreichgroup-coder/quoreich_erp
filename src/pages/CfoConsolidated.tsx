import { PageHeader } from "@/components/PageHeader";
import { useEffect, useMemo, useRef, useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Building2, Download, RefreshCw, AlertCircle } from "lucide-react";
import {
  useAccessibleTenants,
  useConsolidatedCfoKpis,
  sumKpis,
  type ConsolidatedKpiRow,
} from "@/hooks/use-consolidated-cfo";
import { useConsolidatedTrends, type TrendMonths, type TrendPoint } from "@/hooks/use-consolidated-trends";
import { exportToCSV } from "@/lib/csv-export";
import { toast } from "sonner";

const fmt = (v: number, ccy: string) =>
  `${formatNumber(v, { maximumFractionDigits: 0 })} ${ccy}`;

import { ConsolidatedTrendsCard } from "@/components/ConsolidatedTrendsCard";
import { KpiDrilldownDialog } from "@/components/KpiDrilldownDialog";
import { lazyValue } from "@/i18n/lazy-value";
import { localIsoDate, formatNumber } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";

const KPI_COLS = lazyValue((): { key: keyof ConsolidatedKpiRow; label: string; money?: boolean; source: string }[] => [
  { key: "cash_on_hand", label: tr("pilotage:shared.treasury"), money: true, source: tr("pilotage:consolidated.source_cash") },
  { key: "ar_outstanding", label: tr("pilotage:shared.receivables"), money: true, source: tr("pilotage:consolidated.source_ar_open") },
  { key: "ap_outstanding", label: tr("pilotage:shared.payables"), money: true, source: tr("pilotage:consolidated.source_ap_open") },
  { key: "ar_overdue", label: tr("pilotage:consolidated.ar_overdue"), money: true, source: "ar_invoices.due_date < today" },
  { key: "ap_overdue", label: tr("pilotage:consolidated.ap_overdue"), money: true, source: "ap_invoices.due_date < today" },
  { key: "open_projects", label: tr("pilotage:shared.active_projects"), source: "projects.status = 'active'" },
  { key: "open_risks_high", label: tr("pilotage:shared.high_risks"), source: tr("pilotage:consolidated.source_risks") },
  { key: "unmatched_recon_count", label: tr("pilotage:consolidated.open_reconciliations"), source: "bank_reconciliations (unmatched)" },
]);

export default function CfoConsolidated() {
  useTranslation("pilotage");
  const tenants = useAccessibleTenants();
  const [selected, setSelected] = useState<string[]>([]);
  const [trendMonths, setTrendMonths] = useState<TrendMonths>(12);
  const [drillKey, setDrillKey] = useState<keyof ConsolidatedKpiRow | null>(null);
  const drillTrigger = useRef<HTMLButtonElement | null>(null);

  const selectionInitialized = useRef(false);
  // Initialiser une fois, sans rétablir une sélection volontairement vide.
  useEffect(() => {
    if (tenants.data && !selectionInitialized.current) {
      selectionInitialized.current = true;
      setSelected(tenants.data.map((t) => t.id));
    }
  }, [tenants.data]);

  const kpis = useConsolidatedCfoKpis(selected);
  const trends = useConsolidatedTrends(selected, trendMonths);
  const totals = useMemo(() => (kpis.data ? sumKpis(kpis.data) : null), [kpis.data]);
  // Flux de sociétés de devises différentes : non additionnés, ni à l'écran ni dans les exports.
  const mixed = totals?.currency === "MIX";
  const trendRow = (r: TrendPoint) => ({ ...r, ...(mixed ? { revenue: "—", expenses: "—", netProfit: "—" } : {}), cashBalance: r.cashBalance ?? tr("pilotage:consolidated.not_provided") });
  const drillCol = drillKey ? KPI_COLS.find((c) => c.key === drillKey) ?? null : null;

  // Toasts d'erreur explicites
  const errRefs = useRef({ tenants: false, kpis: false });
  useEffect(() => {
    if (tenants.isError && !errRefs.current.tenants) {
      errRefs.current.tenants = true;
      toast.error(tr("pilotage:consolidated.companies_error"));
    }
    if (!tenants.isError) errRefs.current.tenants = false;
  }, [tenants.isError]);
  useEffect(() => {
    if (kpis.isError && !errRefs.current.kpis) {
      errRefs.current.kpis = true;
      toast.error(tr("pilotage:consolidated.kpis_error"));
    }
    if (!kpis.isError) errRefs.current.kpis = false;
  }, [kpis.isError]);
  useEffect(() => {
    if (drillKey && kpis.isError) toast.error(tr("pilotage:consolidated.drill_unavailable"));
  }, [drillKey, kpis.isError]);

  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const exportCsv = () => {
    if (!kpis.data?.length || !trends.data || kpis.isFetching || trends.isFetching || kpis.isError || trends.isError) {
      toast.error(tr("pilotage:consolidated.export_unavailable"));
      return;
    }
    const scope = kpis.data.map((r) => r.tenant_name).join(" ; ");
    const currency = totals?.currency ?? "XOF";
    const rows: Record<string, unknown>[] = [
      ...kpis.data.map((r) => ({ ...r, section: tr("pilotage:consolidated.section_kpi"), scope, months: trendMonths })),
      ...trends.data.map((r) => ({ ...trendRow(r), section: tr("pilotage:consolidated.section_trend"), scope, months: trendMonths, currency })),
    ];
    exportToCSV(
      rows,
      [
        { key: "section", header: tr("pilotage:consolidated.data_type") },
        { key: "scope", header: tr("pilotage:consolidated.selected_companies") },
        { key: "months", header: tr("pilotage:consolidated.period_months") },
        { key: "tenant_name", header: tr("pilotage:shared.company") },
        { key: "currency", header: tr("pilotage:shared.currency") },
        ...KPI_COLS.map((c) => ({ key: c.key, header: c.label })),
        { key: "month", header: tr("pilotage:consolidated.month") },
        { key: "label", header: tr("pilotage:consolidated.period") },
        { key: "revenue", header: tr("pilotage:consolidated.customer_receipts") },
        { key: "expenses", header: tr("pilotage:consolidated.supplier_payments") },
        { key: "netProfit", header: tr("pilotage:consolidated.net_cash_flow") },
        { key: "cashBalance", header: tr("pilotage:shared.cash_balance") },
      ],
      `cfo-consolidated-${localIsoDate()}`,
    );
    toast.success(tr("pilotage:consolidated.export_done", { months: trendMonths }));
  };

  const exportTrendsCsv = () => {
    const rows = trends.data ?? [];
    if (!rows.length) {
      toast.error(tr("pilotage:consolidated.no_trend"));
      return;
    }
    exportToCSV(
      rows.map(trendRow),
      [
        { key: "month", header: tr("pilotage:consolidated.month") },
        { key: "label", header: tr("pilotage:consolidated.period") },
        { key: "revenue", header: tr("pilotage:consolidated.customer_receipts") },
        { key: "expenses", header: tr("pilotage:consolidated.supplier_payments") },
        { key: "netProfit", header: tr("pilotage:consolidated.net_cash_flow") },
        { key: "cashBalance", header: tr("pilotage:shared.cash_balance") },
      ],
      `cfo-consolidated-trends-${trendMonths}m-${localIsoDate()}`,
    );
    toast.success(tr("pilotage:consolidated.export_trends_done"));
  };


  return (
    <PageShell>
      <PageHeader title={tr("pilotage:consolidated.title")} description={<p className="text-sm text-muted-foreground">{tr("pilotage:consolidated.description")}</p>} />
      <div className="space-y-4">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Building2 className="h-4 w-4" /> {tr("pilotage:consolidated.companies")}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {tenants.isLoading ? (
              <div className="space-y-2">
                {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-6" />)}
              </div>
            ) : tenants.isError ? (
              <div className="text-sm text-destructive flex flex-wrap items-center gap-2">
                <AlertCircle className="h-4 w-4" /> {tr("pilotage:consolidated.companies_load_error")}
                <Button size="sm" variant="ghost" onClick={() => tenants.refetch()}>
                  <RefreshCw className="h-3 w-3 mr-1" /> {tr("common:actions.retry")}
                </Button>
              </div>
            ) : (tenants.data ?? []).length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {tr("pilotage:consolidated.no_company")}
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-3 md:grid-cols-4 gap-2">
                {(tenants.data ?? []).map((t) => (
                  <label key={t.id} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={selected.includes(t.id)}
                      onCheckedChange={() => toggle(t.id)}
                    />
                    <span className="truncate" title={t.name}>{t.name}</span>
                    <Badge variant="outline" className="text-[10px]">{t.currency}</Badge>
                  </label>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-wrap flex-row items-center justify-between pb-3">
            <CardTitle className="text-base">{tr("pilotage:consolidated.kpis_by_company")}</CardTitle>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => kpis.refetch()} disabled={kpis.isFetching}>
                <RefreshCw className="h-3 w-3 mr-1" /> {tr("pilotage:consolidated.refresh")}
              </Button>
              <Button size="sm" onClick={exportCsv} disabled={!kpis.data?.length || !trends.data || kpis.isFetching || trends.isFetching || kpis.isError || trends.isError}>
                <Download className="h-3 w-3 mr-1" /> CSV
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {selected.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("pilotage:shared.select_company")}</p>
            ) : kpis.isLoading ? (
              <div className="space-y-2">
                {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-8" />)}
              </div>
            ) : kpis.isError ? (
              <div className="text-sm text-destructive flex flex-wrap items-center gap-2">
                <AlertCircle className="h-4 w-4" /> {tr("pilotage:consolidated.kpis_load_error")}
                <Button size="sm" variant="ghost" onClick={() => kpis.refetch()}>
                  <RefreshCw className="h-3 w-3 mr-1" /> {tr("common:actions.retry")}
                </Button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table aria-label={tr("pilotage:consolidated.kpis_by_company")}>
                  <TableHeader>
                    <TableRow>
                      <TableHead>{tr("pilotage:shared.company")}</TableHead>
                      {KPI_COLS.map((c) => (
                        <TableHead
                          key={c.key as string}
                          className="text-right"
                        >
                          <Button
                            variant="ghost"
                            size="sm"
                            aria-label={tr("pilotage:consolidated.open_breakdown", { kpi: c.label })}
                            aria-haspopup="dialog"
                            data-testid={`kpi-header-${c.key as string}`}
                            onClick={(event) => {
                              drillTrigger.current = event.currentTarget;
                              setDrillKey(c.key);
                            }}
                          >
                            {c.label}
                          </Button>
                        </TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(kpis.data ?? []).map((r) => (
                      <TableRow key={r.tenant_id}>
                        <TableCell className="font-medium">
                          {r.tenant_name}
                          <span className="ml-1 text-[10px] text-muted-foreground">{r.currency}</span>
                        </TableCell>
                        {KPI_COLS.map((c) => (
                          <TableCell key={c.key as string} className="text-right tabular-nums">
                            {c.money ? fmt(Number(r[c.key]), r.currency) : Number(r[c.key])}
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                    {totals && (kpis.data ?? []).length > 1 && (
                      <TableRow className="bg-muted/40 font-semibold">
                        <TableCell>{tr("pilotage:shared.consolidated_total")}</TableCell>
                        {KPI_COLS.map((c) => (
                          <TableCell key={c.key as string} className="text-right tabular-nums">
                            {c.money ? (mixed ? "—" : fmt(Number(totals[c.key as keyof typeof totals]), totals.currency)) : Number(totals[c.key as keyof typeof totals])}
                          </TableCell>
                        ))}
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
                {mixed && <p className="mt-2 text-xs text-muted-foreground" data-testid="cfo-mixed-currencies">{tr("pilotage:shared.mixed_currencies")}</p>}
                {(totals?.cash_unvalued_count ?? 0) > 0 && <p className="mt-2 text-xs text-warning" data-testid="cfo-cash-unvalued">
                  {tr("pilotage:shared.cash_unvalued", { count: totals?.cash_unvalued_count })}</p>}
              </div>
            )}
          </CardContent>
        </Card>

        <ConsolidatedTrendsCard
          tenantIds={selected}
          months={trendMonths}
          onMonthsChange={setTrendMonths}
          mixedCurrencies={mixed}
        />

        <div className="flex flex-wrap justify-end">
          <Button size="sm" variant="outline" onClick={exportTrendsCsv} disabled={!trends.data?.length}>
            <Download className="h-3 w-3 mr-1" /> {tr("pilotage:consolidated.export_trends", { months: trendMonths })}
          </Button>
        </div>
      </div>

      <KpiDrilldownDialog
        open={!!drillKey}
        onOpenChange={(o) => !o && setDrillKey(null)}
        kpiKey={drillKey}
        kpiLabel={drillCol?.label ?? ""}
        isMoney={!!drillCol?.money}
        source={drillCol?.source ?? ""}
        rows={kpis.data ?? []}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          drillTrigger.current?.focus();
        }}
      />
    </PageShell>
  );
}
