import { useTranslation } from "react-i18next";
import { StatementRulesPanel } from "@/components/StatementRulesPanel";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import { useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Settings, Building2, Bell, Globe, ShieldCheck, BookOpen, Users } from "lucide-react";
import { cn } from "@/lib/utils";
import { GlTransferPanel } from "@/components/GlTransferPanel";
import { PostingAccountsPanel } from "@/components/PostingAccountsPanel";
import { Switch } from "@/components/ui/switch";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTreasuryRequireAccount, useTreasurySettingsRow } from "@/hooks/use-treasury-accounts";
import { TreasuryRolesPanel } from "@/components/TreasuryRolesPanel";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";

const tabs = lazyValue(() => [
  { id: "general", label: tr("treasury:settings.general"), icon: Settings },
  { id: "glposting", label: tr("treasury:settings.posting"), icon: BookOpen },
  { id: "reconciliation", label: tr("treasury:settings.recon_alerts"), icon: Bell },
  { id: "roles", label: tr("treasury:settings.roles"), icon: Users },
]);

export default function TreasurySettings() {
  useTranslation("treasury");
  const [activeTab, setActiveTab] = useState("general");

  return (
    <PageShell>
      <Breadcrumb items={[
        { label: tr("treasury:common.finance") },
        { label: tr("treasury:common.treasury"), href: "/treasury" },
        { label: tr("treasury:common.settings") },
      ]} />

      <PageHeader title={tr("treasury:settings.title")} />
      <GuidanceBanner title={tr("treasury:settings.title")} description={tr("treasury:settings.help")} />

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)} className="min-w-0 space-y-4">
      <TabsList aria-label={tr("treasury:common.views")} className="flex gap-1 border-b border-border max-w-full overflow-x-auto">
        {tabs.map(t => (
          <TabsTrigger value={t.id} key={t.id}
            className={cn("flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors",
              activeTab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            <t.icon className="w-3.5 h-3.5" />{t.label}
          </TabsTrigger>
        ))}
      </TabsList>

      <TabsContent value="general">{activeTab === "general" && <TreasuryGeneralSettings />}</TabsContent>

      <TabsContent value="glposting">{activeTab === "glposting" && (
        <div className="max-w-3xl space-y-2">
          <p className="text-xs text-muted-foreground">{tr("treasury:settings.posting_help")}</p>
          <PostingAccountsPanel modules={["TRE"]} />
          <GlTransferPanel module="TREASURY" />
        </div>
      )}</TabsContent>

      <TabsContent value="reconciliation">{activeTab === "reconciliation" && <TreasuryReconciliationSettings />}</TabsContent>

      <TabsContent value="roles">{activeTab === "roles" && <TreasuryRolesPanel />}</TabsContent>

      </Tabs>
    </PageShell>
  );
}

/* Paramètres de trésorerie réels (V70) : compte de trésorerie obligatoire sur les règlements. */
function TreasuryGeneralSettings() {
  const { data: access } = useMyAccess();
  const canEdit = (access?.permissions ?? []).includes("treasury.settings");
  const { query, save } = useTreasuryRequireAccount();
  return (
    <section aria-label={tr("treasury:settings.payments")} className="bg-card border border-border rounded-lg p-5 space-y-3 max-w-2xl">
      <h3 className="text-sm font-semibold text-foreground">{tr("treasury:settings.payments")}</h3>
      <label className="flex items-start gap-3 text-xs">
        <Switch aria-label={tr("treasury:settings.required")} checked={!!query.data} disabled={!canEdit || save.isPending || query.isLoading} onCheckedChange={(v) => save.mutate(v)} />
        <span>{tr("treasury:settings.required_label")}
          <span className="block text-muted-foreground">{tr("treasury:settings.required_help")}</span></span>
      </label>
      {!canEdit && <p className="text-[11px] text-muted-foreground">{tr("treasury:settings.read_only")}</p>}
    </section>
  );
}

const BOOLEAN_SETTINGS = new Set(["statement_continuity_check", "auto_apply_statement_rules"]);

/* Rapprochement bancaire et alertes (V70, V71) : réglages enregistrés dans treasury_settings, appliqués par la base. */
function TreasuryReconciliationSettings() {
  const base = useBaseCurrency();
  const { data: access } = useMyAccess();
  const canEdit = (access?.permissions ?? []).includes("treasury.settings");
  const { query, save } = useTreasurySettingsRow();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const row = query.data ?? {};
  const val = (k: string) => draft[k] ?? (row[k] == null ? "" : String(row[k]));
  const fields: { key: string; label: string; help: string }[] = [
    { key: "match_amount_tolerance", label: tr("treasury:settings.tolerance", { currency: base }), help: tr("treasury:settings.tolerance_help") },
    { key: "match_date_window_days", label: tr("treasury:settings.window"), help: tr("treasury:settings.window_help") },
    { key: "unreconciled_alert_days", label: tr("treasury:settings.alert_days"), help: tr("treasury:settings.alert_help") },
    { key: "low_cash_threshold", label: tr("treasury:settings.low_cash", { currency: base }), help: tr("treasury:settings.low_cash_help") },
  ];
  return (
    <>
    <section aria-label={tr("treasury:settings.recon_alerts")} className="bg-card border border-border rounded-lg p-5 space-y-4 max-w-2xl">
      <h3 className="text-sm font-semibold text-foreground">{tr("treasury:settings.recon_alerts")}</h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {fields.map((f) => (
          <div key={f.key} className="space-y-1.5">
            <Label htmlFor={`tre-${f.key}`} className="text-xs">{f.label}</Label>
            <Input id={`tre-${f.key}`} type="number" className="h-9 text-xs" disabled={!canEdit} value={val(f.key)}
              onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))} />
            <p className="text-[10px] text-muted-foreground">{f.help}</p>
          </div>
        ))}
      </div>
      <label className="flex items-start gap-3 text-xs">
        <Switch aria-label={tr("treasury:settings.continuity")} disabled={!canEdit} checked={draft.statement_continuity_check != null ? draft.statement_continuity_check === "true" : row.statement_continuity_check !== false}
          onCheckedChange={(v) => setDraft((d) => ({ ...d, statement_continuity_check: String(v) }))} />
        <span>{tr("treasury:settings.continuity")}<span className="block text-muted-foreground">{tr("treasury:settings.continuity_help")}</span></span>
      </label>
      <label className="flex items-start gap-3 text-xs">
        <Switch aria-label={tr("treasury:settings.auto_post")} disabled={!canEdit}
          checked={draft.auto_apply_statement_rules != null ? draft.auto_apply_statement_rules === "true" : row.auto_apply_statement_rules === true}
          onCheckedChange={(v) => setDraft((d) => ({ ...d, auto_apply_statement_rules: String(v) }))} />
        <span>{tr("treasury:settings.auto_post")}<span className="block text-muted-foreground">{tr("treasury:settings.auto_post_help")}</span></span>
      </label>
      <Button size="sm" className="text-xs" disabled={!canEdit || save.isPending || Object.keys(draft).length === 0}
        onClick={() => save.mutate(Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, BOOLEAN_SETTINGS.has(k) ? v === "true" : v === "" ? null : Number(v)])), { onSuccess: () => setDraft({}) })}>
        {tr("treasury:common.save")}
      </Button>
      {!canEdit && <p className="text-[11px] text-muted-foreground">{tr("treasury:settings.read_only")}</p>}
    </section>
    <StatementRulesPanel canEdit={canEdit} />
    </>
  );
}
