import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { ExportButtons } from "@/components/ExportButtons";
import { StatusBadge } from "@/components/StatusBadge";
import { Loader2 } from "lucide-react";
import { useProjects } from "@/hooks/use-projects";
import { PROJECT_STATUS, projectIndicators } from "@/lib/projects";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";

/* Projets → Rapports : budget, réalisé, engagé, disponible, produits et marges de tous les projets, exportables. */
const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 0 });

export default function ProjectReporting() {
  useTranslation("projects");
  const { data: projects = [], isLoading } = useProjects();
  const rows = projects.map((p) => { const i = projectIndicators(p); return { code: p.project_code, intitule: p.name, client: p.customer?.name ?? "", statut: PROJECT_STATUS[p.status][1],
    budget: p.budget_costs, realise: p.actual_costs, engage: p.committed, actif: p.capitalized ?? 0, disponible: i.available, consomme_pct: i.consumedPct ?? "", produits_budget: p.budget_revenue,
    produits: p.actual_revenue, marge: i.margin, marge_budget: i.budgetMargin, p }; });
  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("projects:shared.finance") }, { label: tr("projects:shared.module"), href: "/projects" }, { label: tr("projects:reporting.breadcrumb") }]} />
      <GuidanceBanner title={tr("projects:reporting.guidance_title")} description={tr("projects:reporting.guidance_desc")} />
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{tr("projects:reporting.title")}</span>} />
        <ExportButtons label={tr("projects:reporting.export")} rows={rows.map(({ p: _p, ...r }) => r)} filename="rapport-projets"
          columns={[{ key: "code", header: tr("projects:shared.code") }, { key: "intitule", header: tr("projects:shared.name") }, { key: "client", header: tr("projects:shared.customer") }, { key: "statut", header: tr("projects:shared.status") },
            { key: "budget", header: tr("projects:reporting.budget_costs_short") }, { key: "realise", header: tr("projects:shared.actual") }, { key: "engage", header: tr("projects:shared.committed") },
            { key: "actif", header: tr("projects:shared.capitalized") }, { key: "disponible", header: tr("projects:shared.available") },
            { key: "consomme_pct", header: tr("projects:reporting.consumed_pct") }, { key: "produits_budget", header: tr("projects:reporting.budget_revenue") }, { key: "produits", header: tr("projects:shared.actual_revenue") },
            { key: "marge", header: tr("projects:shared.margin") }, { key: "marge_budget", header: tr("projects:reporting.budget_margin") }]} />
      </div>
      {isLoading ? <div className="flex justify-center py-12"><Loader2 className="w-5 h-5 animate-spin" /></div> : (
        <div className="card-elevated overflow-x-auto">
          <Table aria-label={tr("projects:reporting.aria")} className="w-full text-xs min-w-[62rem]" data-testid="project-report">
            <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{tr("projects:shared.project")}</th><th className="text-left">{tr("projects:shared.status")}</th><th className="text-right">{tr("projects:shared.budget")}</th><th className="text-right">{tr("projects:shared.actual")}</th>
              <th className="text-right">{tr("projects:shared.committed")}</th><th className="text-right">{tr("projects:shared.capitalized")}</th><th className="text-right">{tr("projects:shared.available")}</th><th className="text-right">{tr("projects:reporting.revenue_short")}</th><th className="text-right">{tr("projects:reporting.margin_short")}</th><th className="text-right pr-3">{tr("projects:reporting.budget_margin")}</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={10} className="p-6 text-center text-muted-foreground">{tr("projects:shared.none")}</td></tr>}
              {rows.map((r) => (
                <tr key={r.code} className="border-t border-border/50" data-testid="project-report-row">
                  <td className="p-2"><span className="font-mono">{r.code}</span> {r.intitule}</td><td><StatusBadge status={PROJECT_STATUS[r.p.status][0]} label={r.statut} /></td>
                  <td className="text-right tabular-nums">{fmt(r.budget)}</td><td className="text-right tabular-nums">{fmt(r.realise)}</td><td className="text-right tabular-nums">{fmt(r.engage)}</td>
                  <td className="text-right tabular-nums" data-testid="project-report-capitalized">{r.actif ? fmt(r.actif) : "—"}</td>
                  <td className={`text-right tabular-nums ${r.disponible < 0 ? "text-destructive" : ""}`}>{fmt(r.disponible)}</td><td className="text-right tabular-nums">{fmt(r.produits)}</td>
                  <td className={`text-right tabular-nums ${r.marge < 0 ? "text-destructive" : ""}`}>{fmt(r.marge)}</td><td className="text-right tabular-nums pr-3">{fmt(r.marge_budget)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </PageShell>
  );
}
