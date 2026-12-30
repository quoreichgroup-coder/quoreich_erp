import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { GlTransferPanel } from "@/components/GlTransferPanel";
import { PageHeader } from "@/components/PageHeader";
import { useState, useEffect, useRef } from "react";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { ApprovalThresholdsEditor } from "@/components/ApprovalThresholdsEditor";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Settings, BookOpen, Users, Tag, Link, Scale, Timer, ShieldCheck, Printer, Ship } from "lucide-react";
import { ImportSettingsPanel } from "@/components/ImportProcess";
import { PurchasePrintSettings } from "@/components/PurchasePrintSettings";
import { ProcurementControlSettings } from "@/components/ProcurementControlSettings";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ModulePostingSettings, PostingPendingNotice } from "@/components/AccountSets";
import {
  useProcurementSettings,
  useUpdateProcurementSettings,
  useProcurementThresholds,
} from "@/hooks/use-procurement-data";

const tabs = lazyValue(() => [
  { id: "general", label: tr("procurement:settings.general"), icon: Settings },
  { id: "controls", label: tr("procurement:shared.controls_and_follow_up"), icon: ShieldCheck },
  { id: "threeway", label: tr("procurement:shared.three_way_matching"), icon: Scale },
  { id: "sla", label: tr("procurement:settings.target_times"), icon: Timer },
  { id: "approval", label: tr("procurement:settings.approval_levels"), icon: Users },
  { id: "glposting", label: tr("procurement:settings.posting"), icon: BookOpen },
  { id: "printing", label: tr("procurement:settings.printing"), icon: Printer },
  { id: "international", label: tr("procurement:settings.international_purchasing"), icon: Ship },
]);




