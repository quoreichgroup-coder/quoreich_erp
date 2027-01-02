import { localIsoDate } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { Link } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import { HeatMap, Kpis, Score } from "@/components/GrcWidgets";
import { useRiskActions, useRisks, useRiskSettings } from "@/hooks/use-grc";
import { aboveAppetite, heatMap, isOverdue, netScore, outOfScale, RISK_STATUS, riskLevel } from "@/lib/grc";

/* Risques → Tableau de bord : cartes de chaleur inhérente et résiduelle, risques au-delà de l'appétence, revues et actions échues. */
const today = () => localIsoDate();

export default function RiskManagement() {
  const { t } = useTranslation("grc");
  const { data: risks = [], isLoading } = useRisks();
  const { data: actions = [] } = useRiskActions();
  const { data: settings } = useRiskSettings();
  const s = settings!;
  const open = risks.filter((r) => r.status !== "closed");
  const top = [...open].sort((a, b) => netScore(b) - netScore(a)).slice(0, 10);
  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("shared.governance") }, { label: t("shared.risks") }]} />
      <GuidanceBanner title={t("risk_dashboard.guidance_title")} description={t("risk_dashboard.guidance")} />
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{t("risk_dashboard.title")}</span>} />
        <Button asChild size="sm"><Link to="/risk/transactions">{t("risk_dashboard.register")}</Link></Button>
      </div>
      {isLoading || !settings ? <div className="flex justify-center py-12"><Loader2 className="w-5 h-5 animate-spin" /></div> : (
        <>
          <Kpis testId="risk-kpis" items={[
            [t("risk_dashboard.open"), open.length],
            [t("risk_dashboard.critical"), open.filter((r) => riskLevel(netScore(r), s) === "critical").length, true],
            [t("risk_dashboard.above"), s.appetite_score == null ? t("risk_dashboard.not_set") : open.filter((r) => aboveAppetite(r, s)).length, true],
            [t("risk_control.reviews"), open.filter((r) => isOverdue(r.review_date, today())).length],
            [t("risk_control.late"), actions.filter((a) => a.status === "open" && isOverdue(a.due_date, today())).length],
          ]} />
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <HeatMap testId="heatmap-inherent" title={t("risk_dashboard.inherent")} settings={s} matrix={heatMap(risks, s.scale_max, false)} outside={outOfScale(risks, s.scale_max, false)} />
            <HeatMap testId="heatmap-residual" title={t("risk_dashboard.residual")} settings={s} matrix={heatMap(risks, s.scale_max, true)} outside={outOfScale(risks, s.scale_max, true)} />
          </div>
          <div className="card-elevated overflow-x-auto">
            <h2 className="text-xs font-semibold p-2">{t("risk_dashboard.top")}</h2>
            <Table aria-label={t("risk_dashboard.register")} className="w-full text-xs min-w-[40rem]">
              <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{t("shared.code")}</th><th className="text-left">{t("shared.risk")}</th><th className="text-left">{t("shared.category")}</th>
                <th className="text-right">{t("shared.inherent")}</th><th className="text-right">{t("shared.residual")}</th><th className="text-left pl-3">{t("shared.status")}</th><th className="text-left">{t("shared.review")}</th></tr></thead>
              <tbody>
                {top.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">{t("risk_dashboard.none_open")}</td></tr>}
                {top.map((r) => (
                  <tr key={r.id} className="border-t border-border/50">
                    <td className="p-2 font-mono">{r.risk_code}</td><td>{r.title}</td><td>{r.category}</td>
                    <td className="text-right"><Score score={r.risk_score} settings={s} /></td><td className="text-right"><Score score={r.residual_score} settings={s} /></td>
                    <td className="pl-3"><StatusBadge status={RISK_STATUS[r.status][0]} label={RISK_STATUS[r.status][1]} /></td>
                    <td className={isOverdue(r.review_date, today()) ? "text-destructive" : ""}>{r.review_date ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        </>
      )}
    </PageShell>
  );
}
