import { localIsoDate } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loader2 } from "lucide-react";
import { useControls, useControlTests, useFrameworks, useGrcPerms, useIssues, useRecordTest, useUpdateIssue, type Control, type Issue } from "@/hooks/use-grc";
import { CONTROL_STATUS, FREQUENCY, isOverdue, ISSUE_STATUS, SEVERITY, TEST_RESULT, type RiskLevel, type TestResult } from "@/lib/grc";

/* Conformité → Transactions : contrôles à tester (enregistrer un test), journal des tests, constats et leur remédiation. */
const today = () => localIsoDate();
const sel = "h-8 rounded-md border border-input bg-background px-2 text-xs";

function TestDialog({ control, onClose }: { control: Control; onClose: () => void }) {
  const { t } = useTranslation("grc");
  const record = useRecordTest();
  const [f, setF] = useState({ date: today(), result: "pass" as TestResult, findings: "0", notes: "", issue: true, issue_title: "", severity: "medium" as RiskLevel, due: "", owner: "" });
  const failing = f.result === "partial" || f.result === "fail";
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle className="text-sm">{t("compliance_tx.test_title", { code: control.control_code })}</DialogTitle>
          <DialogDescription className="text-xs">{control.title}{control.test_procedure ? ` — ${t("compliance_tx.procedure_is", { value: control.test_procedure })}` : ""}</DialogDescription></DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1"><label htmlFor="t-date" className="text-xs font-medium">{t("compliance_tx.test_date")}</label>
            <Input id="t-date" type="date" max={today()} className="h-8 text-xs" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
          <div className="space-y-1"><label htmlFor="t-result" className="text-xs font-medium">{t("compliance.result")}</label>
            <select id="t-result" className={`${sel} w-full`} value={f.result} onChange={(e) => setF({ ...f, result: e.target.value as TestResult })}>
              {(Object.keys(TEST_RESULT) as TestResult[]).map((r) => <option key={r} value={r}>{TEST_RESULT[r][1]}</option>)}</select></div>
          <div className="space-y-1"><label htmlFor="t-findings" className="text-xs font-medium">{t("compliance_tx.anomalies")}</label>
            <Input id="t-findings" inputMode="numeric" className="h-8 text-xs" value={f.findings} onChange={(e) => setF({ ...f, findings: e.target.value })} /></div>
          <div className="space-y-1 col-span-1 sm:col-span-2"><label htmlFor="t-notes" className="text-xs font-medium">{t("compliance.observations")}{failing ? " *" : ""}</label>
            <Input id="t-notes" className="h-8 text-xs" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></div>
          {failing && <>
            <label className="col-span-1 sm:col-span-2 flex items-center gap-2 text-xs min-h-11"><input type="checkbox" checked={f.issue} onChange={(e) => setF({ ...f, issue: e.target.checked })} /> {t("compliance_tx.open_finding")}</label>
            {f.issue && <>
              <div className="space-y-1 col-span-1 sm:col-span-2"><label htmlFor="t-issue" className="text-xs font-medium">{t("compliance_tx.finding_title")}</label>
                <Input id="t-issue" className="h-8 text-xs" value={f.issue_title} onChange={(e) => setF({ ...f, issue_title: e.target.value })} /></div>
              <div className="space-y-1"><label htmlFor="t-sev" className="text-xs font-medium">{t("compliance.severity")}</label>
                <select id="t-sev" className={`${sel} w-full`} value={f.severity} onChange={(e) => setF({ ...f, severity: e.target.value as RiskLevel })}>
                  {(["low", "medium", "high", "critical"] as RiskLevel[]).map((s) => <option key={s} value={s}>{SEVERITY[s][1]}</option>)}</select></div>
              <div className="space-y-1"><label htmlFor="t-due" className="text-xs font-medium">{t("compliance_tx.remediation_due")}</label>
                <Input id="t-due" type="date" className="h-8 text-xs" value={f.due} onChange={(e) => setF({ ...f, due: e.target.value })} /></div>
              <div className="space-y-1 col-span-1 sm:col-span-2"><label htmlFor="t-owner" className="text-xs font-medium">{t("compliance_tx.remediation_owner")}</label>
                <Input id="t-owner" className="h-8 text-xs" value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} /></div>
            </>}
          </>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>{t("common:actions.cancel")}</Button>
          <Button size="sm" disabled={record.isPending || (failing && !f.notes.trim()) || (failing && f.issue && !f.issue_title.trim())}
            onClick={() => record.mutate({ control: control.id, date: f.date, result: f.result, findings: Number(f.findings) || 0, notes: f.notes,
              ...(failing && f.issue ? { issue_title: f.issue_title, issue_severity: f.severity, issue_due: f.due, issue_owner: f.owner } : {}) }, { onSuccess: onClose })}>{t("compliance_tx.save_test")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function IssueDialog({ issue, control, onClose }: { issue: Issue; control?: Control; onClose: () => void }) {
  const { t } = useTranslation("grc");
  const perms = useGrcPerms();
  const update = useUpdateIssue();
  const [notes, setNotes] = useState(issue.closure_notes ?? "");
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle className="text-sm">{t("compliance_tx.finding_dialog", { title: issue.title })}</DialogTitle>
          <DialogDescription className="text-xs">{t("compliance_tx.finding_control", { code: control?.control_code ?? "", severity: SEVERITY[issue.severity][1] })} · {ISSUE_STATUS[issue.status][1]}
            {issue.due_date ? ` · ${t("compliance_tx.due_is", { date: issue.due_date })}` : ""}</DialogDescription></DialogHeader>
        {issue.description && <p className="text-xs">{issue.description}</p>}
        {issue.status === "closed" ? <p className="text-xs">{t("compliance_tx.remediated", { notes: issue.closure_notes ?? "", date: issue.closed_at?.slice(0, 10) ?? "" })}</p> : (
          <div className="space-y-1"><label htmlFor="i-notes" className="text-xs font-medium">{t("compliance_tx.measures")}</label>
            <Input id="i-notes" className="h-8 text-xs" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        )}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>{t("shared.close")}</Button>
          {issue.status === "open" && (perms.complianceManage || perms.complianceTest) &&
            <Button variant="outline" size="sm" disabled={update.isPending} onClick={() => update.mutate({ issue: issue.id, status: "in_progress", notes }, { onSuccess: onClose })}>{t("compliance_tx.start")}</Button>}
          {issue.status !== "closed" && perms.complianceClose &&
            <Button size="sm" disabled={!notes.trim() || update.isPending} onClick={() => update.mutate({ issue: issue.id, status: "closed", notes }, { onSuccess: onClose })}>{t("compliance_tx.close_finding")}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function ComplianceTransactions() {
  const { t } = useTranslation("grc");
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") ?? "controls") as "controls" | "tests" | "issues";
  const perms = useGrcPerms();
  const { data: frameworks = [] } = useFrameworks();
  const { data: controls = [], isLoading } = useControls();
  const { data: tests = [] } = useControlTests();
  const { data: issues = [] } = useIssues();
  const [testing, setTesting] = useState<Control | null>(null);
  const [issue, setIssue] = useState<Issue | null>(null);
  const fw = new Map(frameworks.map((f) => [f.id, f.name]));
  const ctl = new Map(controls.map((c) => [c.id, c]));
  const active = controls.filter((c) => c.is_active).sort((a, b) => (a.next_review_at ?? "0000") < (b.next_review_at ?? "0000") ? -1 : 1);
  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("shared.governance") }, { label: t("shared.compliance"), href: "/compliance" }, { label: t("shared.transactions") }]} />
      <GuidanceBanner title={t("compliance_dashboard.tests_findings")} description={t("compliance_tx.guidance")} />
      <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{t("compliance_tx.title")}</span>} />
      <Tabs value={tab} onValueChange={(value) => setParams({ tab: value as typeof tab })}>
        <TabsList aria-label={t("compliance_tx.tabs")} className="mb-3">
        {([["controls", t("compliance_tx.tab_controls", { n: active.length })], ["tests", t("compliance_tx.tab_tests", { n: tests.length })], ["issues", t("compliance_tx.tab_findings", { n: issues.filter((i) => i.status !== "closed").length })]] as const).map(([k, l]) => (
          <TabsTrigger key={k} value={k} className="gap-1.5">{l}</TabsTrigger>
        ))}
      </TabsList>
        <TabsContent value={tab}>
      {isLoading ? <div className="flex justify-center py-12"><Loader2 className="w-5 h-5 animate-spin" /></div> : (
        <div className="card-elevated overflow-x-auto">
          {tab === "controls" && (
            <Table aria-label={t("compliance_tx.controls_table")} className="w-full text-xs min-w-[40rem]">
              <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{t("shared.code")}</th><th className="text-left">{t("shared.control_page")}</th><th className="text-left">{t("compliance.framework")}</th><th className="text-left">{t("compliance.frequency")}</th>
                <th className="text-left">{t("shared.state")}</th><th className="text-left">{t("compliance.last_test")}</th><th className="text-left">{t("shared.due")}</th><th /></tr></thead>
              <tbody>
                {active.length === 0 && <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">{t("compliance_tx.no_control")}</td></tr>}
                {active.map((c) => (
                  <tr key={c.id} className="border-t border-border/50" data-testid="control-row">
                    <td className="p-2 font-mono">{c.control_code}</td><td>{c.title}</td><td>{fw.get(c.framework_id)}</td><td>{c.frequency ? FREQUENCY[c.frequency] : "—"}</td>
                    <td><StatusBadge status={CONTROL_STATUS[c.status][0]} label={CONTROL_STATUS[c.status][1]} /></td><td>{c.last_tested_at?.slice(0, 10) ?? "—"}</td>
                    <td className={isOverdue(c.next_review_at, today()) ? "text-destructive" : ""}>{c.next_review_at ?? "—"}</td>
                    <td className="text-right pr-2">{perms.complianceTest && <Button size="sm" variant="outline" className="h-6 text-[10px]" onClick={() => setTesting(c)}>{t("compliance_tx.record_test")}</Button>}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {tab === "tests" && (
            <Table aria-label={t("compliance_tx.tests_table")} className="w-full text-xs min-w-[40rem]">
              <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{t("shared.date")}</th><th className="text-left">{t("shared.control_page")}</th><th className="text-left">{t("compliance.tester")}</th><th className="text-left">{t("compliance.result")}</th>
                <th className="text-right">{t("compliance.anomalies")}</th><th className="text-left pl-3">{t("compliance.observations")}</th></tr></thead>
              <tbody>
                {tests.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">{t("compliance_tx.no_test")}</td></tr>}
                {tests.map((t) => (
                  <tr key={t.id} className="border-t border-border/50" data-testid="test-row">
                    <td className="p-2">{t.test_date}</td><td><span className="font-mono">{ctl.get(t.control_id)?.control_code}</span> {ctl.get(t.control_id)?.title}</td><td>{t.tester || "—"}</td>
                    <td><StatusBadge status={TEST_RESULT[t.result][0]} label={TEST_RESULT[t.result][1]} /></td><td className="text-right tabular-nums">{t.findings}</td><td className="pl-3">{t.notes ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          {tab === "issues" && (
            <Table aria-label={t("compliance_tx.findings_table")} className="w-full text-xs min-w-[40rem]">
              <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{t("compliance.finding")}</th><th className="text-left">{t("shared.control_page")}</th><th className="text-left">{t("compliance.severity")}</th><th className="text-left">{t("shared.owner")}</th>
                <th className="text-left">{t("shared.due")}</th><th className="text-left">{t("shared.state")}</th></tr></thead>
              <tbody>
                {issues.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">{t("compliance_tx.no_finding")}</td></tr>}
                {issues.map((i) => (
                  <tr key={i.id} className="border-t border-border/50 hover:bg-muted/30 cursor-pointer" data-testid="issue-row" onClick={() => setIssue(i)}>
                    <td className="p-2"><Button type="button" variant="link" size="sm" className="h-auto justify-start whitespace-normal p-0 text-left" onClick={(event) => { event.stopPropagation(); setIssue(i); }}>{i.title}</Button></td><td className="font-mono">{ctl.get(i.control_id)?.control_code}</td>
                    <td><StatusBadge status={SEVERITY[i.severity][0]} label={SEVERITY[i.severity][1]} /></td><td>{i.owner ?? "—"}</td>
                    <td className={i.status !== "closed" && isOverdue(i.due_date, today()) ? "text-destructive" : ""}>{i.due_date ?? "—"}</td>
                    <td><StatusBadge status={ISSUE_STATUS[i.status][0]} label={ISSUE_STATUS[i.status][1]} /></td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </div>
      )}
      {testing && <TestDialog control={testing} onClose={() => setTesting(null)} />}
      {issue && <IssueDialog issue={issue} control={ctl.get(issue.control_id)} onClose={() => setIssue(null)} />}
      </TabsContent>
      </Tabs>
    </PageShell>
  );
}
