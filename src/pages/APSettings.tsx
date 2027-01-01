import { TERMS_DATE_BASES, TERMS_DATE_BASIS_LABELS } from "@/lib/ap-invoice-defaults";
import { GlTransferPanel } from "@/components/GlTransferPanel";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { LedgerList, text } from "@/components/ledger-grid";
import { PageHeader } from "@/components/PageHeader";
import { useState, useEffect, useRef } from "react";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { DelegationSetting } from "@/components/ApprovalDelegations";
import { APPaymentSeparationSetting, APSeparationSetting } from "@/components/ApprovalSeparationSetting";
import { ApprovalThresholdsEditor } from "@/components/ApprovalThresholdsEditor";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Settings, CreditCard, Percent, BookOpen, Users, Printer } from "lucide-react";
import { PurchasePrintSettings } from "@/components/PurchasePrintSettings";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";
import { DiscountCard, PaymentTermsCard, TransferFormatsCard } from "@/components/payables/PaymentSettings";
import { PayablesAlertsCard } from "@/components/PurchasingAlertSettings";
import { useAddress } from "@/hooks/use-address";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { ModulePostingSettings, PostingPendingNotice } from "@/components/AccountSets";
import { WithholdingRatesPanel, WithholdingSettingsCard, WithholdingStatement } from "@/components/Withholding";
import {
  useAPGeneralSettings,
  useUpdateAPGeneralSettings,
  useAPPaymentMethods,
  useUpsertAPPaymentMethod,
} from "@/hooks/use-ap-data";

const tabs = lazyValue(() => [
  { id: "general", label: tr("payables:settings.tab_general"), icon: Settings },
  { id: "glposting", label: tr("payables:settings.tab_glposting"), icon: BookOpen },
  { id: "approval", label: tr("payables:settings.tab_approval"), icon: Users },
  { id: "payment", label: tr("payables:settings.tab_payment"), icon: CreditCard },
  { id: "withholding", label: tr("payables:settings.tab_withholding"), icon: Percent },
  { id: "printing", label: tr("payables:settings.tab_printing"), icon: Printer },
]);

