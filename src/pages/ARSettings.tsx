import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { appConfirm } from "@/lib/app-dialogs";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useState, useEffect } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { Settings, CreditCard, FileText, Bell, Calculator, Globe, BookOpen, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { GlTransferPanel } from "@/components/GlTransferPanel";
import { ModulePostingSettings } from "@/components/AccountSets";
import {
  useARPaymentTerms, useUpsertARPaymentTerm,
  useARNumberingSeries, useUpdateARNumberingSeries,
  useARDunningRules, useUpsertARDunningRule,
  useARGeneralSettings, useUpdateARGeneralSettings,
  useARNotificationRules, useUpsertARNotificationRule, useToggleARNotificationRule, useDeleteARPaymentTerm, useDeleteARDunningRule, useDeleteARNotificationRule } from "@/hooks/use-ar-data";

const tabs = [
  { id: "general", label: "Général", icon: Settings },
  { id: "glposting", label: "Comptabilisation", icon: BookOpen },
  { id: "payment", label: "Conditions de paiement", icon: CreditCard },
  { id: "numbering", label: "Numérotation", icon: FileText },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "dunning", label: "Règles de relance", icon: Calculator },
  { id: "currency", label: "Devise", icon: Globe },
];

const fmt = (n: number) => n.toLocaleString("fr-FR");

function GeneralTab() {
  const { data, isLoading } = useARGeneralSettings();
  const update = useUpdateARGeneralSettings();
  const [form, setForm] = useState<any>({});
  const base = useBaseCurrency();
  useEffect(() => { if (data) setForm(data); }, [data]);
  if (isLoading) return <Loader2 className="w-5 h-5 animate-spin" />;
  return (
    <div className="bg-card border border-border rounded-lg p-5 space-y-5 max-w-2xl">
      <h3 className="text-sm font-semibold text-foreground">Paramètres généraux</h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <label className="block space-y-1.5">
          <span className="text-xs">Condition de paiement par défaut</span>
          <Input className="h-9 text-xs" value={form.default_payment_term_code || ""} onChange={e => setForm((f: any) => ({ ...f, default_payment_term_code: e.target.value }))} />
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs">Devise par défaut</span>
          <Input className="h-9 text-xs" value={form.default_currency || ""} onChange={e => setForm((f: any) => ({ ...f, default_currency: e.target.value }))} />
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs">Limite de crédit par défaut ({base})</span>
          <Input type="number" className="h-9 text-xs" value={form.default_credit_limit ?? ""} onChange={e => setForm((f: any) => ({ ...f, default_credit_limit: parseFloat(e.target.value) || 0 }))} />
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs">Numérotation automatique</span>
          <select className="w-full h-9 rounded-md border border-input bg-background px-3 text-xs" value={form.auto_numbering ? "1" : "0"} onChange={e => setForm((f: any) => ({ ...f, auto_numbering: e.target.value === "1" }))}>
            <option value="1">Activé</option><option value="0">Désactivé</option>
          </select>
        </label>
        <div className="space-y-1.5">
          <Label className="text-xs" htmlFor="ar-auto-lettering">Lettrage automatique des factures soldées</Label>
          <select id="ar-auto-lettering" className="w-full h-9 rounded-md border border-input bg-background px-3 text-xs" value={form.auto_lettering === false ? "0" : "1"} onChange={e => setForm((f: any) => ({ ...f, auto_lettering: e.target.value === "1" }))}>
            <option value="1">Activé</option><option value="0">Désactivé (lettrage manuel)</option>
          </select>
        </div>
        <label className="block space-y-1.5">
          <span className="text-xs">Intérêts de retard (%)</span>
          <Input type="number" step="0.1" className="h-9 text-xs" value={form.late_payment_interest_pct ?? ""} onChange={e => setForm((f: any) => ({ ...f, late_payment_interest_pct: parseFloat(e.target.value) || 0 }))} />
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs">Délai de grâce (jours)</span>
          <Input type="number" className="h-9 text-xs" value={form.grace_period_days ?? ""} onChange={e => setForm((f: any) => ({ ...f, grace_period_days: parseInt(e.target.value) || 0 }))} />
        </label>
      </div>
      <fieldset className="space-y-3 border-t border-border pt-4">
        <legend className="text-sm font-semibold text-foreground">Score de risque client</legend>
        <p className="text-[11px] text-muted-foreground">Retard, en jours après l'échéance, qui fait monter le score affiché dans Contrôle et validation. Un client au-delà de sa limite de crédit est toujours au niveau le plus haut.</p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {([["risk_watch_days", "Surveillance (score 40) au-delà de", 0], ["risk_medium_days", "Risque modéré (score 60) au-delà de", 30], ["risk_high_days", "Risque élevé (score 80) au-delà de", 60]] as const).map(([key, label, defaut]) => (
            <div key={key} className="space-y-1.5">
              <Label htmlFor={`ar-${key}`} className="text-xs">{label} (jours)</Label>
              <Input id={`ar-${key}`} type="number" min={0} max={3650} className="h-9 text-xs" value={form[key] ?? defaut}
                onChange={e => setForm((f: any) => ({ ...f, [key]: e.target.value === "" ? defaut : Math.max(0, parseInt(e.target.value, 10) || 0) }))} />
            </div>
          ))}
        </div>
        {!(Number(form.risk_watch_days ?? 0) < Number(form.risk_medium_days ?? 30) && Number(form.risk_medium_days ?? 30) < Number(form.risk_high_days ?? 60)) && (
          <p role="alert" className="text-[11px] text-destructive">Les trois seuils doivent être croissants : surveillance, puis modéré, puis élevé.</p>
        )}
      </fieldset>
      <fieldset className="space-y-3 border-t border-border pt-4">
        <legend className="text-sm font-semibold text-foreground">Impression des factures et avoirs</legend>
        <p className="text-[11px] text-muted-foreground">Texte imprimé sous les totaux (conditions générales, escompte, réserve de propriété…). Rien n'est imposé : laissez vide pour ne rien imprimer. Le délai du client et les intérêts de retard ci-dessus sont ajoutés automatiquement.</p>
        <div className="space-y-1.5">
          <Label htmlFor="ar-print-invoice" className="text-xs">Mentions des factures</Label>
          <Textarea id="ar-print-invoice" maxLength={2000} rows={3} className="text-xs" value={form.print_invoice_terms ?? ""}
            onChange={e => setForm((f: any) => ({ ...f, print_invoice_terms: e.target.value || null }))} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ar-print-credit" className="text-xs">Mentions des avoirs</Label>
          <Textarea id="ar-print-credit" maxLength={2000} rows={2} className="text-xs" value={form.print_credit_note_terms ?? ""}
            onChange={e => setForm((f: any) => ({ ...f, print_credit_note_terms: e.target.value || null }))} />
        </div>
      </fieldset>
      <Button size="sm" className="text-xs" disabled={update.isPending || !(Number(form.risk_watch_days ?? 0) < Number(form.risk_medium_days ?? 30) && Number(form.risk_medium_days ?? 30) < Number(form.risk_high_days ?? 60))} onClick={() => update.mutate(form)}>
        {update.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : "Enregistrer"}
      </Button>
    </div>
  );
}

