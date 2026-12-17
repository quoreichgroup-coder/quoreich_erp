import { PageHeader } from "@/components/PageHeader";
import { useMemo } from "react";
import { Link } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Users, Wallet, CalendarClock, AlertTriangle, FileText, ArrowRight } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from "recharts";
import { useEmployees, usePayrollKpis, useMyHrRoles } from "@/hooks/use-hr-data";
import { canDo, maskAmount } from "@/lib/hr-roles";
import { dateFr } from "@/lib/document-pdf";

import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
const fmt = (n: number) => formatNumber(Math.round(n));

export default function HrDashboard() {
  // Charge le catalogue RH (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("hr");
  const perms = useMyHrRoles();
  const canViewAmounts = canDo(perms, "view_sensitive");
  const kpis = usePayrollKpis();
  const { data: employees = [], isLoading } = useEmployees();

  const byDept = useMemo(() => {
    const m = new Map<string, { dept: string; count: number; mass: number }>();
    employees.filter((e) => e.status === "active").forEach((e) => {
      const d = e.department || tr("hr:hr_dashboard.non_assigne");
      const cur = m.get(d) || { dept: d, count: 0, mass: 0 };
      cur.count += 1;
      cur.mass += Number(e.base_salary || 0);
      m.set(d, cur);
    });
    return Array.from(m.values()).sort((a, b) => b.mass - a.mass);
  }, [employees]);

  const monthlyMass = byDept.reduce((s, d) => s + d.mass, 0);
  const hasMixedCurrency = employees.some((e) => e.status === "active" && kpis.currency && e.currency !== kpis.currency);
  const alerts: string[] = [];
  if (!kpis.isError && kpis.upcoming.length > 0) alerts.push(tr("hr:hr_dashboard.length_cycle_s_a_approuver_executer", { length: kpis.upcoming.length }));
  const draftRuns = kpis.runs.filter((r) => r.status === "draft").length;
  if (!kpis.isError && draftRuns > 0) alerts.push(`${draftRuns} cycle(s) brouillon en attente`);

  return (
    <PageShell>
      <div className="space-y-3">
        <Breadcrumb items={[{ label: tr("hr:hr_dashboard.rh_paie"), href: "/hr" }, { label: tr("hr:hr_dashboard.tableau_de_bord") }]} />
        <GuidanceBanner
          title={tr("hr:hr_dashboard.tableau_de_bord_rh_paie")}
          description={tr("hr:hr_dashboard.vue_d_ensemble_effectif_masse_salariale")}
        />
      <PageHeader title={tr("hr:hr_dashboard.rh_paie_tableau_de_bord")} />

        {kpis.isError && (
          <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-xs flex-wrap">
            <span className="text-destructive">{tr("hr:hr_dashboard.certaines_donnees_rh_paie_n_ont")}</span>
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => void kpis.refetch()}>{tr("hr:hr_dashboard.reessayer")}</Button>
          </div>
        )}

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          <KpiCard icon={Users} label={tr("hr:hr_dashboard.effectif_actif")} value={kpis.isError ? "—" : fmt(kpis.activeEmployees)} />
          <KpiCard icon={Wallet} label={tr("hr:hr_dashboard.masse_salariale_mensuellev", { v: kpis.currency ? ` (${kpis.currency})` : "" })} value={kpis.isError ? "Indisponible" : hasMixedCurrency || !kpis.currency ? "Devises à vérifier" : maskAmount(perms, monthlyMass)} />
          <KpiCard icon={Wallet} label={tr("hr:hr_dashboard.masse_salariale_exercicev", { v: kpis.currency ? ` (${kpis.currency})` : "" })} value={kpis.isError ? "Indisponible" : kpis.ytdGross == null ? "Non comparable" : maskAmount(perms, kpis.ytdGross)} />
          <KpiCard icon={CalendarClock} label={tr("hr:hr_dashboard.cycles_a_venir")} value={kpis.isError ? "—" : fmt(kpis.upcoming.length)} />
        </div>

        {alerts.length > 0 && (
          <Card className="border-warning/40 bg-warning/10">
            <CardContent className="py-2 flex items-center gap-2 text-xs flex-wrap">
              <AlertTriangle className="w-3.5 h-3.5 text-warning" />
              {alerts.join(" · ")}
              <Button asChild size="sm" variant="ghost" className="ml-auto h-6 text-[11px]">
                <Link to="/hr/transactions">{tr("hr:hr_dashboard.traiter")}{" "}<ArrowRight className="w-3 h-3 ml-1" /></Link>
              </Button>
            </CardContent>
          </Card>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          <Card className="lg:col-span-2">
            <CardHeader className="py-2"><CardTitle className="text-xs">{tr("hr:hr_dashboard.masse_salariale_par_departement")}</CardTitle></CardHeader>
            <CardContent className="h-64">
              {isLoading || kpis.isLoading ? <Skeleton className="h-full w-full" /> : kpis.isError ? (
                <p className="h-full flex items-center justify-center text-xs text-destructive">{tr("hr:hr_dashboard.graphique_indisponible_tant_que_toutes_l")}</p>
              ) : !canViewAmounts ? (
                <p className="h-full flex items-center justify-center text-xs text-muted-foreground">{tr("hr:hr_dashboard.les_montants_sont_masques_pour_votre")}</p>
              ) : hasMixedCurrency ? (
                <p className="h-full flex items-center justify-center text-xs text-muted-foreground">{tr("hr:hr_dashboard.les_salaries_actifs_ne_partagent_pas")}</p>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={byDept}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="dept" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: number) => fmt(v)} />
                    <Bar dataKey="mass" fill="hsl(var(--chart-1))" />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="py-2"><CardTitle className="text-xs">{tr("hr:hr_dashboard.prochains_cycles")}</CardTitle></CardHeader>
            <CardContent className="space-y-1.5">
              {kpis.isError ? (
                <p className="text-[11px] text-destructive">{tr("hr:hr_dashboard.echeances_indisponibles")}</p>
              ) : kpis.upcoming.length === 0 ? (
                <p className="text-[11px] text-muted-foreground">{tr("hr:hr_dashboard.aucun_cycle_planifie")}</p>
              ) : kpis.upcoming.map((r) => (
                <div key={r.id} className="flex items-center justify-between text-[11px] border-b pb-1">
                  <span className="font-mono">{r.period}</span>
                  <Badge variant="outline" className="text-[10px]">{r.status}</Badge>
                  <span className="text-muted-foreground">{dateFr(r.pay_date ?? "")}</span>
                </div>
              ))}
              <Button asChild size="sm" variant="outline" className="w-full h-7 text-[11px] mt-2">
                <Link to="/hr/payroll"><FileText className="w-3 h-3 mr-1" />{" "}{tr("hr:hr_dashboard.tous_les_cycles")}</Link>
              </Button>
            </CardContent>
          </Card>
        </div>
      </div>
    </PageShell>
  );
}

function KpiCard({ icon: Icon, label, value }: { icon: React.ComponentType<{ className?: string }>; label: string; value: string }) {
  return (
    <Card>
      <CardContent className="py-3">
        <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-muted-foreground">
          <Icon className="w-3 h-3" /> {label}
        </div>
        <div className="text-lg font-semibold mt-1">{value}</div>
      </CardContent>
    </Card>
  );
}
