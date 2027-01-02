import { localIsoDate } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import { PageHeader } from "@/components/PageHeader";
import { Table } from "@/components/ui/table";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Kpis } from "@/components/GrcWidgets";
import { useControls, useIssues } from "@/hooks/use-grc";
import { isOverdue, SEVERITY } from "@/lib/grc";

/* Conformité → Contrôle : contrôles déficients, jamais testés, tests échus, constats en retard ou graves. */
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

export default function ComplianceControl() {
  const { t } = useTranslation("grc");
  const { data: controls = [] } = useControls();
  const { data: issues = [] } = useIssues();
  const active = controls.filter((c) => c.is_active);
  const code = new Map(controls.map((c) => [c.id, c.control_code]));
  const deficient = active.filter((c) => c.status === "deficient" || c.status === "partially_effective");
  const never = active.filter((c) => c.status === "not_tested");
  const due = active.filter((c) => isOverdue(c.next_review_at, today()));
  const open = issues.filter((i) => i.status !== "closed");
  const late = open.filter((i) => isOverdue(i.due_date, today()));
  const grave = open.filter((i) => i.severity === "high" || i.severity === "critical");
  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("shared.governance") }, { label: t("shared.compliance"), href: "/compliance" }, { label: t("shared.control_page") }]} />
      <GuidanceBanner title={t("compliance_control.guidance_title")} description={t("compliance_control.guidance")} />
      <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{t("compliance_control.title")}</span>} />
      <Kpis items={[[t("compliance_control.kpi_deficient"), deficient.length, deficient.length > 0], [t("compliance_control.kpi_never"), never.length], [t("compliance_control.tests_due"), due.length, due.length > 0],
        [t("compliance_control.kpi_late"), late.length, late.length > 0], [t("compliance_control.grave"), grave.length, grave.length > 0]]} />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <Liste testId="cc-deficient" titre={t("compliance_control.list_deficient")} lignes={deficient.map((c) => [c.control_code, c.title, c.last_tested_at?.slice(0, 10) ?? ""])} />
        <Liste testId="cc-due" titre={t("compliance_control.tests_due")} lignes={due.map((c) => [c.control_code, c.title, c.next_review_at ?? ""])} />
        <Liste testId="cc-never" titre={t("compliance_control.list_never")} lignes={never.map((c) => [c.control_code, c.title, ""])} />
        <Liste testId="cc-late" titre={t("compliance_control.list_late")} lignes={late.map((i) => [code.get(i.control_id) ?? "", i.title, i.due_date ?? ""])} />
        <Liste testId="cc-grave" titre={t("compliance_control.grave")} lignes={grave.map((i) => [code.get(i.control_id) ?? "", i.title, SEVERITY[i.severity][1]])} />
      </div>
    </PageShell>
  );
}
