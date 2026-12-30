import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { ArrowRight, BookOpen, GitBranch, ShieldCheck } from "lucide-react";
import { useWorkflowRules } from "@/hooks/use-workflow-data";

/*
 * Onglets de /settings qui renvoient aux écrans réels (ils montraient des données de démonstration) : le plan
 * comptable, les circuits d'approbation et les journaux d'audit se gèrent là où la base les applique.
 */

function Item({ to, title, text }: { to: string; title: string; text: string }) {
  return (
    <Link to={to} className="flex items-start justify-between gap-3 px-4 py-3 hover:bg-muted/30 border-b border-border/50 last:border-0 flex-wrap gap-3">
      <div>
        <div className="text-sm font-medium text-foreground">{title}</div>
        <div className="text-xs text-muted-foreground">{text}</div>
      </div>
      <ArrowRight className="w-4 h-4 text-primary shrink-0 mt-0.5" />
    </Link>
  );
}

function Card({ icon: Icon, title, intro, children, testId }: { icon: typeof BookOpen; title: string; intro: string; children: React.ReactNode; testId: string }) {
  return (
    <div className="bg-card rounded-lg border border-border overflow-hidden max-w-4xl" data-testid={testId}>
      <div className="px-4 py-3 border-b border-border">
        <h3 className="text-sm font-medium text-foreground flex items-center gap-1.5"><Icon className="w-4 h-4" /> {title}</h3>
        <p className="text-xs text-muted-foreground mt-1">{intro}</p>
      </div>
      {children}
    </div>
  );
}

export function ChartOfAccountsHub() {
  const { t } = useTranslation("platform");
  return (
    <Card icon={BookOpen} title={t("hubs.chart.title")} testId="settings-chart-hub"
      intro={t("hubs.chart.intro")}>
      <Item to="/journal/master-data" title={t("hubs.chart.accounts")} text={t("hubs.chart.accounts_text")} />
      <Item to="/journal/charts" title={t("hubs.chart.frameworks")} text={t("hubs.chart.frameworks_text")} />
      <Item to="/settings?tab=posting" title={t("hubs.chart.posting")} text={t("hubs.chart.posting_text")} />
    </Card>
  );
}

export function ApprovalCircuitsHub() {
  const { t } = useTranslation("platform");
  const { data: rules = [] } = useWorkflowRules();
  return (
    <Card icon={GitBranch} title={t("hubs.approval.title")} testId="settings-workflow-hub"
      intro={t("hubs.approval.intro")}>
      <Item to="/procurement/settings" title={t("hubs.purchasing")} text={t("hubs.approval.purchasing_text")} />
      <Item to="/payables/settings" title={t("hubs.approval.payables")} text={t("hubs.approval.payables_text")} />
      <Item to="/expenses/settings" title={t("hubs.approval.expenses")} text={t("hubs.approval.expenses_text")} />
      <Item to="/budget/settings?tab=approval" title={t("hubs.approval.budget")} text={t("hubs.approval.budget_text")} />
      <Item to="/hr/settings" title={t("hubs.approval.payroll")} text={t("hubs.approval.payroll_text")} />
      {rules.length > 0 && (
        <div className="px-4 py-3 bg-muted/20">
          <div className="text-xs font-medium text-foreground mb-1">{t("hubs.approval.saved_rules", { n: rules.length })}</div>
          <ul className="text-xs text-muted-foreground space-y-0.5">
            {rules.map((r) => <li key={r.id}>{r.name} · {r.module} · {r.is_active ? t("hubs.approval.rule_active") : t("hubs.approval.rule_inactive")}</li>)}
          </ul>
        </div>
      )}
    </Card>
  );
}

export function AuditJournalsHub() {
  const { t } = useTranslation("platform");
  return (
    <Card icon={ShieldCheck} title={t("hubs.audit.title")} testId="settings-audit-hub"
      intro={t("hubs.audit.intro")}>
      <Item to="/journal/control" title={t("hubs.audit.ledger")} text={t("hubs.audit.ledger_text")} />
      <Item to="/settings?tab=roles" title={t("hubs.audit.roles")} text={t("hubs.audit.roles_text")} />
      <Item to="/settings?tab=fiscal" title={t("hubs.audit.fiscal")} text={t("hubs.audit.fiscal_text")} />
      <Item to="/treasury/control" title={t("hubs.audit.treasury")} text={t("hubs.audit.treasury_text")} />
      <Item to="/procurement/control" title={t("hubs.purchasing")} text={t("hubs.audit.purchasing_text")} />
      <Item to="/hr/control" title={t("hubs.audit.hr")} text={t("hubs.audit.hr_text")} />
      <Item to="/compliance" title={t("hubs.audit.compliance")} text={t("hubs.audit.compliance_text")} />
    </Card>
  );
}
