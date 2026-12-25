import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { Link } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import { useProjects } from "@/hooks/use-projects";
import { PROJECT_STATUS, projectIndicators } from "@/lib/projects";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";

/* Projets → Tableau de bord : portefeuille des projets en cours, consommé contre budget, marge réalisée. */
const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 0 });

export default function ProjectAccounting() {
  useTranslation("projects");
  const { data: projects = [], isLoading } = useProjects();
  const open = projects.filter((p) => ["active", "on_hold", "planned"].includes(p.status));
  const sum = (k: "budget_costs" | "actual_costs" | "committed" | "actual_revenue") => open.reduce((t, p) => t + p[k], 0);
  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("projects:shared.finance") }, { label: tr("projects:shared.module") }]} />
      <GuidanceBanner title={tr("projects:shared.module")} description={tr("projects:dashboard.guidance_desc")} />
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{tr("projects:dashboard.title")}</span>} />
        <Button asChild size="sm"><Link to="/projects/master-data">{tr("projects:dashboard.manage")}</Link></Button>
      </div>
      {isLoading ? <div className="flex justify-center py-12"><Loader2 className="w-5 h-5 animate-spin" /></div> : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3" data-testid="project-kpis">
            {[[tr("projects:dashboard.open_count"), String(open.length)], [tr("projects:shared.budget_costs"), fmt(sum("budget_costs"))], [tr("projects:shared.actual"), fmt(sum("actual_costs"))], [tr("projects:shared.committed"), fmt(sum("committed"))],
              [tr("projects:shared.actual_revenue"), fmt(sum("actual_revenue"))]].map(([l, v]) => (
              <div key={l} className="bg-card border border-border rounded-lg p-3"><div className="text-[10px] uppercase tracking-wider text-muted-foreground">{l}</div><div className="text-lg font-semibold">{v}</div></div>
            ))}
          </div>
          <div className="card-elevated overflow-x-auto">
            <Table aria-label={tr("projects:dashboard.table_aria")} className="w-full text-xs min-w-[40rem]">
              <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{tr("projects:shared.project")}</th><th className="text-left">{tr("projects:shared.status")}</th><th className="text-right">{tr("projects:shared.budget")}</th><th className="text-right">{tr("projects:dashboard.actual_committed")}</th>
                <th className="text-left pl-3 w-48">{tr("projects:dashboard.consumed")}</th><th className="text-right pr-3">{tr("projects:shared.margin")}</th></tr></thead>
              <tbody>
                {open.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">{tr("projects:dashboard.none_open")}</td></tr>}
                {open.map((p) => {
                  const i = projectIndicators(p);
                  return (
                    <tr key={p.id} className="border-t border-border/50">
                      <td className="p-2"><Link className="text-primary underline" to={`/projects/transactions?project=${p.id}`}>{p.project_code}</Link> {p.name}</td>
                      <td><StatusBadge status={PROJECT_STATUS[p.status][0]} label={PROJECT_STATUS[p.status][1]} /></td>
                      <td className="text-right tabular-nums">{fmt(p.budget_costs)}</td><td className="text-right tabular-nums">{fmt(i.consumed)}</td>
                      <td className="pl-3">{i.consumedPct == null ? <span className="text-muted-foreground">{tr("projects:dashboard.no_budget")}</span> : (
                        <div className="flex items-center gap-2"><div className="flex-1 h-1.5 bg-muted rounded-full"><div className={`h-1.5 rounded-full ${i.consumedPct > 100 ? "bg-destructive" : "bg-primary"}`} style={{ width: `${Math.min(100, i.consumedPct)}%` }} /></div>
                          <span className="tabular-nums w-12 text-right">{tr("projects:shared.percent", { value: formatNumber(i.consumedPct, { maximumFractionDigits: 1 }) })}</span></div>)}</td>
                      <td className={`text-right tabular-nums pr-3 ${i.margin < 0 ? "text-destructive" : ""}`}>{fmt(i.margin)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </div>
        </>
      )}
    </PageShell>
  );
}
