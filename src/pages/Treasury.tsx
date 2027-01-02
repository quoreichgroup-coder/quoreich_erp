import { localIsoDate } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import { amount, day, LedgerList, RIGHT, text } from "@/components/ledger-grid";
import { PageHeader } from "@/components/PageHeader";
import { useMemo, useState } from "react";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable, type ExportFormat } from "@/lib/table-export";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Lock, Download, Building2, Wallet, Landmark } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  useTreasuryKpis, useReconciliationStatus, useCashflowForecast13w, useMyTreasuryRoles,
} from "@/hooks/use-treasury-data";
import { useCfoCockpit } from "@/hooks/use-cfo-cockpit";
import { actionTooltip, canDo, maskAmount } from "@/lib/treasury-roles";
import { exportToCSV } from "@/lib/csv-export";
import { money } from "@/lib/ar-invoice-print";
import { KIND_LABEL } from "@/lib/treasury-accounts";
import { tr } from "@/i18n";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";

export default function Treasury() {
  useTranslation("treasury");
  const [acctFilter, setAcctFilter] = useState<string>("all");
  const perms = useMyTreasuryRoles();
  const canExport = canDo(perms, "export");
  const exportTip = actionTooltip(perms, "export", tr("treasury:dashboard.export_csv"));

  const { error, isPending, refresh, accounts, txns, totalCash, activeAccounts, foreignAccounts, base, unreconciledCount, net7d, net30d, runwayWeeks, forecastNet13w } = useTreasuryKpis();
  const fmt = (n: number) => money(n, base);
  const { data: recon = [], error: reconError, isPending: reconPending, refetch: refreshRecon } = useReconciliationStatus();
  const { data: forecast = [] } = useCashflowForecast13w();
  // L'horizon de 13 semaines ne reprend que les échéances à venir : le retard est rappelé à part.
  const { data: overdue } = useCfoCockpit();

  const filteredAccounts = useMemo(
    () => acctFilter === "all" ? accounts : accounts.filter(a => a.id === acctFilter),
    [accounts, acctFilter],
  );
  const filteredTxns = useMemo(
    () => acctFilter === "all" ? txns : txns.filter(t => t.bank_account_id === acctFilter),
    [txns, acctFilter],
  );
  const filteredRecon = useMemo(
    () => acctFilter === "all" ? recon : recon.filter(r => r.bank_account_id === acctFilter),
    [recon, acctFilter],
  );

  const iconMap: Record<string, any> = { bank: Building2, mobile_money: Landmark, cash: Wallet };

  const handleExport = (f: ExportFormat = "csv") => {
    if (!canExport) return;
    exportTable(f,
      filteredTxns.map(t => ({
        date: t.transaction_date, account: (t.bank_account as any)?.name ?? "",
        type: t.transaction_type, amount: t.amount, reconciled: t.is_reconciled ? tr("treasury:common.yes") : tr("treasury:common.no"),
        description: t.description ?? "",
      })),
      [
        { key: "date", header: tr("treasury:common.date") }, { key: "account", header: tr("treasury:common.account") },
        { key: "type", header: tr("treasury:dashboard.type") }, { key: "amount", header: tr("treasury:common.amount") },
        { key: "reconciled", header: tr("treasury:dashboard.reconciled") }, { key: "description", header: tr("treasury:dashboard.description") },
      ],
      `treasury-transactions-${localIsoDate()}`,
    );
  };

  if (error || reconError || isPending || reconPending) return <PageShell>
    <Breadcrumb items={[{ label: tr("treasury:common.finance") }, { label: tr("treasury:common.treasury") }]} />
    <PageHeader title={tr("treasury:dashboard.title")} />
    {error || reconError ? <div role="alert" className="space-y-3 rounded-lg border border-border bg-card p-4">
      <p className="text-destructive">{tr("treasury:dashboard.load_error", { message: (error || reconError)?.message })}</p>
      <Button variant="outline" onClick={() => { void refresh(); void refreshRecon(); }}>{tr("treasury:common.retry")}</Button>
    </div> : <p role="status" className="text-muted-foreground">{tr("treasury:dashboard.loading")}</p>}
  </PageShell>;

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("treasury:common.finance") }, { label: tr("treasury:common.treasury") }]} />
      <GuidanceBanner title={tr("treasury:dashboard.banner")} description={tr("treasury:dashboard.banner_help")} />

      <PageHeader title={tr("treasury:dashboard.title")} actions={<div className="flex flex-wrap items-center gap-2">
          <Select value={acctFilter} onValueChange={setAcctFilter}>
            <SelectTrigger aria-label={tr("treasury:common.treasury_account")} className="h-8 text-xs w-[200px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{tr("treasury:dashboard.all_accounts")}</SelectItem>
              {accounts.map(a => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <ExportMenu
            size="sm" variant="outline" className="h-8 text-xs gap-1"
            onPick={(f) => void handleExport(f)} disabled={!canExport}
            aria-label={exportTip} title={exportTip}
          >
            {canExport ? <Download className="w-3 h-3" /> : <Lock className="w-3 h-3" />} {tr("treasury:common.export")}
          </ExportMenu>
        </div>} />

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3 mb-4">
        {[
          { label: tr("treasury:dashboard.total"), value: maskAmount(perms, totalCash, fmt), suffix: base, hint: foreignAccounts ? tr("treasury:dashboard.accounts_foreign", { accounts: activeAccounts, foreign: foreignAccounts }) : tr("treasury:dashboard.accounts", { accounts: activeAccounts }) },
          { label: tr("treasury:common.transactions"), value: filteredTxns.length, hint: tr("treasury:dashboard.filter_on") },
          { label: tr("treasury:common.unreconciled"), value: unreconciledCount, hint: tr("treasury:dashboard.to_process") },
          { label: tr("treasury:dashboard.net7"), value: maskAmount(perms, net7d, fmt), suffix: base },
          { label: tr("treasury:dashboard.net30"), value: maskAmount(perms, net30d, fmt), suffix: base },
          { label: tr("treasury:dashboard.runway"), value: runwayWeeks ?? tr("treasury:dashboard.no_limit"), hint: tr("treasury:dashboard.runway_help") },
        ].map(k => (
          <Card key={k.label} className="border-border"><CardContent className="p-3.5">
            <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">{k.label}</span>
            <p className="text-lg font-semibold text-foreground tabular-nums">{k.value}{k.suffix && <span className="text-[10px] font-normal text-muted-foreground"> {k.suffix}</span>}</p>
            {k.hint && <p className="text-[11px] text-muted-foreground">{k.hint}</p>}
          </CardContent></Card>
        ))}
      </div>

      {/* Forecast 13 semaines */}
      <Card className="border-border mb-4">
        <div className="px-4 py-3 border-b border-border flex flex-wrap items-center justify-between">
          <h3 className="text-sm font-medium text-foreground">{tr("treasury:dashboard.forecast_title", { amount: fmt(forecastNet13w), currency: base })}</h3>
        </div>
        <CardContent className="p-3">
          {overdue && (overdue.arOverdue > 0 || overdue.apOverdue > 0) && <p className="mb-2 text-xs text-warning" data-testid="forecast-overdue">
            {tr("treasury:forecast.overdue", { ar: fmt(overdue.arOverdue), ap: fmt(overdue.apOverdue), currency: base })}</p>}
          {forecast.length === 0 ? (
            <div className="py-10 text-center text-xs text-muted-foreground">{tr("treasury:dashboard.no_forecast")}</div>
          ) : (
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={forecast}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(220,14%,88%)" />
                <XAxis dataKey="week_start" tick={{ fontSize: 10 }} />
                <YAxis tickFormatter={(v) => (v / 1_000_000).toFixed(0) + "M"} tick={{ fontSize: 10 }} />
                <Tooltip formatter={(v: number) => `${fmt(v)} ${base}`} />
                <Bar dataKey="net_flow" fill="hsl(210,60%,40%)" radius={[3, 3, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </CardContent>
      </Card>

      {/* Reconciliation status */}
      <Card className="border-border mb-4">
        <div className="px-4 py-3 border-b border-border"><h3 className="text-sm font-medium text-foreground">{tr("treasury:dashboard.recon_status")}</h3></div>
        {filteredRecon.length === 0 ? (
          <div className="py-8 text-center text-xs text-muted-foreground">{tr("treasury:dashboard.nothing")}</div>
        ) : (
          <LedgerList<(typeof filteredRecon)[number]> id="treasury-dashboard-recon" rows={filteredRecon} rowKey={(x) => x.bank_account_id} label={tr("treasury:dashboard.recon_status")} empty={tr("treasury:dashboard.nothing")}
            columns={[text("account", tr("treasury:common.account"), (x) => x.name, { kind: "primary" }), amount("open", tr("treasury:common.unreconciled"), (x) => Number(x.unreconciled_count)), amount("total", tr("treasury:dashboard.total_column"), (x) => Number(x.total_count)),
              { key: "pct", label: tr("treasury:dashboard.pct"), ...RIGHT, text: (x) => `${Math.round(Number(x.reconciled_pct || 0))}%`, sort: (x) => Number(x.reconciled_pct || 0), cell: (x) => `${Math.round(Number(x.reconciled_pct || 0))}%` },
              { key: "oldest", label: tr("treasury:dashboard.oldest"), ...RIGHT, text: (x) => String(x.oldest_unreconciled_days ?? ""), sort: (x) => x.oldest_unreconciled_days, cell: (x) => x.oldest_unreconciled_days ?? "—" },
              day("last", tr("treasury:common.last_recon"), (x) => x.last_reconciled_at)]} />
        )}
      </Card>

      {/* Bank Accounts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 mb-4">
        {filteredAccounts.length === 0 ? (
          <Card className="border-border lg:col-span-3"><CardContent className="p-8 text-center text-xs text-muted-foreground">
            {tr("treasury:dashboard.create_account")}
          </CardContent></Card>
        ) : filteredAccounts.map(a => {
          const Icon = iconMap[a.account_type] || Building2;
          return (
            <Card key={a.id} className="border-border"><CardContent className="p-4">
              <div className="flex items-center gap-3 mb-2">
                <div className="w-8 h-8 rounded-lg bg-primary/10 flex items-center justify-center"><Icon className="w-4 h-4 text-primary" /></div>
                <div>
                  <p className="text-xs font-medium text-foreground">{a.name}</p>
                  <p className="text-[10px] text-muted-foreground">{a.bank_name} · {a.account_number || "—"}</p>
                </div>
              </div>
              <p className="text-lg font-semibold text-foreground tabular-nums">{maskAmount(perms, Number(a.balance), n => money(n, a.currency))} <span className="text-[10px] font-normal text-muted-foreground">{a.currency}</span></p>
              <div className="flex flex-wrap items-center justify-between mt-2">
                <Badge variant="outline" className="text-[10px]">{KIND_LABEL[a.account_type as keyof typeof KIND_LABEL] ?? a.account_type}</Badge>
                {a.last_reconciled_at && <span className="text-[10px] text-muted-foreground">{tr("treasury:dashboard.reconciled_on", { date: a.last_reconciled_at })}</span>}
              </div>
            </CardContent></Card>
          );
        })}
      </div>
    </PageShell>
  );
}
