import { TERMS_DATE_BASES, TERMS_DATE_BASIS_LABELS } from "@/lib/ap-invoice-defaults";
import { GlTransferPanel } from "@/components/GlTransferPanel";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useState, useEffect, useRef } from "react";
import { currencyChoices, useBaseCurrency, useExchangeRates } from "@/hooks/use-exchange-rates";
import { ApprovalThresholdsEditor } from "@/components/ApprovalThresholdsEditor";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Settings, CreditCard, FileText, Bell, Globe, Percent, BookOpen, Users, Printer } from "lucide-react";
import { PurchasePrintSettings } from "@/components/PurchasePrintSettings";
import { cn } from "@/lib/utils";
import { ModulePostingSettings, PostingPendingNotice } from "@/components/AccountSets";
import { WithholdingRatesPanel, WithholdingSettingsCard, WithholdingStatement } from "@/components/Withholding";
import {
  useAPGeneralSettings,
  useUpdateAPGeneralSettings,
  useAPNumberingSeries,
  useUpdateAPNumberingSeries,
  useAPPaymentMethods,
  useUpsertAPPaymentMethod,
  useAPNotificationRules,
} from "@/hooks/use-ap-data";

const tabs = [
  { id: "general", label: "Général", icon: Settings },
  { id: "glposting", label: "Comptabilisation", icon: BookOpen },
  { id: "approval", label: "Approbation", icon: Users },
  { id: "payment", label: "Modes de paiement", icon: CreditCard },
  { id: "numbering", label: "Numérotation", icon: FileText },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "withholding", label: "Retenue à la source", icon: Percent },
  { id: "currency", label: "Devises", icon: Globe },
  { id: "printing", label: "Impression", icon: Printer },
];

