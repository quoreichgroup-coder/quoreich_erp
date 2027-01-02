import { PageHeader } from "@/components/PageHeader";
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { HrKpiCard, TrendBadge, compactAmount, monthLabel } from "@/components/HrKpi";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Users, Wallet, CalendarClock, AlertTriangle, FileText, ArrowRight, Banknote, BarChart3 } from "lucide-react";
import { BarChart, Bar, ComposedChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from "recharts";
import { useEmployees, usePayrollKpis, useMyHrRoles, useHrMovementReferences, type HrMovementReference } from "@/hooks/use-hr-data";
import { percentChange, postedPayrollTrend } from "@/lib/payroll-trends";
import { canDo, maskAmount } from "@/lib/hr-roles";
import { dateFr } from "@/lib/document-pdf";

import { tr } from "@/i18n";
import { localIsoDate, formatNumber } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
const fmt = (n: number) => formatNumber(Math.round(n));

export default function HrDashboard() {
  // Charge le catalogue RH (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("hr");
  const perms = useMyHrRoles();
  const canViewAmounts = canDo(perms, "view_sensitive");
  const kpis = usePayrollKpis();
  const { data: employees = [], isLoading } = useEmployees();

  // V102 : service et contrat sont des codes de référentiel ; on affiche leur libellé.
  const refs = useHrMovementReferences(true);
  const labelOf = (kind: HrMovementReference["kind"], code: string | null | undefined) =>
    code ? (refs.data ?? []).find((r) => r.kind === kind && r.code === code)?.label ?? code : null;
  const active = employees.filter((e) => e.status === "active");

  const byDept = useMemo(() => {
    const m = new Map<string, { dept: string; count: number; mass: number }>();
    active.forEach((e) => {
      const d = labelOf("department", e.department) || tr("hr:hr_dashboard.non_assigne");
      const cur = m.get(d) || { dept: d, count: 0, mass: 0 };
      cur.count += 1;
      cur.mass += Number(e.base_salary || 0);
      m.set(d, cur);
    });
    return Array.from(m.values()).sort((a, b) => b.mass - a.mass);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employees, refs.data]);

  const contracts = Object.entries(active.reduce<Record<string, number>>((acc, e) => {
    const c = labelOf("contract_type", e.contract_type) || "—";
    acc[c] = (acc[c] ?? 0) + 1;
    return acc;
  }, {})).sort((a, b) => b[1] - a[1]).map(([label, n]) => `${fmt(n)} ${label}`).join(" · ");

  const monthlyMass = byDept.reduce((s, d) => s + d.mass, 0);
  const hasMixedCurrency = active.some((e) => kpis.currency && e.currency !== kpis.currency);
  const trend = postedPayrollTrend(kpis.runs, kpis.currency, 6, localIsoDate().slice(0, 7));
  const lastPoint = trend?.at(-1);
  const prevPoint = trend && trend.length > 1 ? trend[trend.length - 2] : undefined;
  const trendData = (trend ?? []).map((p) => ({ ...p, label: monthLabel(p.period) }));
  const runStatus = (status: string) => ({ draft: tr("hr:payroll_runs.brouillon"), approved: tr("hr:payroll_runs.approuve"), posted: tr("hr:payroll_runs.comptabilise"), reversed: tr("hr:payroll_runs.contrepasse") } as Record<string, string>)[status] ?? status;
  const alerts: string[] = [];
  if (!kpis.isError && kpis.upcoming.length > 0) alerts.push(tr("hr:hr_dashboard.length_cycle_s_a_approuver_executer", { length: kpis.upcoming.length }));
  const draftRuns = kpis.runs.filter((r) => r.status === "draft").length;
  if (!kpis.isError && draftRuns > 0) alerts.push(tr("hr:hr_dashboard.cycles_brouillon", { count: draftRuns }));
  const unavailable = tr("hr:hr_dashboard.indisponible");
  const chartBox = (content: React.ReactNode) => <p className="flex h-full items-center justify-center px-4 text-center text-xs text-muted-foreground">{content}</p>;

  return (
    <PageShell>
      <div className="space-y-3">
        <Breadcrumb items={[{ label: tr("hr:hr_dashboard.rh_paie"), href: "/hr" }, { label: tr("hr:hr_dashboard.tableau_de_bord") }]} />
        <GuidanceBanner
          title={tr("hr:hr_dashboard.tableau_de_bord_rh_paie")}
          description={tr("hr:hr_dashboard.vue_d_ensemble_effectif_masse_salariale")}
        />
        <PageHeader title={tr("hr:hr_dashboard.rh_paie_tableau_de_bord")} actions={<>
          <Button asChild size="sm" variant="outline" className="h-8 text-xs"><Link to="/hr/payroll"><FileText className="mr-1 h-3.5 w-3.5" />{tr("hr:hr_dashboard.tous_les_cycles")}</Link></Button>
          <Button asChild size="sm" variant="outline" className="h-8 text-xs"><Link to="/hr/reporting"><BarChart3 className="mr-1 h-3.5 w-3.5" />{tr("hr:hr_dashboard.rapports")}</Link></Button>
        </>} />

        {kpis.isError && (
          <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs flex-wrap">
            <span className="text-destructive">{tr("hr:hr_dashboard.certaines_donnees_rh_paie_n_ont")}</span>
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void kpis.refetch()}>{tr("hr:hr_dashboard.reessayer")}</Button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-4">
          <HrKpiCard testId="hr-kpi-effectif" icon={Users} label={tr("hr:hr_dashboard.effectif_actif")} value={kpis.isError ? "—" : fmt(kpis.activeEmployees)} hint={!kpis.isError && contracts ? contracts : undefined} />
          <HrKpiCard testId="hr-kpi-masse" icon={Wallet} label={tr("hr:hr_dashboard.masse_salariale_mensuellev", { v: kpis.currency ? ` (${kpis.currency})` : "" })}
            value={kpis.isError ? unavailable : hasMixedCurrency || !kpis.currency ? tr("hr:hr_dashboard.devises_a_verifier") : maskAmount(perms, monthlyMass)}
            hint={tr("hr:hr_dashboard.salaires_de_base_des_actifs")} />
          <HrKpiCard testId="hr-kpi-derniere-paie" icon={Banknote} label={tr("hr:hr_dashboard.derniere_paie_nette")}
            value={kpis.isError ? unavailable : trend === null ? tr("hr:hr_dashboard.non_comparable") : lastPoint ? maskAmount(perms, lastPoint.net) : "—"}
            hint={lastPoint ? <span className="inline-flex flex-wrap items-center gap-1">{monthLabel(lastPoint.period)}{canViewAmounts && <TrendBadge change={percentChange(lastPoint.net, prevPoint?.net)} against={prevPoint ? monthLabel(prevPoint.period) : undefined} />}</span> : tr("hr:hr_dashboard.aucun_cycle_comptabilise")} />
          <HrKpiCard testId="hr-kpi-exercice" icon={CalendarClock} label={tr("hr:hr_dashboard.masse_salariale_exercicev", { v: kpis.currency ? ` (${kpis.currency})` : "" })}
            value={kpis.isError ? unavailable : kpis.ytdGross == null ? tr("hr:hr_dashboard.non_comparable") : maskAmount(perms, kpis.ytdGross)}
            hint={tr("hr:hr_dashboard.brut_comptabilise_exercice")} />
        </div>

        {alerts.length > 0 && (
          <Card className="border-warning/40 bg-warning/10">
            <CardContent className="py-2 flex items-center gap-2 text-xs flex-wrap">
              <AlertTriangle className="w-3.5 h-3.5 text-warning" />
              {alerts.join(" · ")}
              <Button asChild size="sm" variant="ghost" className="ml-auto h-6 text-[11px]">
                <Link to="/hr/payroll">{tr("hr:hr_dashboard.traiter")}{" "}<ArrowRight className="w-3 h-3 ml-1" /></Link>
              </Button>
            </CardContent>
          </Card>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          <Card className="min-w-0 lg:col-span-2">
            <CardHeader className="py-2"><CardTitle className="text-xs">{tr("hr:hr_dashboard.evolution_paie_comptabilisee")}</CardTitle></CardHeader>
            <CardContent className="h-64" data-testid="hr-trend-chart">
              {kpis.isLoading ? <Skeleton className="h-full w-full" /> : kpis.isError ? chartBox(tr("hr:hr_dashboard.graphique_indisponible_tant_que_toutes_l"))
                : !canViewAmounts ? chartBox(tr("hr:hr_dashboard.les_montants_sont_masques_pour_votre"))
                : trend === null ? chartBox(tr("hr:hr_dashboard.devises_mixtes"))
                : trendData.length === 0 ? chartBox(tr("hr:hr_dashboard.aucun_cycle_comptabilise"))
                : (
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={trendData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} tickFormatter={compactAmount} width={48} />
                    <Tooltip formatter={(v: number) => fmt(v)} />
                    <Legend wrapperStyle={{ fontSize: 10 }} />
                    <Bar isAnimationActive={false} dataKey="gross" name={tr("hr:hr_dashboard.brut")} fill="hsl(var(--chart-1))" radius={[3, 3, 0, 0]} maxBarSize={36} />
                    <Bar isAnimationActive={false} dataKey="net" name={tr("hr:hr_dashboard.net")} fill="hsl(var(--chart-4))" radius={[3, 3, 0, 0]} maxBarSize={36} />
                    <Line type="monotone" isAnimationActive={false} dataKey="employerCost" name={tr("hr:hr_dashboard.cout_employeur")} stroke="hsl(var(--chart-2))" strokeWidth={2} dot={{ r: 3 }} />
                  </ComposedChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>

          <Card className="min-w-0">
            <CardHeader className="py-2"><CardTitle className="text-xs">{tr("hr:hr_dashboard.prochains_cycles")}{!kpis.isError && kpis.upcoming.length > 0 ? ` (${fmt(kpis.upcoming.length)})` : ""}</CardTitle></CardHeader>
            <CardContent className="space-y-1.5">
              {kpis.isError ? (
                <p className="text-[11px] text-destructive">{tr("hr:hr_dashboard.echeances_indisponibles")}</p>
              ) : kpis.upcoming.length === 0 ? (
                <p className="text-[11px] text-muted-foreground">{tr("hr:hr_dashboard.aucun_cycle_planifie")}</p>
              ) : kpis.upcoming.map((r) => (
                <div key={r.id} className="flex items-center justify-between gap-2 border-b pb-1 text-[11px]">
                  <span className="font-mono">{r.period}</span>
                  <Badge variant="outline" className="text-[10px]">{runStatus(r.status)}</Badge>
                  <span className="text-muted-foreground">{dateFr(r.pay_date ?? "")}</span>
                </div>
              ))}
              {trend && trend.length > 0 && (
                <div className="mt-3 border-t pt-2" data-testid="hr-headcount-trend">
                  <p className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{tr("hr:hr_dashboard.effectif_paye")}</p>
                  <div className="flex items-end gap-1">
                    {(() => { const max = Math.max(...trend.map((p) => p.headcount), 1); return trend.map((p) => (
                      <div key={p.period} className="flex min-w-0 flex-1 flex-col items-center gap-0.5" title={`${monthLabel(p.period)} : ${fmt(p.headcount)}`}>
                        <span className="text-[10px] tabular-nums text-muted-foreground">{fmt(p.headcount)}</span>
                        <div className="w-full rounded-sm bg-primary/70" style={{ height: `${Math.max(4, (p.headcount / max) * 40)}px` }} />
                        <span className="truncate text-[9px] text-muted-foreground">{p.period.slice(5)}/{p.period.slice(2, 4)}</span>
                      </div>
                    )); })()}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <Card className="min-w-0">
          <CardHeader className="py-2"><CardTitle className="text-xs">{tr("hr:hr_dashboard.masse_salariale_par_departement")}</CardTitle></CardHeader>
          <CardContent data-testid="hr-dept-chart" style={{ height: Math.max(160, byDept.length * 34 + 40) }}>
            {isLoading || kpis.isLoading ? <Skeleton className="h-full w-full" /> : kpis.isError ? chartBox(tr("hr:hr_dashboard.graphique_indisponible_tant_que_toutes_l"))
              : !canViewAmounts ? chartBox(tr("hr:hr_dashboard.les_montants_sont_masques_pour_votre"))
              : hasMixedCurrency ? chartBox(tr("hr:hr_dashboard.les_salaries_actifs_ne_partagent_pas"))
              : byDept.length === 0 ? chartBox(tr("hr:hr_dashboard.aucun_salarie_actif"))
              : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={byDept} layout="vertical" margin={{ top: 0, right: 16, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                  <XAxis type="number" tick={{ fontSize: 10 }} tickFormatter={compactAmount} />
                  <YAxis type="category" dataKey="dept" tick={{ fontSize: 10 }} width={130} />
                  <Tooltip formatter={(v: number) => fmt(v)} labelFormatter={(d: string) => { const row = byDept.find((x) => x.dept === d); return row ? `${d} · ${fmt(row.count)} ${tr("hr:hr_dashboard.salaries")}` : d; }} />
                  <Bar isAnimationActive={false} dataKey="mass" name={tr("hr:hr_dashboard.salaires_de_base")} fill="hsl(var(--chart-1))" radius={[0, 3, 3, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>
    </PageShell>
  );
}
