import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { GlTransferPanel } from "@/components/GlTransferPanel";
import { ModulePostingSettings } from "@/components/AccountSets";
import { ApprovalThresholdsEditor } from "@/components/ApprovalThresholdsEditor";
import { ExpenseRolesPanel } from "@/components/ExpenseRolesPanel";
import { ExpenseLedgerSettings } from "@/components/ExpenseLedgerPanels";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Loader2 } from "lucide-react";

import { useMyAccess } from "@/hooks/use-my-access";
import { useExpenseSettings, useSaveExpenseSettings } from "@/hooks/use-expenses";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";

/*
 * Notes de frais → Paramètres : règles (justificatif, plafond par note, délai de soumission ; vide =
 * désactivé), niveaux d'approbation, comptabilisation (rôle « notes de frais à rembourser » ; les
 * comptes de charge sont sur les catégories) et rôles.
 */
// Onglets : identifiant et clé du libellé, traduite au rendu (jamais au chargement du module).
const tabs = [["rules", "expenses:settings.tab_rules"], ["approval", "expenses:settings.tab_approval"], ["posting", "expenses:settings.tab_posting"], ["ledger", "expenses:ledger.tab_ledger"], ["roles", "expenses:settings.tab_roles"]] as const;

function Rules() {
  useTranslation("expenses");
  const q = useExpenseSettings();
  const save = useSaveExpenseSettings();
  const { data: access } = useMyAccess();
  const can = (access?.permissions ?? []).includes("expenses.settings");
  const [f, setF] = useState<{ receipt: string; max: string; late: string } | null>(null);
  useEffect(() => {
    if (q.data && !f) setF({ receipt: q.data.receipt_required_above?.toString() ?? "", max: q.data.max_report_amount?.toString() ?? "", late: q.data.late_submission_days?.toString() ?? "" });
  }, [q.data, f]);
  if (!f) return <div className="p-6"><Loader2 className="w-4 h-4 animate-spin" /></div>;
  const n = (s: string) => (s.trim() === "" ? null : Number(s.replace(/\s/g, "").replace(",", ".")));
  return (
    <section className="bg-card border border-border rounded-lg p-5 space-y-4 max-w-2xl" data-testid="expense-rules">
      <p className="text-xs text-muted-foreground">{tr("expenses:settings.rules_intro")}</p>
      <div className="grid sm:grid-cols-3 gap-4">
        <div className="space-y-1"><label htmlFor="exp-receipt" className="text-xs font-medium">{tr("expenses:settings.receipt_from")}</label>
          <Input id="exp-receipt" inputMode="decimal" className="h-8 text-xs" disabled={!can} value={f.receipt} placeholder={tr("expenses:settings.receipt_placeholder")} onChange={(e) => setF({ ...f, receipt: e.target.value })} /></div>
        <div className="space-y-1"><label htmlFor="exp-max" className="text-xs font-medium">{tr("expenses:settings.max_per_report")}</label>
          <Input id="exp-max" inputMode="decimal" className="h-8 text-xs" disabled={!can} value={f.max} placeholder={tr("expenses:shared.empty_none")} onChange={(e) => setF({ ...f, max: e.target.value })} /></div>
        <div className="space-y-1"><label htmlFor="exp-late" className="text-xs font-medium">{tr("expenses:settings.late_days")}</label>
          <Input id="exp-late" type="number" min={1} max={365} className="h-8 text-xs" disabled={!can} value={f.late} placeholder={tr("expenses:shared.empty_none")} onChange={(e) => setF({ ...f, late: e.target.value })} /></div>
      </div>
      <p className="text-[11px] text-muted-foreground">{tr("expenses:settings.category_priority")}</p>
      {can ? <Button size="sm" disabled={save.isPending} onClick={() => save.mutate({ receipt_required_above: n(f.receipt), max_report_amount: n(f.max), late_submission_days: n(f.late) })}>{tr("expenses:shared.save")}</Button>
        : <p className="text-[11px] text-muted-foreground">{tr("expenses:settings.readonly")}</p>}
    </section>
  );
}

export default function ExpenseSettings() {
  useTranslation("expenses");
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab");
  const tab = tabs.some(([k]) => k === asked) ? asked! : "rules";
  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("expenses:shared.purchases") }, { label: tr("expenses:shared.module"), href: "/expenses" }, { label: tr("expenses:settings.breadcrumb") }]} />
      <GuidanceBanner title={tr("expenses:settings.guidance_title")} description={tr("expenses:settings.guidance_desc")} />
      <PageHeader title={tr("expenses:settings.title")} />
      <Tabs value={tab} onValueChange={(value) => setParams((p) => { p.set("tab", value as typeof tab); return p; }, { replace: true })}>
        <TabsList aria-label={tr("expenses:settings.guidance_title")} className="mb-3">
        {tabs.map(([k, l]) => (
          <TabsTrigger key={k} value={k} className="gap-1.5">{tr(l)}</TabsTrigger>
        ))}
      </TabsList>
        <TabsContent value={tab}>
      {tab === "rules" && <Rules />}
      {tab === "approval" && <ApprovalThresholdsEditor kind="expense" />}
      {tab === "posting" && <div className="flex flex-col gap-4"><ModulePostingSettings modules={["EXP"]} extra={
        <p className="text-xs text-muted-foreground">{tr("expenses:settings.posting_note")}</p>} /><GlTransferPanel module="EXPENSES" /></div>}
      {tab === "ledger" && <ExpenseLedgerSettings />}
      {tab === "roles" && <div className="max-w-4xl"><ExpenseRolesPanel /></div>}
      </TabsContent>
      </Tabs>
    </PageShell>
  );
}
