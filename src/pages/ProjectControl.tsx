import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { Link } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { Loader2 } from "lucide-react";
import { useProjects } from "@/hooks/use-projects";
import { DEFAULT_BUDGET_SETTINGS, useBudgetControlSettings } from "@/hooks/use-budget-control";
import { projectAlerts } from "@/lib/projects";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { localIsoDate } from "@/lib/locale-format";

/*
 * Projets → Contrôle : dépassements de budget (réalisé + engagé), seuil d'alerte atteint (paramètre du
 * contrôle budgétaire de la société), échéances dépassées, projets en cours sans budget.
 */
export default function ProjectControl() {
  useTranslation("projects");
  const { data: projects = [], isLoading } = useProjects();
  const { data: budgetSettings } = useBudgetControlSettings();
  const alertPct = budgetSettings?.alert_threshold_pct ?? DEFAULT_BUDGET_SETTINGS.alert_threshold_pct;
  const today = localIsoDate();
  const alerts = projects.flatMap((p) => projectAlerts(p, today, alertPct).map((a) => ({ p, ...a })));
  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("projects:shared.finance") }, { label: tr("projects:shared.module"), href: "/projects" }, { label: tr("projects:control.breadcrumb") }]} />
      <GuidanceBanner title={tr("projects:control.guidance_title")} description={tr("projects:control.guidance_desc", { pct: alertPct })} />
      <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{tr("projects:control.title")}</span>} />
      {isLoading ? <div className="flex justify-center py-12"><Loader2 className="w-5 h-5 animate-spin" /></div> : (
        <div className="card-elevated overflow-x-auto">
          <Table aria-label={tr("projects:control.aria")} className="w-full text-xs" data-testid="project-alerts">
            <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{tr("projects:shared.project")}</th><th className="text-left">{tr("projects:control.severity")}</th><th className="text-left pr-3">{tr("projects:control.finding")}</th></tr></thead>
            <tbody>
              {alerts.length === 0 && <tr><td colSpan={3} className="p-6 text-center text-muted-foreground">{tr("projects:control.none")}</td></tr>}
              {alerts.map((a, k) => (
                <tr key={k} className="border-t border-border/50" data-testid="project-alert">
                  <td className="p-2"><Link className="text-primary underline" to={`/projects/transactions?project=${a.p.id}`}>{a.p.project_code}</Link> {a.p.name}</td>
                  <td><StatusBadge status={a.level} label={a.level === "error" ? tr("projects:control.overrun") : tr("projects:control.watch")} /></td><td className="pr-3">{a.message}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
    </PageShell>
  );
}