export default function APSettings() {
  useTranslation(["payables", "maintenance"]);
  const [address, setAddress] = useAddress();
  const activeTab = tabs.some((x) => x.id === address.get("tab")) ? address.get("tab")! : "general";

  const { data: general } = useAPGeneralSettings();
  const updateGeneral = useUpdateAPGeneralSettings();
  const [form, setForm] = useState<any>({});
  // Une seule copie par ligne de réglages : une relecture en arrière-plan n'efface pas une saisie en cours.
  const loadedFor = useRef<string | null>(null);
  useEffect(() => { if (general && loadedFor.current !== (general.id ?? "row")) { loadedFor.current = general.id ?? "row"; setForm(general); } }, [general]);

  const { data: methods = [] } = useAPPaymentMethods();
  const upsertMethod = useUpsertAPPaymentMethod();

  // Ces réglages ont leur propre carte : cette copie, plus ancienne, ne doit pas les rétablir.
  const saveGeneral = () => {
    const { approval_separation: _separation, alert_due_days: _alert, payment_separation: _payment, discount_enabled: _discount,
      discount_vat_adjust: _vat, payment_rounding_step: _rounding, ...values } = form;
    updateGeneral.mutate(values);
  };

  return (
    <PageShell>
      <Breadcrumb items={[
        { label: tr("payables:settings.breadcrumb_finance") },
        { label: tr("payables:settings.breadcrumb_payables"), href: "/payables" },
        { label: tr("payables:settings.breadcrumb_settings") },
      ]} />

      <PageHeader title={tr("payables:settings.title")} />
      <GuidanceBanner title={tr("payables:settings.title")} description={tr("payables:settings.banner")} />

      <Tabs value={activeTab} onValueChange={(value) => setAddress({ tab: value })} className="min-w-0 space-y-4">
      <TabsList aria-label={tr("payables:settings.views")} className="flex gap-1 border-b border-border overflow-x-auto max-w-full">
        {tabs.map((t) => (
          <TabsTrigger value={t.id} key={t.id}
            className={cn("flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap",
              activeTab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            <t.icon className="w-3.5 h-3.5" />{t.label}
          </TabsTrigger>
        ))}
      </TabsList>

      <TabsContent value="general" className="space-y-4">{activeTab === "general" && (
        <div className="bg-card border border-border rounded-lg p-5 space-y-5 max-w-2xl">
          <h3 className="text-sm font-semibold text-foreground">{tr("payables:settings.general_title")}</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 [&>*]:min-w-0">
            <div className="space-y-1.5"><Label className="text-xs" htmlFor="ap-default-method">{tr("payables:settings.default_method")}</Label>
              <select id="ap-default-method" value={form.default_payment_method || ""} onChange={(e) => setForm({ ...form, default_payment_method: e.target.value })}
                className="w-full min-w-0 h-9 rounded-md border border-input bg-background px-3 text-xs">
                {methods.filter((m: any) => m.is_active || m.code === form.default_payment_method).map((m: any) => <option key={m.code} value={m.code}>{m.label}</option>)}
              </select></div>
            <div className="space-y-1.5"><Label className="text-xs" htmlFor="ap-po-required">{tr("payables:settings.po_required")}</Label>
              <select id="ap-po-required" value={form.po_required || "mandatory"} onChange={(e) => setForm({ ...form, po_required: e.target.value })}
                className="w-full min-w-0 h-9 rounded-md border border-input bg-background px-3 text-xs">
                <option value="mandatory">{tr("payables:settings.po_mandatory")}</option>
                <option value="optional">{tr("payables:settings.po_optional")}</option>
                <option value="none">{tr("payables:settings.po_none")}</option>
              </select></div>
            <div className="space-y-1.5"><Label className="text-xs" htmlFor="ap-three-way">{tr("payables:settings.three_way")}</Label>
              <select id="ap-three-way" value={form.three_way_match ? "true" : "false"} onChange={(e) => setForm({ ...form, three_way_match: e.target.value === "true" })}
                className="w-full min-w-0 h-9 rounded-md border border-input bg-background px-3 text-xs">
                <option value="true">{tr("payables:settings.enabled")}</option><option value="false">{tr("payables:settings.disabled")}</option>
              </select></div>
            <div className="space-y-1.5 sm:col-span-2"><Label className="text-xs" htmlFor="ap-opening-date-from-gl">{tr("payables:settings.opening_from_gl")}</Label>
              <select id="ap-opening-date-from-gl" value={form.opening_date_from_gl === false ? "false" : "true"} onChange={(e) => setForm({ ...form, opening_date_from_gl: e.target.value === "true" })}
                className="w-full min-w-0 h-9 rounded-md border border-input bg-background px-3 text-xs">
                <option value="true">{tr("payables:settings.opening_imposed")}</option><option value="false">{tr("payables:settings.opening_free")}</option>
              </select></div>
            <div className="space-y-1.5"><Label className="text-xs" htmlFor="ap-terms-basis">{tr("payables:settings.terms_basis")}</Label>
              <select id="ap-terms-basis" value={form.terms_date_basis || "invoice"} onChange={(e) => setForm({ ...form, terms_date_basis: e.target.value })}
                className="w-full min-w-0 h-9 rounded-md border border-input bg-background px-3 text-xs">
                {TERMS_DATE_BASES.map((b) => <option key={b} value={b}>{TERMS_DATE_BASIS_LABELS[b]}</option>)}
              </select>
              <p className="text-[11px] text-muted-foreground">{tr("payables:settings.terms_basis_hint")}</p></div>
            <div className="space-y-1.5"><Label className="text-xs" htmlFor="ap-acceptance-days">{tr("payables:settings.acceptance_days")}</Label>
              <Input id="ap-acceptance-days" type="number" min={0} max={365} value={form.receipt_acceptance_days ?? 0}
                onChange={(e) => setForm({ ...form, receipt_acceptance_days: Number(e.target.value) })} className="h-9 text-xs" /></div>
            <div className="space-y-1.5 sm:col-span-2"><Label className="text-xs" htmlFor="ap-close-control">{tr("payables:settings.close_control")}</Label>
              <select id="ap-close-control" value={form.close_control ?? "warning"} onChange={(e) => setForm({ ...form, close_control: e.target.value })}
                className="w-full min-w-0 h-9 rounded-md border border-input bg-background px-3 text-xs">
                {(["off", "info", "warning", "block"] as const).map((k) => <option key={k} value={k}>{tr(`payables:settings.close_${k}`)}</option>)}
              </select>
              <p className="text-[11px] text-muted-foreground">{tr("payables:settings.close_control_hint")}</p></div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {([["on_time_good_pct", 90, "on_time_good"], ["on_time_alert_pct", 70, "on_time_alert"]] as const).map(([key, standard, label]) => (
              <div key={key} className="space-y-1.5"><Label className="text-xs" htmlFor={`ap-${key}`}>{tr(`payables:settings.${label}`)}</Label>
                <Input id={`ap-${key}`} type="number" min={0} max={100} className="h-9 text-xs" value={form[key] ?? standard} onChange={(e) => setForm({ ...form, [key]: Number(e.target.value) })} /></div>))}
            <p className="text-[11px] text-muted-foreground sm:col-span-2">{tr("payables:settings.on_time_hint")}</p>
          </div>
          <label className="flex items-start gap-2 text-xs" htmlFor="ap-auto-lettering">
            <input id="ap-auto-lettering" type="checkbox" className="mt-0.5" checked={form.auto_lettering ?? true}
              onChange={(e) => setForm({ ...form, auto_lettering: e.target.checked })} />
            <span>{tr("payables:settings.auto_lettering")}
              <span className="block text-[11px] text-muted-foreground">{tr("payables:settings.auto_lettering_hint")}</span></span>
          </label>
          <Button size="sm" className="text-xs" onClick={saveGeneral} disabled={updateGeneral.isPending || Number(form.on_time_alert_pct ?? 70) >= Number(form.on_time_good_pct ?? 90)}>{tr("payables:settings.save")}</Button>
        </div>
      )}{activeTab === "general" && <PayablesAlertsCard />}</TabsContent>

      <TabsContent value="glposting">{activeTab === "glposting" && <div className="flex flex-col gap-4"><ModulePostingSettings modules={["AP", "TRE"]} kinds={["supplier"]} /><GlTransferPanel module="AP" /></div>}</TabsContent>

      <TabsContent value="approval">{activeTab === "approval" && <><APSeparationSetting /><APPaymentSeparationSetting /><DelegationSetting /><ApprovalThresholdsEditor kind="ap" /></>}</TabsContent>

      <TabsContent value="printing">{activeTab === "printing" && <PurchasePrintSettings scope="ap" />}</TabsContent>

      <TabsContent value="payment">{activeTab === "payment" && (<div className="space-y-4">
        <PaymentTermsCard /><DiscountCard /><TransferFormatsCard />
        <div className="bg-card border border-border rounded-lg">
          <div className="p-3 border-b border-border flex flex-wrap justify-between">
            <h3 className="text-sm font-semibold text-foreground">{tr("payables:settings.methods_title")}</h3>
          </div>
          <LedgerList<any> id="ap-payment-methods" rows={methods} rowKey={(p) => p.id} label={tr("payables:settings.methods_title")} empty={tr("payables:settings.no_method")}
            columns={[
              text("code", tr("payables:settings.col_code"), (p) => p.code, { cellClassName: "font-mono" }),
              text("label", tr("payables:settings.col_label"), (p) => p.label, { kind: "primary", cellClassName: "font-medium" }),
              text("default", tr("payables:settings.col_default"), (p) => (p.is_default ? tr("payables:settings.yes") : tr("payables:settings.no")), { filter: "values" }),
              { key: "active", label: tr("payables:settings.col_active"), filter: "values", text: (p) => (p.is_active ? tr("payables:settings.active") : tr("payables:settings.inactive")),
                cell: (p) => (p.is_active ? <span className="text-success">{tr("payables:settings.active")}</span> : <span className="text-muted-foreground">{tr("payables:settings.inactive")}</span>) },
              { key: "actions", label: tr("payables:settings.col_actions"), kind: "actions", pin: "end", cell: (p) => (
                <Button size="sm" variant="ghost" className="h-6 text-[10px]"
                  aria-label={tr(p.is_active ? "payables:settings.deactivate_label" : "payables:settings.activate_label", { label: p.label })}
                  onClick={() => upsertMethod.mutate({ ...p, is_active: !p.is_active })}>
                  {p.is_active ? tr("payables:settings.deactivate") : tr("payables:settings.activate")}
                </Button>) },
            ]} />
        </div></div>
      )}</TabsContent>

      <TabsContent value="withholding">{activeTab === "withholding" && (
        <div className="space-y-4">
          <WithholdingSettingsCard />
          <WithholdingRatesPanel />
          <WithholdingStatement />
        </div>
      )}</TabsContent>

      </Tabs>
    </PageShell>
  );
}
