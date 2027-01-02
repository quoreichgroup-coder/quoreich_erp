import { localIsoDate } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import { PageHeader } from "@/components/PageHeader";
import { Table } from "@/components/ui/table";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Loader2 } from "lucide-react";
import { Kpis } from "@/components/GrcWidgets";
import { useRiskActions, useRiskControlLinks, useRisks, useRiskSettings } from "@/hooks/use-grc";
import { aboveAppetite, isOverdue, netScore } from "@/lib/grc";

/* Risques → Contrôle : ce qui demande une décision (au-delà de l'appétence sans traitement, jamais évalués, revues et actions échues, sans contrôle). */
const today = () => localIsoDate();

function Liste({ titre, lignes, testId }: { titre: string; lignes: [string, string, string][]; testId: string }) {
  const { t } = useTranslation("grc");
  return (
    <div className="card-elevated" data-testid={testId}>
      <h2 className="text-xs font-semibold p-2">{titre} ({lignes.length})</h2>
      {lignes.length === 0 ? <p className="text-xs text-muted-foreground px-2 pb-3">{t("shared.nothing")}</p> : (
        <Table aria-label={titre} className="w-full text-xs"><tbody>
          {lignes.map(([a, b, c], i) => <tr key={i} className="border-t border-border/50"><td className="p-2 font-mono w-24">{a}</td><td>{b}</td><td className="text-right pr-3 text-muted-foreground">{c}</td></tr>)}
        </tbody></Table>
      )}
    </div>
  );
}

export default function RiskControl() {
  const { t } = useTranslation("grc");
  const { data: risks = [], isLoading } = useRisks();
  const { data: actions = [] } = useRiskActions();
  const { data: links = [] } = useRiskControlLinks();
  const { data: s } = useRiskSettings();
  if (isLoading || !s) return <PageShell><div className="flex justify-center py-12"><Loader2 className="w-5 h-5 animate-spin" /></div></PageShell>;
  const open = risks.filter((r) => r.status !== "closed");
  const code = new Map(risks.map((r) => [r.id, r.risk_code]));
  const appetite = open.filter((r) => aboveAppetite(r, s) && r.status !== "treating");
  const never = open.filter((r) => !r.last_assessed_at);
  const reviews = open.filter((r) => isOverdue(r.review_date, today()));
  const late = actions.filter((a) => a.status === "open" && isOverdue(a.due_date, today()));
  const uncovered = open.filter((r) => r.last_assessed_at && !links.some((l) => l.risk_id === r.id));
  const accepted = risks.filter((r) => r.status === "accepted");
  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("shared.governance") }, { label: t("shared.risks"), href: "/risk" }, { label: t("shared.control_page") }]} />
      <GuidanceBanner title={t("risk_control.guidance_title")} description={t("risk_control.guidance")} />
      <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{t("risk_control.title")}</span>} />
      <Kpis items={[[t("risk_control.kpi_above"), appetite.length, appetite.length > 0], [t("risk_control.never"), never.length], [t("risk_control.reviews"), reviews.length, reviews.length > 0],
        [t("risk_control.late"), late.length, late.length > 0], [t("risk_control.kpi_uncovered"), uncovered.length]]} />
      {s.appetite_score == null && <p className="text-xs text-muted-foreground">{t("risk_control.no_appetite")}</p>}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <Liste testId="risk-control-appetite" titre={t("risk_control.list_above")} lignes={appetite.map((r) => [r.risk_code, r.title, t("risk_control.score", { score: netScore(r), appetite: s.appetite_score })])} />
        <Liste testId="risk-control-reviews" titre={t("risk_control.reviews")} lignes={reviews.map((r) => [r.risk_code, r.title, r.review_date ?? ""])} />
        <Liste testId="risk-control-actions" titre={t("risk_control.late")} lignes={late.map((a) => [code.get(a.risk_id) ?? "", a.title, a.due_date ?? ""])} />
        <Liste testId="risk-control-never" titre={t("risk_control.never")} lignes={never.map((r) => [r.risk_code, r.title, r.created_at.slice(0, 10)])} />
        <Liste testId="risk-control-uncovered" titre={t("risk_control.list_uncovered")} lignes={uncovered.map((r) => [r.risk_code, r.title, ""])} />
        <Liste testId="risk-control-accepted" titre={t("risk_control.list_accepted")} lignes={accepted.map((r) => [r.risk_code, r.title, r.status_reason ?? ""])} />
      </div>
    </PageShell>
  );
}