export function PaymentTermsTab() {
  const remove = useDeleteARPaymentTerm();
  const { data: terms = [], isLoading } = useARPaymentTerms();
  const upsert = useUpsertARPaymentTerm();
  const [editing, setEditing] = useState<any>(null);
  return (
    <div className="bg-card border border-border rounded-lg">
      <div className="p-3 border-b border-border flex flex-wrap justify-between items-center">
        <h3 className="text-sm font-semibold text-foreground">Conditions de paiement</h3>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setEditing({ code: "", label: "", days: 30, discount_percent: 0, is_active: true })}>+ Add Term</Button>
      </div>
      {isLoading ? <div className="p-4"><Loader2 className="w-4 h-4 animate-spin" /></div> : (
        <Table aria-label="Conditions de paiement" className="w-full text-xs">
          <thead><tr className="border-b border-border bg-muted/30">
            {["Code", "Label", "Days", "Discount %", "Active", "Actions"].map(h => <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>)}
          </tr></thead>
          <tbody>
            {terms.map(t => (
              <tr key={t.id} className="border-b border-border hover:bg-muted/20">
                <td className="px-3 py-2 font-mono">{t.code}</td>
                <td className="px-3 py-2 font-medium">{t.label}</td>
                <td className="px-3 py-2">{t.days}</td>
                <td className="px-3 py-2">{t.discount_percent}%</td>
                <td className="px-3 py-2">{t.is_active ? <span className="text-success">●</span> : <span className="text-muted-foreground">●</span>}</td>
                <td className="px-3 py-2 flex flex-wrap gap-1"><Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => setEditing(t)}>Modifier</Button>
                  <Button size="sm" variant="ghost" className="h-6 text-[10px] text-destructive" disabled={remove.isPending}
                    onClick={async () => { if ((await appConfirm(`Supprimer le terme ${t.code} ?`))) remove.mutate(t.id); }}>Supprimer</Button></td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {editing && (
        <div className="p-4 border-t border-border bg-muted/10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 items-end">
          <label><span className="text-[10px]">Code</span><Input className="h-8 text-xs" value={editing.code} onChange={e => setEditing({ ...editing, code: e.target.value })} /></label>
          <label><span className="text-[10px]">Label</span><Input className="h-8 text-xs" value={editing.label} onChange={e => setEditing({ ...editing, label: e.target.value })} /></label>
          <label><span className="text-[10px]">Jours</span><Input type="number" className="h-8 text-xs" value={editing.days} onChange={e => setEditing({ ...editing, days: parseInt(e.target.value) || 0 })} /></label>
          <label><span className="text-[10px]">Remise %</span><Input type="number" step="0.1" className="h-8 text-xs" value={editing.discount_percent} onChange={e => setEditing({ ...editing, discount_percent: parseFloat(e.target.value) || 0 })} /></label>
          <div className="flex flex-wrap gap-1">
            <Button size="sm" className="h-7 text-xs" onClick={async () => { await upsert.mutateAsync(editing); setEditing(null); }}>Enregistrer</Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setEditing(null)}>Annuler</Button>
          </div>
        </div>
      )}
    </div>
  );
}

function NumberingTab() {
  const { data: series = [], isLoading } = useARNumberingSeries();
  const update = useUpdateARNumberingSeries();
  const [editId, setEditId] = useState<string | null>(null);
  const [draft, setDraft] = useState<any>({});
  return (
    <div className="bg-card border border-border rounded-lg">
      <div className="p-3 border-b border-border"><h3 className="text-sm font-semibold text-foreground">Document Numbering Series</h3></div>
      {isLoading ? <div className="p-4"><Loader2 className="w-4 h-4 animate-spin" /></div> : (
        <Table aria-label="Document Numbering Series" className="w-full text-xs">
          <thead><tr className="border-b border-border bg-muted/30">
            {["Type", "Prefix", "Format", "Next #", "Reset", "Actions"].map(h => <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>)}
          </tr></thead>
          <tbody>
            {series.map(n => editId === n.id ? (
              <tr key={n.id} className="border-b border-border bg-muted/10">
                <td className="px-3 py-2 font-medium">{n.doc_type}</td>
                <td className="px-3 py-2"><Input aria-label="Préfixe" className="h-7 text-xs font-mono" value={draft.prefix} onChange={e => setDraft({ ...draft, prefix: e.target.value })} /></td>
                <td className="px-3 py-2"><Input aria-label="Format de numérotation" className="h-7 text-xs font-mono" value={draft.format} onChange={e => setDraft({ ...draft, format: e.target.value })} /></td>
                <td className="px-3 py-2"><Input aria-label="Prochain numéro" type="number" className="h-7 text-xs" value={draft.next_number} onChange={e => setDraft({ ...draft, next_number: parseInt(e.target.value) || 0 })} /></td>
                <td className="px-3 py-2">
                  <select aria-label="Fréquence de remise à zéro" className="h-7 text-xs border border-input rounded px-2 bg-background" value={draft.reset_frequency} onChange={e => setDraft({ ...draft, reset_frequency: e.target.value })}>
                    <option value="yearly">Yearly</option><option value="monthly">Mensuel</option><option value="never">Never</option>
                  </select>
                </td>
                <td className="px-3 py-2 flex flex-wrap gap-1">
                  <Button size="sm" className="h-6 text-[10px]" onClick={async () => { await update.mutateAsync({ id: n.id, ...draft }); setEditId(null); }}>Enregistrer</Button>
                  <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => setEditId(null)}>Annuler</Button>
                </td>
              </tr>
            ) : (
              <tr key={n.id} className="border-b border-border hover:bg-muted/20">
                <td className="px-3 py-2 font-medium">{n.doc_type}</td>
                <td className="px-3 py-2 font-mono">{n.prefix}</td>
                <td className="px-3 py-2 font-mono text-muted-foreground">{n.format}</td>
                <td className="px-3 py-2 font-mono">{n.next_number}</td>
                <td className="px-3 py-2">{n.reset_frequency}</td>
                <td className="px-3 py-2"><Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => { setEditId(n.id); setDraft(n); }}>Modifier</Button></td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}

function DunningTab() {
  const remove = useDeleteARDunningRule();
  const { data: rules = [], isLoading } = useARDunningRules();
  const upsert = useUpsertARDunningRule();
  const [editing, setEditing] = useState<any>(null);
  return (
    <div className="bg-card border border-border rounded-lg">
      <div className="p-3 border-b border-border flex flex-wrap justify-between">
        <h3 className="text-sm font-semibold text-foreground">Dunning Levels</h3>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setEditing({ level: rules.length + 1, days_overdue: 0, action: "", fee_amount: 0, template: "", is_active: true })}>+ Add Level</Button>
      </div>
      {isLoading ? <div className="p-4"><Loader2 className="w-4 h-4 animate-spin" /></div> : (
        <Table aria-label="Dunning Levels" className="w-full text-xs">
          <thead><tr className="border-b border-border bg-muted/30">
            {["Level", "Days Overdue", "Action", "Late Fee (XOF)", "Template", "Actions"].map(h => <th key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</th>)}
          </tr></thead>
          <tbody>
            {rules.map(d => (
              <tr key={d.id} className="border-b border-border hover:bg-muted/20">
                <td className="px-3 py-2 font-medium">Level {d.level}</td>
                <td className="px-3 py-2">{d.days_overdue}+</td>
                <td className="px-3 py-2">{d.action}</td>
                <td className="px-3 py-2 font-mono">{fmt(d.fee_amount)}</td>
                <td className="px-3 py-2 text-muted-foreground">{d.template}</td>
                <td className="px-3 py-2 flex flex-wrap gap-1"><Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => setEditing(d)}>Modifier</Button>
                  <Button size="sm" variant="ghost" className="h-6 text-[10px] text-destructive" disabled={remove.isPending}
                    onClick={async () => { if ((await appConfirm(`Supprimer le niveau ${d.level} ?`))) remove.mutate(d.id); }}>Supprimer</Button></td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {editing && (
        <div className="p-4 border-t border-border bg-muted/10 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 items-end">
          <label><span className="text-[10px]">Niveau</span><Input type="number" className="h-8 text-xs" value={editing.level} onChange={e => setEditing({ ...editing, level: parseInt(e.target.value) || 1 })} /></label>
          <label><span className="text-[10px]">Jours de retard</span><Input type="number" className="h-8 text-xs" value={editing.days_overdue} onChange={e => setEditing({ ...editing, days_overdue: parseInt(e.target.value) || 0 })} /></label>
          <label><span className="text-[10px]">Action</span><Input className="h-8 text-xs" value={editing.action} onChange={e => setEditing({ ...editing, action: e.target.value })} /></label>
          <label><span className="text-[10px]">Fee (XOF)</span><Input type="number" className="h-8 text-xs" value={editing.fee_amount} onChange={e => setEditing({ ...editing, fee_amount: parseFloat(e.target.value) || 0 })} /></label>
          <label><span className="text-[10px]">Template</span><Input className="h-8 text-xs" value={editing.template || ""} onChange={e => setEditing({ ...editing, template: e.target.value })} /></label>
          <div className="flex flex-wrap gap-1">
            <Button size="sm" className="h-7 text-xs" onClick={async () => { await upsert.mutateAsync(editing); setEditing(null); }}>Enregistrer</Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setEditing(null)}>Annuler</Button>
          </div>
        </div>
      )}
    </div>
  );
}

function NotificationsTab() {
  const remove = useDeleteARNotificationRule();
  const { data: rules = [], isLoading } = useARNotificationRules();
  const upsert = useUpsertARNotificationRule();
  const toggle = useToggleARNotificationRule();
  const [editing, setEditing] = useState<any>(null);
  return (
    <div className="bg-card border border-border rounded-lg">
      <div className="p-3 border-b border-border flex flex-wrap justify-between">
        <h3 className="text-sm font-semibold text-foreground">Règles de notification</h3>
        <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => setEditing({ trigger_condition: "", channel: "email", recipients: "", is_active: true })}>+ New Rule</Button>
      </div>
      {isLoading ? <div className="p-4"><Loader2 className="w-4 h-4 animate-spin" /></div> : (
        <div className="divide-y divide-border">
          {rules.length === 0 && <p className="p-4 text-xs text-muted-foreground text-center">Aucune règle configurée</p>}
          {rules.map(r => (
            <div key={r.id} className="px-4 py-3 flex flex-wrap items-center justify-between">
              <div>
                <div className="text-xs font-medium text-foreground">{r.trigger_condition}</div>
                <div className="text-[10px] text-muted-foreground">{r.channel} → {r.recipients} · {r.trigger_count} déclenchements</div>
              </div>
              <div className="flex flex-wrap gap-1">
                <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => toggle.mutate({ id: r.id, is_active: !r.is_active })}>{r.is_active ? "Pause" : "Resume"}</Button>
                <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => setEditing(r)}>Modifier</Button>
                <Button size="sm" variant="ghost" className="h-6 text-[10px] text-destructive" disabled={remove.isPending}
                  onClick={async () => { if ((await appConfirm("Supprimer cette règle ?"))) remove.mutate(r.id); }}>Supprimer</Button>
              </div>
            </div>
          ))}
        </div>
      )}
      {editing && (
        <div className="p-4 border-t border-border bg-muted/10 grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
          <label className="block col-span-1 sm:col-span-2"><span className="text-[10px]">Trigger Condition</span><Input className="h-8 text-xs" value={editing.trigger_condition} onChange={e => setEditing({ ...editing, trigger_condition: e.target.value })} /></label>
          <label><span className="text-[10px]">Channel</span>
            <select className="w-full h-8 text-xs border border-input rounded px-2 bg-background" value={editing.channel} onChange={e => setEditing({ ...editing, channel: e.target.value })}>
              <option value="email">Email</option><option value="sms">SMS</option><option value="email+sms">Email + SMS</option><option value="in-app">In-app</option>
            </select>
          </label>
          <label><span className="text-[10px]">Recipients</span><Input className="h-8 text-xs" value={editing.recipients} onChange={e => setEditing({ ...editing, recipients: e.target.value })} /></label>
          <div className="col-span-1 sm:col-span-4 flex flex-wrap gap-1">
            <Button size="sm" className="h-7 text-xs" onClick={async () => { await upsert.mutateAsync(editing); setEditing(null); }}>Enregistrer</Button>
            <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setEditing(null)}>Annuler</Button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ARSettings() {
  const [activeTab, setActiveTab] = useState("general");
  return (
    <PageShell>
      <Breadcrumb items={[{ label: "Finance" }, { label: "Comptes clients", href: "/receivables" }, { label: "Paramètres" }]} />
      <PageHeader title="Paramètres des comptes clients" />
      <GuidanceBanner title="Paramètres des comptes clients" description="Configure payment terms, document numbering, dunning rules, notifications and currency settings for the Accounts Receivable module." />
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
      <TabsContent value="general">{activeTab === "general" && <GeneralTab />}</TabsContent>
      <TabsContent value="glposting">{activeTab === "glposting" && <div className="flex flex-col gap-4"><ModulePostingSettings modules={["AR", "TRE"]} kinds={["customer"]} /><GlTransferPanel module="AR" /></div>}</TabsContent>
      <TabsContent value="payment">{activeTab === "payment" && <PaymentTermsTab />}</TabsContent>
      <TabsContent value="numbering">{activeTab === "numbering" && <NumberingTab />}</TabsContent>
      <TabsContent value="notifications">{activeTab === "notifications" && <NotificationsTab />}</TabsContent>
      <TabsContent value="dunning">{activeTab === "dunning" && <DunningTab />}</TabsContent>
      <TabsContent value="currency">{activeTab === "currency" && (
        <div className="bg-card border border-border rounded-lg p-5 max-w-2xl text-xs text-muted-foreground">
          Configuration multi-devises à venir — devise de base : XOF (CFA Franc BCEAO).
        </div>
      )}</TabsContent>

      </Tabs>
    </PageShell>
  );
}