export default function ProcurementSettings() {
  const { t } = useTranslation("procurement");
  const base = useBaseCurrency();
  // ?tab= honoré (lien « Paramètres → Achats internationaux » depuis les dossiers d'import).
  const [activeTab, setActiveTab] = useState(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    return tabs.some((x) => x.id === t) ? t! : "general";
  });
  const { data: settings } = useProcurementSettings();
  const update = useUpdateProcurementSettings();
  const { data: thresholds } = useProcurementThresholds();

  const [tolPct, setTolPct] = useState<number>(2);
  const [tolAmt, setTolAmt] = useState<number>(5000);
  const [reqPR, setReqPR] = useState(true);
  const [reqGR, setReqGR] = useState(true);

  // SLA
  const [slaPR, setSlaPR] = useState<number>(48);
  const [slaPRPO, setSlaPRPO] = useState<number>(24);
  const [slaPOGR, setSlaPOGR] = useState<number>(14);
  const [slaGRAP, setSlaGRAP] = useState<number>(7);
  const [warnPct, setWarnPct] = useState<number>(80);
  const [critPct, setCritPct] = useState<number>(100);
  const [colorOk, setColorOk] = useState<string>("#16a34a");
  const [colorWarn, setColorWarn] = useState<string>("#f59e0b");
  const [colorCrit, setColorCrit] = useState<string>("#dc2626");


  // Une seule copie par ligne de réglages : une relecture en arrière-plan n'efface pas une saisie en cours.
  const loadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (settings && loadedFor.current !== (settings.id ?? "row")) {
      loadedFor.current = settings.id ?? "row";
      setTolPct(Number(settings.three_way_tolerance_pct ?? 2));
      setTolAmt(Number(settings.three_way_tolerance_amount ?? 5000));
      setReqPR(!!settings.require_pr_before_po);
      setReqGR(!!settings.require_gr_before_ap);
      setSlaPR(Number(settings.sla_pr_hours ?? 48));
      setSlaPRPO(Number(settings.sla_pr_to_po_hours ?? 24));
      setSlaPOGR(Number(settings.sla_po_to_gr_days ?? 14));
      setSlaGRAP(Number(settings.sla_gr_to_ap_days ?? 7));
      setWarnPct(Number(settings.sla_warning_pct ?? 80));
      setCritPct(Number(settings.sla_critical_pct ?? 100));
      setColorOk(settings.sla_color_ok ?? "#16a34a");
      setColorWarn(settings.sla_color_warning ?? "#f59e0b");
      setColorCrit(settings.sla_color_critical ?? "#dc2626");
    }
  }, [settings]);

  const save3WM = () => {
    if (!settings?.id) return;
    update.mutate({
      id: settings.id,
      three_way_tolerance_pct: tolPct,
      three_way_tolerance_amount: tolAmt,
      require_pr_before_po: reqPR,
      require_gr_before_ap: reqGR,
    });
  };

  const saveSLA = () => {
    if (!settings?.id) return;
    if (warnPct < 0 || warnPct > 100 || critPct < 0 || critPct > 200) {
      return; // basic guard
    }
    update.mutate({
      id: settings.id,
      sla_pr_hours: slaPR,
      sla_pr_to_po_hours: slaPRPO,
      sla_po_to_gr_days: slaPOGR,
      sla_gr_to_ap_days: slaGRAP,
      sla_warning_pct: warnPct,
      sla_critical_pct: critPct,
      sla_color_ok: colorOk,
      sla_color_warning: colorWarn,
      sla_color_critical: colorCrit,
    });
  };


  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("shared.finance") }, { label: t("shared.procurement"), href: "/procurement" }, { label: t("settings.settings") }]} />
      <GuidanceBanner title={t("settings.purchasing_settings")} description={t("settings.three_way_matching_tolerances_approval")} />

      <PageHeader title={t("settings.purchasing_settings")} />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="min-w-0 space-y-4"><TabsList aria-label={t("settings.purchasing_settings_sections")} className="mb-4">{tabs.map(t => <TabsTrigger key={t.id} value={t.id} className="gap-1.5"><t.icon className="size-3.5" aria-hidden="true" />{t.label}</TabsTrigger>)}</TabsList>

      <TabsContent value="controls"><ProcurementControlSettings /></TabsContent>
      <TabsContent value="international"><ImportSettingsPanel embedded /></TabsContent>

      <TabsContent value="general"><Card className="border-border max-w-2xl">
          <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("settings.control_rules")}</CardTitle></CardHeader>
          <CardContent className="p-4 pt-0 space-y-3">
            <div className="flex items-center justify-between p-3 border border-border rounded">
              <div>
                <Label className="text-xs font-medium">{t("settings.require_approved_pr_before_po")}</Label>
                <p className="text-[11px] text-muted-foreground">{t("settings.blocks_creation_approval_po_without")}</p>
              </div>
              <Switch checked={reqPR} onCheckedChange={setReqPR} aria-label={t("settings.require_approved_pr_before_po")} />
            </div>
            <div className="flex items-center justify-between p-3 border border-border rounded">
              <div>
                <Label className="text-xs font-medium">{t("settings.require_gr_before_ap_invoice")}</Label>
                <p className="text-[11px] text-muted-foreground">{t("settings.prevents_invoice_being_entered_without")}</p>
              </div>
              <Switch checked={reqGR} onCheckedChange={setReqGR} aria-label={t("settings.require_gr_before_ap_invoice")} />
            </div>
            <Button size="sm" onClick={save3WM} disabled={update.isPending}>{t("common:actions.save")}</Button>
          </CardContent>
        </Card></TabsContent>

      <TabsContent value="threeway"><Card className="border-border max-w-xl">
          <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("settings.three_way_matching_tolerance")}</CardTitle></CardHeader>
          <CardContent className="p-4 pt-0 space-y-3">
            <div>
              <Label className="text-xs">{t("settings.tolerance_pct")}</Label>
              <Input aria-label={t("settings.tolerance_pct")} type="number" step="0.1" value={tolPct} onChange={(e) => setTolPct(Number(e.target.value))} className="h-8 text-xs" />
            </div>
            <div>
              <Label className="text-xs">{t("settings.minimum_tolerance", { base })}</Label>
              <Input aria-label={t("settings.minimum_tolerance", { base })} type="number" value={tolAmt} onChange={(e) => setTolAmt(Number(e.target.value))} className="h-8 text-xs" />
              <p className="text-[11px] text-muted-foreground mt-1">{t("settings.tolerance_applied_max_minimum_total")}</p>
            </div>
            <Button size="sm" onClick={save3WM} disabled={update.isPending}>{t("common:actions.save")}</Button>
          </CardContent>
        </Card></TabsContent>

      <TabsContent value="sla"><Card className="border-border max-w-3xl">
          <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("settings.purchasing_processing_times")}</CardTitle></CardHeader>
          <CardContent className="p-4 pt-0 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
              <div>
                <Label className="text-xs">{t("settings.pr_cycle_h")}</Label>
                <Input aria-label={t("settings.pr_cycle_h")} type="number" min={1} value={slaPR} onChange={(e) => setSlaPR(Number(e.target.value))} className="h-8 text-xs" />
              </div>
              <div>
                <Label className="text-xs">{t("settings.pr_to_po_h")}</Label>
                <Input aria-label={t("settings.pr_to_po_h")} type="number" min={1} value={slaPRPO} onChange={(e) => setSlaPRPO(Number(e.target.value))} className="h-8 text-xs" />
              </div>
              <div>
                <Label className="text-xs">{t("settings.po_to_gr_days")}</Label>
                <Input aria-label={t("settings.po_to_gr_days")} type="number" min={1} value={slaPOGR} onChange={(e) => setSlaPOGR(Number(e.target.value))} className="h-8 text-xs" />
              </div>
              <div>
                <Label className="text-xs">{t("settings.gr_to_ap_days")}</Label>
                <Input aria-label={t("settings.gr_to_ap_days")} type="number" min={1} value={slaGRAP} onChange={(e) => setSlaGRAP(Number(e.target.value))} className="h-8 text-xs" />
              </div>
            </div>

            <div className="border-t border-border pt-3">
              <p className="text-xs font-medium mb-2">{t("settings.colour_thresholds")}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <Label className="text-xs">{t("settings.warning_threshold_pct_target_time")}</Label>
                  <Input aria-label={t("settings.warning_threshold_pct_target_time")} type="number" min={0} max={100} value={warnPct} onChange={(e) => setWarnPct(Number(e.target.value))} className="h-8 text-xs" />
                </div>
                <div>
                  <Label className="text-xs">{t("settings.critical_threshold_pct_target_time")}</Label>
                  <Input aria-label={t("settings.critical_threshold_pct_target_time")} type="number" min={0} max={200} value={critPct} onChange={(e) => setCritPct(Number(e.target.value))} className="h-8 text-xs" />
                </div>
              </div>
              <p className="text-[11px] text-muted-foreground mt-1">
                {t("settings.green_pct_orange_between_pct", { warn_pct: warnPct, crit_pct: critPct })}
              </p>
            </div>

            <div className="border-t border-border pt-3">
              <p className="text-xs font-medium mb-2">{t("settings.colours")}</p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <Label className="text-xs">{t("shared.ok")}</Label>
                  <div className="flex items-center gap-2">
                    <Input aria-label={t("settings.colour_ok_status")} type="color" value={colorOk} onChange={(e) => setColorOk(e.target.value)} className="h-8 w-12 p-1" />
                    <span className="text-[11px] font-mono">{colorOk}</span>
                  </div>
                </div>
                <div>
                  <Label className="text-xs">{t("settings.warning")}</Label>
                  <div className="flex items-center gap-2">
                    <Input aria-label={t("settings.colour_warning_status")} type="color" value={colorWarn} onChange={(e) => setColorWarn(e.target.value)} className="h-8 w-12 p-1" />
                    <span className="text-[11px] font-mono">{colorWarn}</span>
                  </div>
                </div>
                <div>
                  <Label className="text-xs">{t("settings.critical")}</Label>
                  <div className="flex items-center gap-2">
                    <Input aria-label={t("settings.colour_critical_status")} type="color" value={colorCrit} onChange={(e) => setColorCrit(e.target.value)} className="h-8 w-12 p-1" />
                    <span className="text-[11px] font-mono">{colorCrit}</span>
                  </div>
                </div>
              </div>
            </div>

            <Button size="sm" onClick={saveSLA} disabled={update.isPending}>{t("settings.save_sla")}</Button>
          </CardContent>
        </Card></TabsContent>

      <TabsContent value="approval"><ApprovalThresholdsEditor kind="procurement" /></TabsContent>

      <TabsContent value="printing"><PurchasePrintSettings scope="procurement" /></TabsContent>

      <TabsContent value="glposting"><div className="flex flex-col gap-4"><ModulePostingSettings modules={["AP", "STK"]} kinds={["supplier", "item"]} /><GlTransferPanel module="PURCHASING" /></div></TabsContent>


    </Tabs>
    </PageShell>
  );
}
