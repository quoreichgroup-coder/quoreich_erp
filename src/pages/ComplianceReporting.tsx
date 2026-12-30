import { useTranslation } from "react-i18next";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { ExportButtons } from "@/components/ExportButtons";
import { useControls, useControlTests, useFrameworks, useGrcPerms, useIssues } from "@/hooks/use-grc";
import { CONTROL_STATUS, FREQUENCY, ISSUE_STATUS, SEVERITY, TEST_RESULT } from "@/lib/grc";

/* Conformité → Rapports : matrice des contrôles, journal des tests et constats, exportables. */
export default function ComplianceReporting() {
  const { t } = useTranslation("grc");
  const perms = useGrcPerms();
  const { data: frameworks = [] } = useFrameworks();
  const { data: controls = [] } = useControls();
  const { data: tests = [] } = useControlTests();
  const { data: issues = [] } = useIssues();
  const fw = new Map(frameworks.map((f) => [f.id, f.name]));
  const ctl = new Map(controls.map((c) => [c.id, c]));
  const matrix = controls.map((c) => ({ referentiel: fw.get(c.framework_id) ?? "", code: c.control_code, controle: c.title, processus: c.category ?? "", responsable: c.owner ?? "",
    frequence: c.frequency ? FREQUENCY[c.frequency] : t("frequency.one_off"), etat: c.is_active ? CONTROL_STATUS[c.status][1] : t("shared.inactive_control"), dernier_test: c.last_tested_at?.slice(0, 10) ?? "",
    echeance: c.next_review_at ?? "", constats_ouverts: issues.filter((i) => i.control_id === c.id && i.status !== "closed").length }));
  const testRows = tests.map((x) => ({ date: x.test_date, code: ctl.get(x.control_id)?.control_code ?? "", controle: ctl.get(x.control_id)?.title ?? "", testeur: x.tester,
    resultat: TEST_RESULT[x.result][1], anomalies: x.findings, constatations: x.notes ?? "" }));
  const issueRows = issues.map((i) => ({ constat: i.title, code: ctl.get(i.control_id)?.control_code ?? "", gravite: SEVERITY[i.severity][1], responsable: i.owner ?? "",
    echeance: i.due_date ?? "", etat: ISSUE_STATUS[i.status][1], remediation: i.closure_notes ?? "", cloture: i.closed_at?.slice(0, 10) ?? "" }));
  const cols = (headers: Record<string, string>) => Object.keys(headers).map((key) => ({ key, header: headers[key] }));
  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("shared.governance") }, { label: t("shared.compliance"), href: "/compliance" }, { label: t("shared.reports") }]} />
      <GuidanceBanner title={t("compliance_reports.guidance_title")} description={t("compliance_reports.guidance")} />
      <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{t("compliance_reports.title")}</span>} />
      {!perms.complianceExport && <p className="text-xs text-muted-foreground">{t("compliance_reports.right_required")}</p>}
      {perms.complianceExport && (
        <div className="grid gap-3 md:grid-cols-3">
          {([[t("compliance_reports.matrix"), matrix, "matrice-des-controles", { referentiel: t("compliance.framework"), code: t("shared.code"), controle: t("shared.control_page"), processus: t("compliance.process"), responsable: t("shared.owner"),
              frequence: t("compliance.frequency"), etat: t("shared.state"), dernier_test: t("compliance.last_test"), echeance: t("shared.due"), constats_ouverts: t("compliance.open_findings") }],
            [t("compliance_reports.tests"), testRows, "journal-des-tests", { date: t("shared.date"), code: t("shared.code"), controle: t("shared.control_page"), testeur: t("compliance.tester"), resultat: t("compliance.result"), anomalies: t("compliance.anomalies"), constatations: t("compliance.observations") }],
            [t("compliance.findings"), issueRows, "constats-de-conformite", { constat: t("compliance.finding"), code: t("shared.control_page"), gravite: t("compliance.severity"), responsable: t("shared.owner"), echeance: t("shared.due"), etat: t("shared.state"),
              remediation: t("compliance_reports.remediation"), cloture: t("compliance_reports.closed_on") }]] as const).map(([title, rows, file, headers]) => (
            <div key={file} className="bg-card border border-border rounded-lg p-3 space-y-2">
              <h2 className="text-sm font-semibold">{title}</h2>
              <p className="text-xs text-muted-foreground">{t("shared.lines", { count: rows.length })}</p>
              <ExportButtons label={title} rows={rows as unknown as Record<string, unknown>[]} filename={file} columns={cols(headers as Record<string, string>)} />
            </div>
          ))}
        </div>
      )}
      <div className="card-elevated overflow-x-auto">
        <Table aria-label={t("compliance_reports.matrix_table")} className="w-full text-xs min-w-[40rem]" data-testid="compliance-matrix">
          <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{t("compliance.framework")}</th><th className="text-left">{t("shared.code")}</th><th className="text-left">{t("shared.control_page")}</th><th className="text-left">{t("shared.state")}</th>
            <th className="text-left">{t("compliance.last_test")}</th><th className="text-left">{t("shared.due")}</th><th className="text-right pr-3">{t("compliance.open_findings")}</th></tr></thead>
          <tbody>
            {matrix.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">{t("compliance.no_control")}</td></tr>}
            {matrix.map((m) => <tr key={`${m.referentiel}-${m.code}`} className="border-t border-border/50"><td className="p-2">{m.referentiel}</td><td className="font-mono">{m.code}</td><td>{m.controle}</td>
              <td>{m.etat}</td><td>{m.dernier_test || "—"}</td><td>{m.echeance || "—"}</td><td className="text-right pr-3 tabular-nums">{m.constats_ouverts || ""}</td></tr>)}
          </tbody>
        </Table>
      </div>
    </PageShell>
  );
}