export default function APSettings() {
  const base = useBaseCurrency();
  const { data: fxRates = [] } = useExchangeRates();
  const [activeTab, setActiveTab] = useState("general");

  const { data: general } = useAPGeneralSettings();
  const updateGeneral = useUpdateAPGeneralSettings();
  const [form, setForm] = useState<any>({});
  // Une seule copie par ligne de réglages : une relecture en arrière-plan n'efface pas une saisie en cours.
  const loadedFor = useRef<string | null>(null);
  useEffect(() => { if (general && loadedFor.current !== (general.id ?? "row")) { loadedFor.current = general.id ?? "row"; setForm(general); } }, [general]);

  const { data: methods = [] } = useAPPaymentMethods();
  const upsertMethod = useUpsertAPPaymentMethod();

  const { data: numbering = [] } = useAPNumberingSeries();
  const updateSeries = useUpdateAPNumberingSeries();


  const { data: notifications = [] } = useAPNotificationRules();

  return (
    <PageShell>
      <Breadcrumb items={[
        { label: "Finance" },
        { label: "Comptes Fournisseurs", href: "/payables" },
        { label: "Paramètres" },
      ]} />

      <PageHeader title="Paramètres du module AP" />
      <GuidanceBanner
        title="Paramètres du module AP"
        description="Configurez les modes de paiement, la numérotation, les retenues à la source et les notifications. Toutes les valeurs sont persistées en base."
      />

      <Tabs value={activeTab} onValueChange={(value) => setActiveTab(value as typeof activeTab)} className="min-w-0 space-y-4">
      <TabsList aria-label="Vues du module" className="flex gap-1 border-b border-border overflow-x-auto max-w-full">
        {tabs.map((t) => (
          <TabsTrigger value={t.id} key={t.id}
            className={cn("flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap",
              activeTab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            <t.icon className="w-3.5 h-3.5" />{t.label}
          </TabsTrigger>
        ))}
      </TabsList>

      <TabsContent value="general">{activeTab === "general" && (
        <div className="bg-card border border-border rounded-lg p-5 space-y-5 max-w-2xl">
          <h3 className="text-sm font-semibold text-foreground">Paramètres généraux</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5"><span className="text-xs">Mode de paiement par défaut</span>
              <select value={form.default_payment_method || ""} onChange={(e) => setForm({ ...form, default_payment_method: e.target.value })}
                className="w-full h-9 rounded-md border border-input bg-background px-3 text-xs">
                {methods.map((m: any) => <option key={m.code} value={m.code}>{m.label}</option>)}
              </select></label>
            <label className="block space-y-1.5"><span className="text-xs">Devise par défaut</span>
              <select value={form.default_currency || base} onChange={(e) => setForm({ ...form, default_currency: e.target.value })}
                className="w-full h-9 rounded-md border border-input bg-background px-3 text-xs">
                {currencyChoices(base, fxRates, form.default_currency || null).map((c) => <option key={c} value={c}>{c === base ? `${c} (devise de la société)` : c}</option>)}
              </select></label>
            <div className="space-y-1.5"><Label className="text-xs" htmlFor="ap-po-required">Bon de commande requis</Label>
              <select id="ap-po-required" value={form.po_required || "mandatory"} onChange={(e) => setForm({ ...form, po_required: e.target.value })}
                className="w-full h-9 rounded-md border border-input bg-background px-3 text-xs">
                <option value="mandatory">Oui — Obligatoire</option>
                <option value="optional">Optionnel</option>
                <option value="none">Non</option>
              </select></div>
            <div className="space-y-1.5"><Label className="text-xs" htmlFor="ap-three-way">Rapprochement à 3 voies</Label>
              <select id="ap-three-way" value={form.three_way_match ? "true" : "false"} onChange={(e) => setForm({ ...form, three_way_match: e.target.value === "true" })}
                className="w-full h-9 rounded-md border border-input bg-background px-3 text-xs">
                <option value="true">Activé</option><option value="false">Désactivé</option>
              </select></div>
            <div className="space-y-1.5"><Label className="text-xs" htmlFor="ap-opening-date-from-gl">Reprise des dettes à la date du grand livre</Label>
              <select id="ap-opening-date-from-gl" value={form.opening_date_from_gl === false ? "false" : "true"} onChange={(e) => setForm({ ...form, opening_date_from_gl: e.target.value === "true" })}
                className="w-full h-9 rounded-md border border-input bg-background px-3 text-xs">
                <option value="true">Imposée (date des soldes repris ou lendemain)</option><option value="false">Libre</option>
              </select></div>
            <label className="block space-y-1.5"><span className="text-xs">Escompte paiement anticipé (%)</span>
              <Input type="number" step="0.1" value={form.early_payment_discount_pct ?? ""} onChange={(e) => setForm({ ...form, early_payment_discount_pct: Number(e.target.value) })} className="h-9 text-xs" /></label>
            <label className="block space-y-1.5"><span className="text-xs">Fenêtre escompte (jours)</span>
              <Input type="number" value={form.discount_window_days ?? ""} onChange={(e) => setForm({ ...form, discount_window_days: Number(e.target.value) })} className="h-9 text-xs" /></label>
            <div className="space-y-1.5"><Label className="text-xs" htmlFor="ap-terms-basis">Départ du délai de paiement</Label>
              <select id="ap-terms-basis" value={form.terms_date_basis || "invoice"} onChange={(e) => setForm({ ...form, terms_date_basis: e.target.value })}
                className="w-full h-9 rounded-md border border-input bg-background px-3 text-xs">
                {TERMS_DATE_BASES.map((b) => <option key={b} value={b}>{TERMS_DATE_BASIS_LABELS[b]}</option>)}
              </select>
              <p className="text-[11px] text-muted-foreground">Réception des marchandises : la plus tardive entre la facture et la dernière réception validée. Un fournisseur peut avoir sa propre règle.</p></div>
            <div className="space-y-1.5"><Label className="text-xs" htmlFor="ap-acceptance-days">Délai d'acceptation après réception (jours)</Label>
              <Input id="ap-acceptance-days" type="number" min={0} max={365} value={form.receipt_acceptance_days ?? 0}
                onChange={(e) => setForm({ ...form, receipt_acceptance_days: Number(e.target.value) })} className="h-9 text-xs" /></div>
          </div>
          <label className="flex items-start gap-2 text-xs" htmlFor="ap-auto-lettering">
            <input id="ap-auto-lettering" type="checkbox" className="mt-0.5" checked={form.auto_lettering ?? true}
              onChange={(e) => setForm({ ...form, auto_lettering: e.target.checked })} />
            <span>Lettrage automatique des factures soldées
              <span className="block text-[11px] text-muted-foreground">Le compte fournisseur de la facture, de ses règlements et de ses avoirs est lettré dès que la facture est soldée, si les montants concordent exactement. Sinon, lettrez à la main dans le grand livre.</span></span>
          </label>
          <Button size="sm" className="text-xs" onClick={() => updateGeneral.mutate(form)} disabled={updateGeneral.isPending}>Enregistrer</Button>
        </div>
      )}</TabsContent>

      <TabsContent value="glposting">{activeTab === "glposting" && <div className="flex flex-col gap-4"><ModulePostingSettings modules={["AP", "TRE"]} kinds={["supplier"]} /><GlTransferPanel module="AP" /></div>}</TabsContent>

      <TabsContent value="approval">{activeTab === "approval" && <ApprovalThresholdsEditor kind="ap" />}</TabsContent>

      <TabsContent value="printing">{activeTab === "printing" && <PurchasePrintSettings scope="ap" />}</TabsContent>

      <TabsContent value="payment">{activeTab === "payment" && (
        <div className="bg-card border border-border rounded-lg">
          <div className="p-3 border-b border-border flex flex-wrap justify-between">
            <h3 className="text-sm font-semibold text-foreground">Modes de paiement</h3>
          </div>
          <Table aria-label="Modes de paiement" className="w-full text-xs">
            <thead><tr className="border-b border-border bg-muted/30">
              {["Code", "Libellé", "Défaut", "Actif", "Actions"].map(h => (
                <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>
              ))}
            </tr></thead>
            <tbody>
              {methods.map((p: any) => (
                <tr key={p.id} className="border-b border-border hover:bg-muted/20">
                  <td className="px-3 py-2 font-mono">{p.code}</td>
                  <td className="px-3 py-2 font-medium">{p.label}</td>
                  <td className="px-3 py-2">{p.is_default ? "✓" : "—"}</td>
                  <td className="px-3 py-2">{p.is_active ? <span className="text-success">●</span> : <span className="text-muted-foreground">●</span>}</td>
                  <td className="px-3 py-2">
                    <Button size="sm" variant="ghost" className="h-6 text-[10px]"
                      onClick={() => upsertMethod.mutate({ ...p, is_active: !p.is_active })}>
                      {p.is_active ? "Désactiver" : "Activer"}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}</TabsContent>

      <TabsContent value="numbering">{activeTab === "numbering" && (
        <div className="bg-card border border-border rounded-lg">
          <div className="p-3 border-b border-border"><h3 className="text-sm font-semibold text-foreground">Numérotation des documents</h3></div>
          <Table aria-label="Numérotation des documents" className="w-full text-xs">
            <thead><tr className="border-b border-border bg-muted/30">
              {["Type", "Préfixe", "Format", "Prochain N°", "Actions"].map(h => (
                <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>
              ))}
            </tr></thead>
            <tbody>
              {numbering.map((n: any) => (
                <tr key={n.id} className="border-b border-border hover:bg-muted/20">
                  <td className="px-3 py-2 font-medium">{n.doc_type}</td>
                  <td className="px-3 py-2 font-mono">{n.prefix}</td>
                  <td className="px-3 py-2 font-mono text-muted-foreground">{n.format}</td>
                  <td className="px-3 py-2">
                    <Input aria-label="Prochain numéro de document" className="h-7 text-xs w-24 font-mono" type="number" defaultValue={n.next_number}
                      onBlur={(e) => {
                        const v = Number(e.target.value);
                        if (v !== n.next_number) updateSeries.mutate({ id: n.id, next_number: v });
                      }} />
                  </td>
                  <td className="px-3 py-2 text-muted-foreground text-[10px]">Reset {n.reset_frequency}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}</TabsContent>

      <TabsContent value="notifications">{activeTab === "notifications" && (
        <div className="bg-card border border-border rounded-lg p-5 space-y-3 max-w-2xl">
          <h3 className="text-sm font-semibold text-foreground">Règles de notification</h3>
          {notifications.map((n: any) => (
            <div key={n.id} className="flex flex-wrap items-center justify-between py-2 border-b border-border last:border-0">
              <div>
                <div className="text-xs font-medium text-foreground">{n.event}</div>
                <div className="text-[10px] text-muted-foreground">{n.channel} → {n.recipients}</div>
              </div>
              <span className={cn("text-[10px] px-2 py-0.5 rounded", n.is_active ? "bg-success/10 text-success" : "bg-muted text-muted-foreground")}>
                {n.is_active ? "Actif" : "Inactif"}
              </span>
            </div>
          ))}
          {notifications.length === 0 && <p className="text-xs text-muted-foreground">Aucune règle</p>}
        </div>
      )}</TabsContent>

      <TabsContent value="withholding">{activeTab === "withholding" && (
        <div className="space-y-4">
          <WithholdingSettingsCard />
          <WithholdingRatesPanel />
          <WithholdingStatement />
        </div>
      )}</TabsContent>

      <TabsContent value="currency">{activeTab === "currency" && (
        <div className="bg-card border border-border rounded-lg p-5 space-y-4 max-w-2xl">
          <h3 className="text-sm font-semibold text-foreground">Devises</h3>
          <p className="text-xs text-muted-foreground">La devise de la société est {base} (Paramètres → Société). Les cours sont gérés dans Paramètres → Devises et cours.</p>
        </div>
      )}</TabsContent>

      </Tabs>
    </PageShell>
  );
}
