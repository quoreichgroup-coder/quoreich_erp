import { PageHeader } from "@/components/PageHeader";
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Users, Target, TrendingUp, Trophy, ArrowRight } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { useCrmContacts, useCrmLists, useCrmOpportunities } from "@/hooks/use-crm-data";
import { pipelineTotals } from "@/lib/crm-roles";
import { winRate } from "@/lib/crm-forecast";
import { isClosedStage } from "@/lib/crm-lists";
import { PipelineAmount } from "@/components/crm/PipelineAmount";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { formatNumber } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";

const fmt = (n: number) => formatNumber(Math.round(n));

export default function CrmDashboard() {
  useTranslation("crm");
  const { label, stageColumns } = useCrmLists();
  const base = useTenantCurrency();
  const { data: contacts = [] } = useCrmContacts();
  const { data: all } = useCrmOpportunities();
  // Les affaires archivées ne comptent ni dans le portefeuille ni dans le taux de gain.
  const opps = useMemo(() => (all ?? []).filter((o) => o.status !== "archived"), [all]);

  const open = pipelineTotals(opps.filter((o) => !isClosedStage(o.stage)));
  const won = opps.filter((o) => o.stage === "won");
  const closed = opps.filter((o) => isClosedStage(o.stage));
  const gained = winRate(won.length, closed.length - won.length);

  const byStage = useMemo(() => stageColumns(opps.map((o) => o.stage)).map((stage) => ({
    code: stage,
    stage: label("stage", stage),
    count: opps.filter((o) => o.stage === stage).length,
    value: pipelineTotals(opps.filter((o) => o.stage === stage)).total,
  })), [opps, label, stageColumns]);

  return (
    <PageShell>
      <div className="space-y-3">
        <Breadcrumb items={[{ label: "CRM", href: "/crm" }, { label: tr("crm:dashboard.breadcrumb") }]} />
        <PageHeader title={tr("crm:dashboard.title")} />
      <GuidanceBanner
          title={tr("crm:dashboard.title")}
          description={tr("crm:dashboard.description")}
        />

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          <KpiCard icon={Users} label={tr("crm:contacts.breadcrumb")} to="/crm/contacts" value={fmt(contacts.length)} />
          <KpiCard icon={Target} to="/crm/opportunities?state=open" label={tr("crm:dashboard.open_pipeline")} value={<PipelineAmount totals={open} amount={open.total} currency={base} />} />
          <KpiCard icon={TrendingUp} to="/crm/reporting" label={tr("crm:dashboard.weighted")} value={<PipelineAmount totals={open} amount={open.weighted} currency={base} />} />
          <KpiCard icon={Trophy} to="/crm/reporting?tab=results&period=all" label={tr("crm:dashboard.win_rate")} value={gained === null ? "—" : `${formatNumber(gained, { maximumFractionDigits: 0 })} %`} />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          <Card className="lg:col-span-2">
            <CardHeader className="py-2"><CardTitle className="text-xs">{tr("crm:dashboard.by_stage")}</CardTitle></CardHeader>
            <CardContent className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={byStage}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="stage" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(v: number) => fmt(v)} />
                  <Bar dataKey="value" fill="hsl(var(--chart-1))" />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="py-2"><CardTitle className="text-xs">{tr("crm:dashboard.breakdown")}</CardTitle></CardHeader>
            <CardContent className="space-y-1.5">
              {byStage.map((s) => (
                <Link key={s.code} to={`/crm/opportunities?stage=${encodeURIComponent(s.code)}&state=${isClosedStage(s.code) ? "closed" : "open"}`}
                  className="flex min-h-11 items-center justify-between gap-2 rounded border-b px-1 text-xs hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-8">
                  <span className="min-w-0 break-words">{s.stage}</span>
                  <Badge variant="outline" className="text-[10px]">{s.count}</Badge>
                </Link>
              ))}
              <Button asChild size="sm" variant="outline" className="w-full h-7 text-[11px] mt-2">
                <Link to="/crm/opportunities">{tr("crm:dashboard.full_pipeline")} <ArrowRight className="w-3 h-3 ml-1" /></Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </PageShell>
  );
}

function KpiCard({ icon: Icon, label, value, to }: { icon: React.ComponentType<{ className?: string }>; label: string; value: React.ReactNode; to: string }) {
  return (
    <Link to={to} className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Card className="h-full transition hover:border-primary">
        <CardContent className="py-3">
          <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-muted-foreground">
            <Icon className="w-3 h-3" /> {label}
          </div>
          <div className="text-lg font-semibold mt-1">{value}</div>
        </CardContent>
      </Card>
    </Link>
  );
}
