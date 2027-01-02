import { useState } from "react";
import { PageShell } from "@/components/PageShell";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Link } from "react-router-dom";
import {
  Banknote,
  TrendingUp,
  TrendingDown,
  Wallet,
  AlertTriangle,
  Briefcase,
  Receipt,
  Lock,
  RefreshCw,
} from "lucide-react";
import { useCfoCockpit } from "@/hooks/use-cfo-cockpit";
import { AgingDrilldownDialog, type AgingKind } from "@/components/AgingDrilldownDialog";
import { formatNumber } from "@/lib/locale-format";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";

function Kpi({
  label,
  value,
  icon: Icon,
  to,
  tone = "default",
  hint,
}: {
  label: string;
  value: string;
  icon: React.ComponentType<{ className?: string }>;
  to?: string;
  tone?: "default" | "positive" | "negative" | "warning";
  hint?: string;
}) {
  const toneCls =
    tone === "positive"
      ? "text-success"
      : tone === "negative"
        ? "text-destructive"
        : tone === "warning"
          ? "text-warning"
          : "text-foreground";
  const inner = (
    <Card className="hover:shadow-md transition-shadow">
      <CardHeader className="flex flex-wrap flex-row items-center justify-between space-y-0 pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle>
        <Icon className="h-4 w-4 text-muted-foreground" />
      </CardHeader>
      <CardContent>
        <div className={`text-2xl font-semibold ${toneCls}`}>{value}</div>
        {hint && <p className="text-xs text-muted-foreground mt-1">{hint}</p>}
      </CardContent>
    </Card>
  );
  return to ? <Link to={to}>{inner}</Link> : inner;
}

