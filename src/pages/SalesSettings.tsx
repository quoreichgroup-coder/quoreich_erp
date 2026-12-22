import { PageHeader } from "@/components/PageHeader";
import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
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
  const { t } = useTranslation("sales");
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
      <Breadcrumb items={[{ label: t("settings.crumb_finance") }, { label: t("settings.crumb_sales"), href: "/sales" }, { label: t("settings.crumb_settings") }]} />
      <GuidanceBanner
        title={t("settings.title")}
        description={t("settings.guidance")}
      />

      <PageHeader title={t("settings.title")} />

      <Tabs defaultValue="general">
        <TabsList className="mb-3">
          <TabsTrigger value="general" className="gap-1.5">
            <Settings className="w-3.5 h-3.5" />
            {t("settings.tab_general")}
          </TabsTrigger>
          <TabsTrigger value="sla" className="gap-1.5">
            <Clock className="w-3.5 h-3.5" />
            {t("settings.tab_sla")}
          </TabsTrigger>
          <TabsTrigger value="numbering" className="gap-1.5">
            <Hash className="w-3.5 h-3.5" />
            {t("settings.tab_numbering")}
          </TabsTrigger>
          <TabsTrigger value="gl" className="gap-1.5">
            <Calculator className="w-3.5 h-3.5" />
            {t("settings.tab_posting")}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="general">
          <Card className="border-border">
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-sm">{t("settings.flow_title")}</CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-2 space-y-4 max-w-xl">
              {isLoading ? (
                <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
              ) : (
                <>
                  {!canManage && <p className="text-xs text-muted-foreground">{t("settings.read_only")}</p>}
                  <div className="flex items-center justify-between">
                    <div>
                      <Label className="text-xs font-medium">
                        {t("settings.auto_invoice")}
                      </Label>
                      <p className="text-[11px] text-muted-foreground">
                        {t("settings.auto_invoice_hint")}
                      </p>
                    </div>
                    <Switch aria-label={t("settings.auto_invoice")}
                      checked={form.auto_invoice_on_delivery}
                      disabled={!canManage}
                      onCheckedChange={(v) =>
                        setForm((f) => ({ ...f, auto_invoice_on_delivery: v }))
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <Label htmlFor="sales-credit-mode" className="text-xs font-medium">{t("settings.credit_control")}</Label>
                      <p className="text-[11px] text-muted-foreground">{t("settings.credit_control_hint")}</p>
                    </div>
                    <select id="sales-credit-mode" className="min-w-0 max-w-full h-8 rounded-md border border-input bg-background px-2 text-xs" disabled={!canManage}
                      value={form.credit_control_mode} onChange={(e) => setForm((f) => ({ ...f, credit_control_mode: e.target.value }))}>
                      <option value="block">{t("settings.credit_block")}</option>
                      <option value="warn">{t("settings.credit_warn")}</option>
                      <option value="off">{t("settings.no_control")}</option>
                    </select>
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <Label htmlFor="sales-block-expired" className="text-xs font-medium">{t("settings.block_expired")}</Label>
                      <p className="text-[11px] text-muted-foreground">{t("settings.block_expired_hint")}</p>
                    </div>
                    <Switch id="sales-block-expired" aria-label={t("settings.block_expired")} checked={form.block_expired_quotations} disabled={!canManage}
                      onCheckedChange={(v) => setForm((f) => ({ ...f, block_expired_quotations: v }))} />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <Label htmlFor="sales-uninvoiced-control" className="text-xs font-medium">{t("settings.uninvoiced")}</Label>
                      <p className="text-[11px] text-muted-foreground">{t("settings.uninvoiced_hint")}</p>
                    </div>
                    <select id="sales-uninvoiced-control" className="min-w-0 max-w-full h-8 rounded-md border border-input bg-background px-2 text-xs" disabled={!canManage}
                      value={form.uninvoiced_delivery_control} onChange={(e) => setForm((f) => ({ ...f, uninvoiced_delivery_control: e.target.value }))}>
                      <option value="info">{t("settings.uninvoiced_info")}</option>
                      <option value="warning">{t("settings.uninvoiced_warning")}</option>
                      <option value="off">{t("settings.no_control")}</option>
                    </select>
                  </div>
                  <fieldset className="space-y-3 border-t border-border pt-4">
                    <legend className="text-xs font-semibold">{t("settings.print_title")}</legend>
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <Label htmlFor="sales-print-signatures" className="text-xs font-medium">{t("settings.print_signatures")}</Label>
                        <p className="text-[11px] text-muted-foreground">{t("settings.print_signatures_hint")}</p>
                      </div>
                      <Switch id="sales-print-signatures" aria-label={t("settings.print_signatures")} checked={form.print_signatures} disabled={!canManage}
                        onCheckedChange={(v) => setForm((f) => ({ ...f, print_signatures: v }))} />
                    </div>
                    {([["print_quote_terms", t("settings.quote_terms"), "sales-print-quote"], ["print_order_terms", t("settings.order_terms"), "sales-print-order"],
                      ["print_delivery_terms", t("settings.delivery_terms"), "sales-print-delivery"]] as const).map(([key, label, id]) => (
                      <div key={key} className="space-y-1.5">
                        <Label htmlFor={id} className="text-xs">{label}</Label>
                        <Textarea id={id} maxLength={2000} rows={2} className="text-xs" disabled={!canManage} value={form[key]}
                          onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} />
                      </div>
                    ))}
                    <p className="text-[11px] text-muted-foreground">{t("settings.terms_hint")}</p>
                  </fieldset>
                  <p className="rounded-md border border-border bg-muted/40 p-3 text-[11px] text-muted-foreground">
                    {t("settings.stock_note")}
                  </p>
                  <Button size="sm" onClick={save} disabled={!canManage || update.isPending}>
                    {update.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : t("settings.save")}
                  </Button>
                </>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="sla">
          <Card className="border-border">
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-sm">{t("settings.sla_title")}</CardTitle>
              <p className="text-[11px] text-muted-foreground">
                {t("settings.sla_hint")}
              </p>
            </CardHeader>
            <CardContent className="p-4 pt-2 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                <Field
                  label={t("settings.sla_quote")}
                  value={form.sla_quote_hours}
                  onChange={(v) => setForm((f) => ({ ...f, sla_quote_hours: v }))}
                  disabled={!canManage}
                />
                <Field
                  label={t("settings.sla_quote_to_order")}
                  value={form.sla_quote_to_so_hours}
                  onChange={(v) => setForm((f) => ({ ...f, sla_quote_to_so_hours: v }))}
                  disabled={!canManage}
                />
                <Field
                  label={t("settings.sla_order_to_delivery")}
                  value={form.sla_so_to_dn_days}
                  onChange={(v) => setForm((f) => ({ ...f, sla_so_to_dn_days: v }))}
                  disabled={!canManage}
                />
                <Field
                  label={t("settings.sla_delivery_to_invoice")}
                  value={form.sla_dn_to_invoice_days}
                  onChange={(v) => setForm((f) => ({ ...f, sla_dn_to_invoice_days: v }))}
                  disabled={!canManage}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3">
                <Field
                  label={t("settings.sla_warning_pct")}
                  value={form.sla_warning_pct}
                  onChange={(v) => setForm((f) => ({ ...f, sla_warning_pct: v }))}
                  disabled={!canManage}
                />
                <Field
                  label={t("settings.sla_critical_pct")}
                  value={form.sla_critical_pct}
                  onChange={(v) => setForm((f) => ({ ...f, sla_critical_pct: v }))}
                  disabled={!canManage}
                />
                <ColorField
                  label={t("settings.color_ok")}
                  value={form.color_ok}
                  onChange={(v) => setForm((f) => ({ ...f, color_ok: v }))}
                  disabled={!canManage}
                />
                <ColorField
                  label={t("settings.color_warning")}
                  value={form.color_warning}
                  onChange={(v) => setForm((f) => ({ ...f, color_warning: v }))}
                  disabled={!canManage}
                />
                <ColorField
                  label={t("settings.color_critical")}
                  value={form.color_critical}
                  onChange={(v) => setForm((f) => ({ ...f, color_critical: v }))}
                  disabled={!canManage}
                />
              </div>
              <Button size="sm" onClick={save} disabled={!canManage || update.isPending}>
                {update.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : t("settings.save_sla")}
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
  const { t } = useTranslation("sales");
  const { data: series = [], isLoading } = useSalesNumberingSeries();
  const { data: permissions } = useMySalesRoles();
  const update = useUpdateSalesNumberingSeries();
  const canManage = Boolean(permissions?.canSettings);
  const names: Record<SalesNumberingSeries["doc_type"], string> = {
    quotation: t("settings.doc_quotation"),
    sales_order: t("settings.doc_sales_order"),
    delivery_note: t("settings.doc_delivery_note"),
  };

  return (
    <Card className="border-border">
      <CardHeader className="p-4 pb-2">
        <CardTitle className="text-sm">{t("settings.series_title")}</CardTitle>
        <p className="text-[11px] text-muted-foreground">
          {t("settings.series_hint")}
        </p>
        {!canManage && <p className="text-xs text-muted-foreground">{t("settings.series_read_only")}</p>}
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
  const { t } = useTranslation("sales");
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
        <Label htmlFor={`${item.doc_type}-prefix`} className="text-xs">{t("settings.prefix")}</Label>
        <Input id={`${item.doc_type}-prefix`} value={prefix} onChange={(event) => setPrefix(event.target.value)} className="h-8 text-xs" disabled={!canManage} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${item.doc_type}-format`} className="text-xs">{t("settings.format")}</Label>
        <Input id={`${item.doc_type}-format`} value={format} onChange={(event) => setFormat(event.target.value)} className="h-8 text-xs font-mono" disabled={!canManage} />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${item.doc_type}-reset`} className="text-xs">{t("settings.reset")}</Label>
        <select id={`${item.doc_type}-reset`} value={resetFrequency} onChange={(event) => setResetFrequency(event.target.value as SalesNumberingSeries["reset_frequency"])} className="min-w-0 max-w-full h-8 rounded-md border border-input bg-background px-2 text-xs" disabled={!canManage}>
          <option value="yearly">{t("settings.reset_yearly")}</option>
          <option value="never">{t("settings.reset_never")}</option>
        </select>
      </div>
      <Button size="sm" className="h-8 text-xs" disabled={!canManage || saving || !prefix.trim() || !format.trim()} onClick={() => onSave({ doc_type: item.doc_type, prefix, format, reset_frequency: resetFrequency })}>
        {t("settings.save")}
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
  const { t } = useTranslation("sales");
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
        <Input aria-label={t("settings.color_code", { label })}
          className="h-8 text-xs font-mono"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
    </div>
  );
}
