import { PageHeader } from "@/components/PageHeader";
import { Link } from "react-router-dom";
import { ArrowRight, BarChart3 } from "lucide-react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { lazyValue } from "@/i18n/lazy-value";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";

/*
 * Centre de rapports : point d'entrée vers les rapports réels de chaque module (lus dans la base, exportables en
 * Excel / CSV / PDF depuis leur écran). La page affichait auparavant un bilan, un compte de résultat et des rapports
 * planifiés de démonstration.
 */
const GROUPS = lazyValue((): { title: string; reports: { to: string; title: string; text: string }[] }[] => [
  {
    title: tr("pilotage:reports.finance"),
    reports: [
      { to: "/journal/reporting", title: tr("pilotage:reports.gl"), text: tr("pilotage:reports.gl_text") },
      { to: "/treasury/reporting", title: tr("pilotage:shared.treasury"), text: tr("pilotage:reports.treasury_text") },
      { to: "/budget/reporting", title: tr("pilotage:reports.budget"), text: tr("pilotage:reports.budget_text") },
      { to: "/assets/reporting", title: tr("pilotage:reports.assets"), text: tr("pilotage:reports.assets_text") },
      { to: "/cockpit/consolidated", title: tr("pilotage:reports.consolidation"), text: tr("pilotage:reports.consolidation_text") },
    ],
  },
  {
    title: tr("pilotage:reports.sales_group"),
    reports: [
      { to: "/receivables/aging", title: tr("pilotage:reports.aging"), text: tr("pilotage:reports.aging_text") },
      { to: "/receivables/reporting", title: tr("pilotage:reports.receivables"), text: tr("pilotage:reports.receivables_text") },
      { to: "/sales/reporting", title: tr("pilotage:reports.sales"), text: tr("pilotage:reports.sales_text") },
      { to: "/crm/reporting", title: "CRM", text: tr("pilotage:reports.crm_text") },
    ],
  },
  {
    title: tr("pilotage:reports.purchasing_group"),
    reports: [
      { to: "/payables/reporting", title: tr("pilotage:reports.payables"), text: tr("pilotage:reports.payables_text") },
      { to: "/procurement/reporting", title: tr("pilotage:reports.purchasing"), text: tr("pilotage:reports.purchasing_text") },
      { to: "/inventory/reporting", title: tr("pilotage:reports.inventory"), text: tr("pilotage:reports.inventory_text") },
      { to: "/expenses/reporting", title: tr("pilotage:reports.expenses"), text: tr("pilotage:reports.expenses_text") },
    ],
  },
  {
    title: tr("pilotage:reports.governance_group"),
    reports: [
      { to: "/hr/reporting", title: tr("pilotage:reports.hr"), text: tr("pilotage:reports.hr_text") },
      { to: "/projects/reporting", title: tr("pilotage:reports.projects"), text: tr("pilotage:reports.projects_text") },
      { to: "/compliance/reporting", title: tr("pilotage:reports.compliance"), text: tr("pilotage:reports.compliance_text") },
      { to: "/risk/reporting", title: tr("pilotage:reports.risks"), text: tr("pilotage:reports.risks_text") },
    ],
  },
]);

export default function Reports() {
  useTranslation("pilotage");
  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("pilotage:reports.breadcrumb") }, { label: tr("common:palette.reports") }]} />
      <GuidanceBanner message={tr("pilotage:reports.description")} />
      <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2"><BarChart3 className="w-5 h-5" /> {tr("common:palette.reports")}</span>} />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4" data-testid="reports-hub">
        {GROUPS.map((g) => (
          <div key={g.title} className="bg-card rounded-lg border border-border overflow-hidden">
            <div className="px-4 py-3 border-b border-border text-sm font-medium text-foreground">{g.title}</div>
            {g.reports.map((r) => (
              <Link key={r.to} to={r.to} className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-muted/30 border-b border-border/50 last:border-0">
                <div>
                  <div className="text-sm font-medium text-foreground">{r.title}</div>
                  <div className="text-xs text-muted-foreground">{r.text}</div>
                </div>
                <ArrowRight className="w-4 h-4 text-primary shrink-0 mt-0.5" />
              </Link>
            ))}
          </div>
        ))}
      </div>
    </PageShell>
  );
}
