import { useTranslation } from "react-i18next";
import { StatementRulesPanel } from "@/components/StatementRulesPanel";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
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
import { useCounterparts } from "@/hooks/use-treasury-entries";
import { parseDenominations } from "@/lib/treasury-entry";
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
  const [params, setParams] = useSearchParams();
  const activeTab = tabs.find((t) => t.id === params.get("tab"))?.id ?? "general";
  const setActiveTab = (id: string) => setParams((p) => { p.set("tab", id); return p; }, { replace: true });

  return (
    <PageShell>
      <Breadcrumb items={[
        { label: tr("treasury:common.finance") },
        { label: tr("treasury:common.treasury"), href: "/treasury" },
        { label: tr("treasury:common.settings") },
      ]} />

      <PageHeader title={tr("treasury:settings.title")} />
      <GuidanceBanner title={tr("treasury:settings.title")} description={tr("treasury:settings.help")} />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="min-w-0 space-y-4">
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

type Field = { key: string; label: string; help: string };
/** Réglages de treasury_settings, appliqués par la base ; « val » : saisie en cours, sinon valeur enregistrée. */
function useSettingsForm() {
  const { data: access } = useMyAccess();
  const canEdit = (access?.permissions ?? []).includes("treasury.settings");
  const { query, save } = useTreasurySettingsRow();
  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const row = query.data ?? {};
  const val = (k: string) => (k in draft ? draft[k] : row[k]);
  const set = (k: string, v: unknown) => setDraft((d) => ({ ...d, [k]: v }));
  const toggle = ({ key, label, help }: Field, fallback = false) => (
    <label key={key} className="flex items-start gap-3 text-xs">
      <Switch aria-label={label} disabled={!canEdit || query.isLoading} checked={(val(key) ?? fallback) === true} onCheckedChange={(v) => set(key, v)} />
      <span>{label}<span className="block text-muted-foreground">{help}</span></span>
    </label>);
  const submit = (blocked = false) => <>
    <Button size="sm" className="text-xs max-md:min-h-11" disabled={!canEdit || blocked || save.isPending || Object.keys(draft).length === 0} onClick={() => save.mutate(draft, { onSuccess: () => setDraft({}) })}>{tr("treasury:common.save")}</Button>
    {!canEdit && <p className="text-xs text-muted-foreground">{tr("treasury:settings.read_only")}</p>}</>;
  return { canEdit, val, set, toggle, submit };
}

/** Compte général d'un écart : compte de détail qui n'est ni trésorerie, ni client, ni fournisseur. */
function AccountField({ id, label, help, value, onChange, disabled }: { id: string; label: string; help: string; value: string; onChange: (v: string | null) => void; disabled: boolean }) {
  const accounts = useCounterparts();
  return <div className="space-y-1.5"><Label className="text-xs" htmlFor={id}>{label}</Label>
    <select id={id} className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-xs" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{tr("treasury:transactions.choose_gl")}</option>{accounts.map((g) => <option key={g.id} value={g.id}>{g.code} — {g.name}</option>)}</select>
    <p className="text-xs text-muted-foreground">{help}</p></div>;
}

/* Règlements, caisse et clôture (V70, V514, V516, V519). */
function TreasuryGeneralSettings() {
  const { data: access } = useMyAccess();
  const canEdit = (access?.permissions ?? []).includes("treasury.settings");
  const { query, save } = useTreasuryRequireAccount();
  return (
    <div className="max-w-2xl space-y-4">
    <section aria-label={tr("treasury:settings.payments")} className="bg-card border border-border rounded-lg p-5 space-y-3">
      <h3 className="text-sm font-semibold text-foreground">{tr("treasury:settings.payments")}</h3>
      <label className="flex items-start gap-3 text-xs">
        <Switch aria-label={tr("treasury:settings.required")} checked={!!query.data} disabled={!canEdit || save.isPending || query.isLoading} onCheckedChange={(v) => save.mutate(v)} />
        <span>{tr("treasury:settings.required_label")}
          <span className="block text-muted-foreground">{tr("treasury:settings.required_help")}</span></span>
      </label>
      {!canEdit && <p className="text-xs text-muted-foreground">{tr("treasury:settings.read_only")}</p>}
    </section>
    <CashSettings />
    <CloseSettings />
    </div>
  );
}

function CashSettings() {
  const { canEdit, val, set, toggle, submit } = useSettingsForm();
  const [denominations, setDenominations] = useState<string | null>(null);
  const shown = denominations ?? ((val("cash_denominations") as number[] | null) ?? []).join(" ");
  const invalid = shown.trim() !== "" && !parseDenominations(shown);
  return (
    <section aria-label={tr("treasury:settings.cash")} className="bg-card border border-border rounded-lg p-5 space-y-4">
      <h3 className="text-sm font-semibold text-foreground">{tr("treasury:settings.cash")}</h3>
      {toggle({ key: "allow_negative_cash", label: tr("treasury:settings.negative_cash"), help: tr("treasury:settings.negative_cash_help") })}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <AccountField id="tre-shortage" label={tr("treasury:settings.shortage")} help={tr("treasury:settings.shortage_help")} disabled={!canEdit} value={String(val("cash_shortage_account_id") ?? "")} onChange={(v) => set("cash_shortage_account_id", v)} />
        <AccountField id="tre-surplus" label={tr("treasury:settings.surplus")} help={tr("treasury:settings.surplus_help")} disabled={!canEdit} value={String(val("cash_surplus_account_id") ?? "")} onChange={(v) => set("cash_surplus_account_id", v)} />
      </div>
      <div className="space-y-1.5"><Label className="text-xs" htmlFor="tre-denominations">{tr("treasury:settings.denominations")}</Label>
        <Input id="tre-denominations" className="h-9 text-xs" disabled={!canEdit} value={shown} aria-invalid={invalid} onChange={(e) => { setDenominations(e.target.value); const list = parseDenominations(e.target.value); if (list || !e.target.value.trim()) set("cash_denominations", list); }} />
        <p className={cn("text-xs", invalid ? "text-destructive" : "text-muted-foreground")}>{invalid ? tr("treasury:settings.denominations_bad") : tr("treasury:settings.denominations_help")}</p></div>
      {submit(invalid)}
    </section>
  );
}

function CloseSettings() {
  const { canEdit, val, set, submit } = useSettingsForm();
  return (
    <section aria-label={tr("treasury:settings.close")} className="bg-card border border-border rounded-lg p-5 space-y-4">
      <h3 className="text-sm font-semibold text-foreground">{tr("treasury:settings.close")}</h3>
      <div className="space-y-1.5"><Label className="block text-xs" htmlFor="tre-close-control">{tr("treasury:settings.close_control")}</Label>
        <select id="tre-close-control" className="h-9 w-full min-w-0 rounded-md border border-input bg-background px-2 text-xs sm:w-72" disabled={!canEdit} value={String(val("close_control") ?? "warning")} onChange={(e) => set("close_control", e.target.value)}>
          {(["off", "info", "warning", "block"] as const).map((k) => <option key={k} value={k}>{tr(`treasury:settings.close_${k}`)}</option>)}</select>
        <p className="text-xs text-muted-foreground">{tr("treasury:settings.close_help")}</p></div>
      {submit()}
    </section>
  );
}

/* Rapprochement bancaire et alertes (V70, V71, V515) : réglages enregistrés dans treasury_settings, appliqués par la base. */
function TreasuryReconciliationSettings() {
  const base = useBaseCurrency();
  const { canEdit, val, set, toggle, submit } = useSettingsForm();
  const fields: Field[] = [
    { key: "match_amount_tolerance", label: tr("treasury:settings.tolerance", { currency: base }), help: tr("treasury:settings.tolerance_help") },
    { key: "match_date_window_days", label: tr("treasury:settings.window"), help: tr("treasury:settings.window_help") },
    { key: "unreconciled_alert_days", label: tr("treasury:settings.alert_days"), help: tr("treasury:settings.alert_help") },
    { key: "low_cash_threshold", label: tr("treasury:settings.low_cash", { currency: base }), help: tr("treasury:settings.low_cash_help") },
  ];
  return (
    <div className="space-y-4">
    <section aria-label={tr("treasury:settings.recon_alerts")} className="bg-card border border-border rounded-lg p-5 space-y-4 max-w-2xl">
      <h3 className="text-sm font-semibold text-foreground">{tr("treasury:settings.recon_alerts")}</h3>
      {toggle({ key: "auto_match_statements", label: tr("treasury:settings.auto_match"), help: tr("treasury:settings.auto_match_help") }, true)}
      {toggle({ key: "auto_apply_statement_rules", label: tr("treasury:settings.auto_post"), help: tr("treasury:settings.auto_post_help") })}
      {toggle({ key: "statement_continuity_check", label: tr("treasury:settings.continuity"), help: tr("treasury:settings.continuity_help") }, true)}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {fields.map((f) => (
          <div key={f.key} className="space-y-1.5">
            <Label htmlFor={`tre-${f.key}`} className="text-xs">{f.label}</Label>
            <Input id={`tre-${f.key}`} type="number" className="h-9 text-xs" disabled={!canEdit} value={String(val(f.key) ?? "")}
              onChange={(e) => set(f.key, e.target.value === "" ? null : Number(e.target.value))} />
            <p className="text-xs text-muted-foreground">{f.help}</p>
          </div>
        ))}
        <AccountField id="tre-difference" label={tr("treasury:settings.difference")} help={tr("treasury:settings.difference_help")} disabled={!canEdit} value={String(val("match_difference_account_id") ?? "")} onChange={(v) => set("match_difference_account_id", v)} />
      </div>
      {submit()}
    </section>
    <StatementRulesPanel canEdit={canEdit} />
    </div>
  );
}