export default function CfoCockpit() {
  useTranslation("pilotage");
  const { data, isLoading, refetch, isFetching } = useCfoCockpit();
  const currency = useTenantCurrency();
  const fmt = (v: number) => `${formatNumber(v, { maximumFractionDigits: 0 })} ${currency}`;
  const [drill, setDrill] = useState<AgingKind | null>(null);

  return (
    <PageShell>
      <PageHeader title={tr("pilotage:cockpit.title")} description={tr("pilotage:cockpit.description")} actions={
        <Button variant="outline" onClick={() => refetch()} disabled={isFetching}>
          <RefreshCw className={`h-4 w-4 ${isFetching ? "animate-spin" : ""}`} />
          {tr("pilotage:cockpit.refresh")}
        </Button>
      } />

      {isLoading || !data ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      ) : (
        <>
          <section>
            <h2 className="text-sm font-semibold text-muted-foreground mb-2 uppercase tracking-wide">
              {tr("pilotage:cockpit.liquidity")}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <Kpi
                label={tr("pilotage:cockpit.cash_available")}
                value={fmt(data.cashOnHand)}
                icon={Wallet}
                tone={data.cashOnHand >= 0 ? "positive" : "negative"}
                hint={data.cashUnvalued > 0 ? tr("pilotage:shared.cash_unvalued", { count: data.cashUnvalued }) : undefined}
                to="/treasury"
              />
              <Kpi
                label={tr("pilotage:cockpit.working_capital")}
                value={fmt(data.workingCapital)}
                icon={Banknote}
                tone={data.workingCapital >= 0 ? "positive" : "negative"}
                hint={tr("pilotage:cockpit.working_capital_hint")}
              />
              <Kpi
                label={tr("pilotage:cockpit.net_cash_flow")}
                value={fmt(data.netBurnMtd)}
                icon={data.netBurnMtd >= 0 ? TrendingUp : TrendingDown}
                tone={data.netBurnMtd >= 0 ? "positive" : "negative"}
                hint={tr("pilotage:cockpit.net_cash_flow_hint")}
              />
              <Kpi
                label={tr("pilotage:cockpit.open_reconciliations")}
                value={String(data.unmatchedReconCount)}
                icon={AlertTriangle}
                tone={data.unmatchedReconCount > 0 ? "warning" : "default"}
                to="/treasury/control"
              />
            </div>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-muted-foreground mb-2 uppercase tracking-wide">
              {tr("pilotage:cockpit.cycle")}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <Kpi
                label={tr("pilotage:shared.customer_receivables")}
                value={fmt(data.arOutstanding)}
                icon={Receipt}
                to="/receivables"
              />
              <Kpi
                label={tr("pilotage:shared.supplier_payables")}
                value={fmt(data.apOutstanding)}
                icon={Receipt}
                to="/payables"
              />
              <Kpi
                label={tr("pilotage:cockpit.dso")}
                value={String(data.dso ?? "—")}
                icon={TrendingUp}
                tone={(data.dso ?? 0) > 60 ? "warning" : "default"}
                hint={tr("pilotage:cockpit.dso_hint")}
              />
              <Kpi
                label={tr("pilotage:cockpit.dpo")}
                value={String(data.dpo ?? "—")}
                icon={TrendingDown}
                hint={tr("pilotage:cockpit.dpo_hint")}
              />
            </div>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-muted-foreground mb-2 uppercase tracking-wide">
              {tr("pilotage:cockpit.aging")}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <Button variant="ghost"
                type="button"
                onClick={() => setDrill("ar")}
                data-testid="aging-ar-card"
                className="block h-auto whitespace-normal p-0 text-left hover:bg-transparent"
              >
                <Card className="hover:shadow-md transition-shadow">
                  <CardHeader className="flex flex-wrap flex-row items-center justify-between space-y-0 pb-2">
                    <CardTitle className="text-sm font-medium text-muted-foreground">
                      {tr("pilotage:shared.overdue_receivables")}
                    </CardTitle>
                    <AlertTriangle className="h-4 w-4 text-muted-foreground" />
                  </CardHeader>
                  <CardContent>
                    <div className="flex items-baseline gap-2">
                      <span
                        className={`text-2xl font-semibold ${data.arOverdue > 0 ? "text-warning" : "text-foreground"}`}
                      >
                        {fmt(data.arOverdue)}
                      </span>
                      <Badge variant="outline" data-testid="aging-ar-count">
                        {tr("pilotage:cockpit.invoice_count", { count: data.arOverdueCount })}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      {tr("pilotage:cockpit.see_detail")}
                    </p>
                  </CardContent>
                </Card>
              </Button>
              <Button variant="ghost"
                type="button"
                onClick={() => setDrill("ap")}
                data-testid="aging-ap-card"
                className="block h-auto whitespace-normal p-0 text-left hover:bg-transparent"
              >
                <Card className="hover:shadow-md transition-shadow">
                  <CardHeader className="flex flex-wrap flex-row items-center justify-between space-y-0 pb-2">
                    <CardTitle className="text-sm font-medium text-muted-foreground">
                      {tr("pilotage:shared.overdue_payables")}
                    </CardTitle>
                    <AlertTriangle className="h-4 w-4 text-muted-foreground" />
                  </CardHeader>
                  <CardContent>
                    <div className="flex items-baseline gap-2">
                      <span
                        className={`text-2xl font-semibold ${data.apOverdue > 0 ? "text-destructive" : "text-foreground"}`}
                      >
                        {fmt(data.apOverdue)}
                      </span>
                      <Badge variant="outline" data-testid="aging-ap-count">
                        {tr("pilotage:cockpit.invoice_count", { count: data.apOverdueCount })}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      {tr("pilotage:cockpit.see_detail")}
                    </p>
                  </CardContent>
                </Card>
              </Button>
            </div>
          </section>

          <section>
            <h2 className="text-sm font-semibold text-muted-foreground mb-2 uppercase tracking-wide">
              {tr("pilotage:cockpit.operations")}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <Kpi
                label={tr("pilotage:shared.active_projects")}
                value={String(data.openProjects)}
                icon={Briefcase}
                to="/projects"
              />
              <Kpi
                label={tr("pilotage:cockpit.high_risks_open")}
                value={String(data.openRisksHigh)}
                icon={AlertTriangle}
                tone={data.openRisksHigh > 0 ? "negative" : "default"}
                to="/risk"
              />
              <Kpi
                label={tr("pilotage:cockpit.payroll_posted")}
                value={fmt(data.payrollPostedMtd)}
                icon={Banknote}
                to="/hr/payroll"
              />
              <Card>
                <CardHeader className="flex flex-wrap flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground">
                    {tr("pilotage:cockpit.last_close")}
                  </CardTitle>
                  <Lock className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between text-sm">
                    <span className="text-muted-foreground">{tr("pilotage:shared.treasury")}</span>
                    <Badge variant={data.treasuryClosedPeriod ? "default" : "outline"}>
                      {data.treasuryClosedPeriod ?? "—"}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center justify-between text-sm">
                    <span className="text-muted-foreground">{tr("pilotage:cockpit.stock")}</span>
                    <Badge variant={data.inventoryClosedPeriod ? "default" : "outline"}>
                      {data.inventoryClosedPeriod ?? "—"}
                    </Badge>
                  </div>
                </CardContent>
              </Card>
            </div>
          </section>
        </>
      )}

      <AgingDrilldownDialog
        open={drill !== null}
        onOpenChange={(o) => !o && setDrill(null)}
        kind={drill ?? "ar"}
      />
    </PageShell>
  );
}
