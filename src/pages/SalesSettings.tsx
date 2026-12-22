import { PageHeader } from "@/components/PageHeader";
import { useState, useEffect } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { ModulePostingSettings, PostingPendingNotice } from "@/components/AccountSets";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Settings, Calculator, Clock, Loader2, Hash } from "lucide-react";
import { useSalesSettings, useUpdateSalesSettings, useSalesNumberingSeries, useUpdateSalesNumberingSeries, useMySalesRoles, type SalesNumberingSeries } from "@/hooks/use-sales-data";

export default function SalesSettings() {
  const { data: settings, isLoading } = useSalesSettings();
  const { data: permissions } = useMySalesRoles();
  const update = useUpdateSalesSettings();
  const canManage = Boolean(permissions?.canSettings);
  const [form, setForm] = useState({
    auto_invoice_on_delivery: true,
    credit_control_mode: "block",
    block_expired_quotations: true,
    uninvoiced_delivery_control: "info",
    print_signatures: true,
    print_quote_terms: "" as string,
    print_order_terms: "" as string,
    print_delivery_terms: "" as string,
    sla_quote_hours: 48,
    sla_quote_to_so_hours: 72,
    sla_so_to_dn_days: 7,
    sla_dn_to_invoice_days: 2,
    sla_warning_pct: 75,
    sla_critical_pct: 100,
    color_ok: "#16a34a",
    color_warning: "#f59e0b",
    color_critical: "#dc2626",
  });

  useEffect(() => {
    if (settings) {
      setForm({
        auto_invoice_on_delivery: settings.auto_invoice_on_delivery,
        credit_control_mode: (settings as any).credit_control_mode ?? "block",
        block_expired_quotations: (settings as any).block_expired_quotations ?? true,
        uninvoiced_delivery_control: (settings as any).uninvoiced_delivery_control ?? "info",
        print_signatures: (settings as any).print_signatures ?? true,
        print_quote_terms: (settings as any).print_quote_terms ?? "",
        print_order_terms: (settings as any).print_order_terms ?? "",
        print_delivery_terms: (settings as any).print_delivery_terms ?? "",
        sla_quote_hours: settings.sla_quote_hours,
        sla_quote_to_so_hours: settings.sla_quote_to_so_hours,
        sla_so_to_dn_days: settings.sla_so_to_dn_days,
        sla_dn_to_invoice_days: settings.sla_dn_to_invoice_days,
        sla_warning_pct: settings.sla_warning_pct,
        sla_critical_pct: settings.sla_critical_pct,
        color_ok: settings.color_ok,
        color_warning: settings.color_warning,
        color_critical: settings.color_critical,
      });
    }
  }, [settings]);

  // Un texte vide est enregistré NULL : rien n'est imprimé.
  const save = () => update.mutate({ ...form, print_quote_terms: form.print_quote_terms.trim() || null,
    print_order_terms: form.print_order_terms.trim() || null, print_delivery_terms: form.print_delivery_terms.trim() || null });

  return (
    <PageShell>
      <Breadcrumb items={[{ label: "Finance" }, { label: "Ventes", href: "/sales" }, { label: "Paramètres" }]} />
      <GuidanceBanner
        title="Paramètres des ventes"
        description="Workflow d'auto-facturation, seuils SLA, mapping GL et règles de posting."
      />

      <PageHeader title="Paramètres des ventes" />

      <Tabs defaultValue="general">
        <TabsList className="mb-3">
          <TabsTrigger value="general" className="gap-1.5">
            <Settings className="w-3.5 h-3.5" />
            Général
          </TabsTrigger>
          <TabsTrigger value="sla" className="gap-1.5">
            <Clock className="w-3.5 h-3.5" />
            SLA
          </TabsTrigger>
          <TabsTrigger value="numbering" className="gap-1.5">
            <Hash className="w-3.5 h-3.5" />
            Numérotation
          </TabsTrigger>
          <TabsTrigger value="gl" className="gap-1.5">
            <Calculator className="w-3.5 h-3.5" />
            GL Mapping
          </TabsTrigger>
        </TabsList>

        <TabsContent value="general">
          <Card className="border-border">
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-sm">Circuit des ventes</CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-2 space-y-4 max-w-xl">
              {isLoading ? (
                <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
              ) : (
                <>
                  {!canManage && <p className="text-xs text-muted-foreground">Lecture seule : le droit « Modifier les paramètres des ventes » est requis.</p>}
                  <div className="flex items-center justify-between">
                    <div>
                      <Label className="text-xs font-medium">
                        Auto-facturation sur livraison
                      </Label>
                      <p className="text-[11px] text-muted-foreground">
                        Génère automatiquement la facture client à la validation du BL.
                      </p>
                    </div>
                    <Switch aria-label="Auto-facturation sur livraison"
                      checked={form.auto_invoice_on_delivery}
                      disabled={!canManage}
                      onCheckedChange={(v) =>
                        setForm((f) => ({ ...f, auto_invoice_on_delivery: v }))
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <Label htmlFor="sales-credit-mode" className="text-xs font-medium">Contrôle de la limite de crédit</Label>
                      <p className="text-[11px] text-muted-foreground">À la confirmation d'une commande : encours ouvert + commande comparés à la limite du client.</p>
                    </div>
                    <select id="sales-credit-mode" className="min-w-0 max-w-full h-8 rounded-md border border-input bg-background px-2 text-xs" disabled={!canManage}
                      value={form.credit_control_mode} onChange={(e) => setForm((f) => ({ ...f, credit_control_mode: e.target.value }))}>
                      <option value="block">Bloquer (dépassement motivé par un utilisateur habilité)</option>
                      <option value="warn">Avertir seulement</option>
                      <option value="off">Ne pas contrôler</option>
                    </select>
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <Label htmlFor="sales-block-expired" className="text-xs font-medium">Refuser de commander un devis expiré</Label>
                      <p className="text-[11px] text-muted-foreground">Désactivé : un devis dépassé peut encore être transformé en commande.</p>
                    </div>
                    <Switch id="sales-block-expired" aria-label="Refuser de commander un devis expiré" checked={form.block_expired_quotations} disabled={!canManage}
                      onCheckedChange={(v) => setForm((f) => ({ ...f, block_expired_quotations: v }))} />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <Label htmlFor="sales-uninvoiced-control" className="text-xs font-medium">Livraisons non facturées à la clôture</Label>
                      <p className="text-[11px] text-muted-foreground">Dans la concordance des livres et le cockpit de clôture : le coût est sorti du stock, le produit n'est pas encore au grand livre.</p>
                    </div>
                    <select id="sales-uninvoiced-control" className="min-w-0 max-w-full h-8 rounded-md border border-input bg-background px-2 text-xs" disabled={!canManage}
                      value={form.uninvoiced_delivery_control} onChange={(e) => setForm((f) => ({ ...f, uninvoiced_delivery_control: e.target.value }))}>
                      <option value="info">Signaler « à rattacher » (information)</option>
                      <option value="warning">Écart à justifier (avertissement du cockpit de clôture)</option>
                      <option value="off">Ne pas contrôler</option>
                    </select>
                  </div>
                  <fieldset className="space-y-3 border-t border-border pt-4">
                    <legend className="text-xs font-semibold">Impression des pièces</legend>
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <Label htmlFor="sales-print-signatures" className="text-xs font-medium">Cadres de signature</Label>
                        <p className="text-[11px] text-muted-foreground">Bon pour accord sur le devis, signatures sur la commande, le bon de livraison et le retour.</p>
                      </div>
                      <Switch id="sales-print-signatures" aria-label="Cadres de signature" checked={form.print_signatures} disabled={!canManage}
                        onCheckedChange={(v) => setForm((f) => ({ ...f, print_signatures: v }))} />
                    </div>
                    {([["print_quote_terms", "Mentions des devis", "sales-print-quote"], ["print_order_terms", "Mentions des commandes", "sales-print-order"],
                      ["print_delivery_terms", "Mentions des bons de livraison", "sales-print-delivery"]] as const).map(([key, label, id]) => (
                      <div key={key} className="space-y-1.5">
                        <Label htmlFor={id} className="text-xs">{label}</Label>
                        <Textarea id={id} maxLength={2000} rows={2} className="text-xs" disabled={!canManage} value={form[key]}
                          onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} />
                      </div>
                    ))}
                    <p className="text-[11px] text-muted-foreground">Texte libre imprimé sous les totaux ; laissez vide pour ne rien imprimer. Aucune mention n'est imposée.</p>
                  </fieldset>
                  <p className="rounded-md border border-border bg-muted/40 p-3 text-[11px] text-muted-foreground">
                    Les stocks ne sont pas réservés à la confirmation. Leur mouvement est enregistré à la livraison.
                  </p>
                  <Button size="sm" onClick={save} disabled={!canManage || update.isPending}>
                    {update.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : "Enregistrer"}
                  </Button>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="sla">
          <Card className="border-border">
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-sm">Seuils SLA</CardTitle>
              <p className="text-[11px] text-muted-foreground">
                Configure les délais cibles du cycle Quote → SO → DN → Facture.
              </p>
            </CardHeader>
            <CardContent className="p-4 pt-2 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                <Field
                  label="Devis (h)"
                  value={form.sla_quote_hours}
                  onChange={(v) => setForm((f) => ({ ...f, sla_quote_hours: v }))}
                  disabled={!canManage}
                />
                <Field
                  label="Devis → commande (h)"
                  value={form.sla_quote_to_so_hours}
                  onChange={(v) => setForm((f) => ({ ...f, sla_quote_to_so_hours: v }))}
                  disabled={!canManage}
                />
                <Field
                  label="SO → DN (j)"
                  value={form.sla_so_to_dn_days}
                  onChange={(v) => setForm((f) => ({ ...f, sla_so_to_dn_days: v }))}
                  disabled={!canManage}
                />
                <Field
                  label="DN → Facture (j)"
                  value={form.sla_dn_to_invoice_days}
                  onChange={(v) => setForm((f) => ({ ...f, sla_dn_to_invoice_days: v }))}
                  disabled={!canManage}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3">
                <Field
                  label="% Warning"
                  value={form.sla_warning_pct}
                  onChange={(v) => setForm((f) => ({ ...f, sla_warning_pct: v }))}
                  disabled={!canManage}
                />
                <Field
                  label="% Critique"
                  value={form.sla_critical_pct}
                  onChange={(v) => setForm((f) => ({ ...f, sla_critical_pct: v }))}
                  disabled={!canManage}
                />
                <ColorField
                  label="OK"
                  value={form.color_ok}
                  onChange={(v) => setForm((f) => ({ ...f, color_ok: v }))}
                  disabled={!canManage}
                />
                <ColorField
                  label="Warning"
                  value={form.color_warning}
                  onChange={(v) => setForm((f) => ({ ...f, color_warning: v }))}
                  disabled={!canManage}
                />
                <ColorField
                  label="Critique"
                  value={form.color_critical}
                  onChange={(v) => setForm((f) => ({ ...f, color_critical: v }))}
                  disabled={!canManage}
                />
              </div>
              <Button size="sm" onClick={save} disabled={!canManage || update.isPending}>
                {update.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : "Enregistrer SLA"}
              </Button>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="numbering">
          <SalesNumberingSettings />
        </TabsContent>

        <TabsContent value="gl">
          <ModulePostingSettings modules={["AR"]} kinds={["customer"]} />
        </TabsContent>
      </Tabs>
    </PageShell>
  );
}

function SalesNumberingSettings() {
  const { data: series = [], isLoading } = useSalesNumberingSeries();
  const { data: permissions } = useMySalesRoles();
  const update = useUpdateSalesNumberingSeries();
  const canManage = Boolean(permissions?.canSettings);
  const names: Record<SalesNumberingSeries["doc_type"], string> = {
    quotation: "Devis",
    sales_order: "Commande de vente",
    delivery_note: "Bon de livraison",
  };

  return (
    <Card className="border-border">
      <CardHeader className="p-4 pb-2">
        <CardTitle className="text-sm">Séries documentaires par société</CardTitle>
        <p className="text-[11px] text-muted-foreground">
          Les numéros sont attribués par la base. PREFIX, YYYY, YY, MM et # définissent le format ; #### produit un compteur sur quatre chiffres. Une série annuelle doit contenir YYYY ou YY.
        </p>
        {!canManage && <p className="text-xs text-muted-foreground">Seul un administrateur de la société peut modifier les séries.</p>}
      </CardHeader>
      <CardContent className="flex flex-col gap-4 p-4 pt-2">
        {isLoading ? <Loader2 className="size-5 animate-spin text-muted-foreground" /> : series.map((item) => (
          <SeriesRow key={item.doc_type} item={item} name={names[item.doc_type]} onSave={(value) => update.mutate(value)} saving={update.isPending} canManage={canManage} />
        ))}
      </CardContent>
    </Card>
  );
}

function SeriesRow({
  item,
  name,
  onSave,
  saving,
  canManage,
}: {
  item: SalesNumberingSeries;
  name: string;
  onSave: (series: Pick<SalesNumberingSeries, "doc_type" | "prefix" | "format" | "reset_frequency">) => void;
  saving: boolean;
  canManage: boolean;
}) {
  const [prefix, setPrefix] = useState(item.prefix);
  const [format, setFormat] = useState(item.format);
  const [resetFrequency, setResetFrequency] = useState(item.reset_frequency);

  useEffect(() => {
    setPrefix(item.prefix);
    setFormat(item.format);
    setResetFrequency(item.reset_frequency);
  }, [item]);

  return (
    <div className="grid gap-3 rounded-md border border-border p-3 md:grid-cols-[1fr_1fr_2fr_1fr_auto] md:items-end">
      <div className="text-xs font-medium">{name}</div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${item.doc_type}-prefix`} className="text-xs">Préfixe</Label>
        <Input id={`${item.doc_type}-prefix`} value={prefix} onChange={(event) => setPrefix(event.target.value)} className="h-8 text-xs" disabled={!canManage} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${item.doc_type}-format`} className="text-xs">Format</Label>
        <Input id={`${item.doc_type}-format`} value={format} onChange={(event) => setFormat(event.target.value)} className="h-8 text-xs font-mono" disabled={!canManage} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${item.doc_type}-reset`} className="text-xs">Remise à zéro</Label>
        <select id={`${item.doc_type}-reset`} value={resetFrequency} onChange={(event) => setResetFrequency(event.target.value as SalesNumberingSeries["reset_frequency"])} className="min-w-0 max-w-full h-8 rounded-md border border-input bg-background px-2 text-xs" disabled={!canManage}>
          <option value="yearly">Annuelle</option>
          <option value="never">Jamais</option>
        </select>
      </div>
      <Button size="sm" className="h-8 text-xs" disabled={!canManage || saving || !prefix.trim() || !format.trim()} onClick={() => onSave({ doc_type: item.doc_type, prefix, format, reset_frequency: resetFrequency })}>
        Enregistrer
      </Button>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  disabled: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{label}</Label>
      <Input aria-label={label}
        type="number"
        className="h-8 text-xs"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value || 0))}
      />
    </div>
  );
}

function ColorField({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="space-y-1.5">
      <Label className="text-xs">{label}</Label>
      <div className="flex items-center gap-2">
        <input aria-label={label}
          type="color"
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 w-10 rounded border border-input bg-background"
        />
        <Input aria-label={`${label} — code couleur`}
          className="h-8 text-xs font-mono"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    </div>
  );
}
