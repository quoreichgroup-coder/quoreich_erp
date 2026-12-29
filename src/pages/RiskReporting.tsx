import { useTranslation } from "react-i18next";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { ExportButtons } from "@/components/ExportButtons";
import { Loader2 } from "lucide-react";
import { useGrcPerms, useRisks, useRiskSettings } from "@/hooks/use-grc";
import { netScore, RISK_LEVEL, RISK_STATUS, riskLevel, TREATMENT, type RiskLevel } from "@/lib/grc";

/* Risques → Rapports : registre complet exportable, répartition par catégorie et par criticité. */
export default function RiskReporting() {
  const { t } = useTranslation("grc");
  const perms = useGrcPerms();
  const { data: risks = [], isLoading } = useRisks();
  const { data: s } = useRiskSettings();
  const rows = risks.map((r) => ({ code: r.risk_code, intitule: r.title, categorie: r.category, responsable: r.owner ?? "", probabilite: r.likelihood, impact: r.impact,
    inherent: r.risk_score, residuel: r.residual_score ?? "", criticite: s ? RISK_LEVEL[riskLevel(netScore(r), s) ?? "low"][1] : "", statut: RISK_STATUS[r.status][1],
    traitement: r.treatment ? TREATMENT[r.treatment] : "", revue: r.review_date ?? "", plan: r.mitigation_plan ?? "" }));
  const open = risks.filter((r) => r.status !== "closed");
  const cats = [...new Set(open.map((r) => r.category))].sort();
  const levels: RiskLevel[] = ["critical", "high", "medium", "low"];
  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("shared.governance") }, { label: t("shared.risks"), href: "/risk" }, { label: t("shared.reports") }]} />
      <GuidanceBanner title={t("risk_reports.guidance_title")} description={t("risk_reports.guidance")} />
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{t("risk_reports.title")}</span>} />
        {perms.risksExport && <ExportButtons label={t("risk_reports.export")} rows={rows} filename="registre-des-risques"
          columns={[{ key: "code", header: t("shared.code") }, { key: "intitule", header: t("shared.title") }, { key: "categorie", header: t("shared.category") }, { key: "responsable", header: t("shared.owner") },
            { key: "probabilite", header: t("shared.likelihood") }, { key: "impact", header: t("shared.impact") }, { key: "inherent", header: t("risk_reports.inherent_score") }, { key: "residuel", header: t("risk_reports.residual_score") },
            { key: "criticite", header: t("risk_reports.severity") }, { key: "statut", header: t("shared.status") }, { key: "traitement", header: t("risk.treatment") }, { key: "revue", header: t("risk.next_review") },
            { key: "plan", header: t("risk.plan") }]} />}
      </div>
      {isLoading || !s ? <div className="flex justify-center py-12"><Loader2 className="w-5 h-5 animate-spin" /></div> : (
        <div className="card-elevated overflow-x-auto">
          <Table aria-label={t("risk_reports.breakdown")} className="w-full text-xs" data-testid="risk-report">
            <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{t("shared.category")}</th>{levels.map((l) => <th key={l} className="text-right">{RISK_LEVEL[l][1]}</th>)}<th className="text-right pr-3">{t("shared.total")}</th></tr></thead>
            <tbody>
              {cats.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">{t("risk_dashboard.none_open")}</td></tr>}
              {cats.map((c) => {
                const mine = open.filter((r) => r.category === c);
                return (
                  <tr key={c} className="border-t border-border/50"><td className="p-2">{c}</td>
                    {levels.map((l) => <td key={l} className="text-right tabular-nums">{mine.filter((r) => riskLevel(netScore(r), s) === l).length || ""}</td>)}
                    <td className="text-right tabular-nums pr-3 font-medium">{mine.length}</td></tr>
                );
              })}
            </tbody>
          </Table>
        </div>
      )}
    </PageShell>
  );
}
