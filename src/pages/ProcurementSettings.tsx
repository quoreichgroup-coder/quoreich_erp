import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { GlTransferPanel } from "@/components/GlTransferPanel";
import { PageHeader } from "@/components/PageHeader";
import { Suspense, useState, useEffect, useRef } from "react";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { DelegationSetting } from "@/components/ApprovalDelegations";
import { ProcurementSeparationSetting } from "@/components/ApprovalSeparationSetting";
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
import { PurchaseEmailSettingsCard } from "@/components/PurchaseOrderEmail";
import { PortalSettingsCard } from "@/components/SupplierPortalAccess";
import { Settings, BookOpen, Users, Handshake, Tag, Link, Scale, Timer, ShieldCheck, Printer, Ship, Mail } from "lucide-react";
import { ImportSettingsPanel } from "@/components/ImportProcess";
import { RfqSettingsCard } from "@/components/PurchasingReferenceSettings";
import { PurchasePrintSettings } from "@/components/PurchasePrintSettings";
import { PurchaseContractSettingsCard, SupplierScoreSettingsCard } from "@/components/PurchaseEvaluationSettings";
import { PurchasingAlertsCard } from "@/components/PurchasingAlertSettings";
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
  { id: "email", label: tr("procurement:settings.email_tab"), icon: Mail },
  { id: "portal", label: tr("procurement:portal.tab"), icon: Handshake },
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
    update.mutate({
      id: settings.id,
      sla_pr_hours: slaPR,
      sla_pr_to_po_hours: slaPRPO,
      sla_po_to_gr_days: slaPOGR,
      sla_gr_to_ap_days: slaGRAP,
    });
  };


  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("shared.finance") }, { label: t("shared.procurement"), href: "/procurement" }, { label: t("settings.settings") }]} />
      <GuidanceBanner title={t("settings.purchasing_settings")} description={t("settings.three_way_matching_tolerances_approval")} />

      <PageHeader title={t("settings.purchasing_settings")} />

      <Tabs value={activeTab} onValueChange={setActiveTab} className="min-w-0 space-y-4"><TabsList aria-label={t("settings.purchasing_settings_sections")} className="mb-4">{tabs.map(t => <TabsTrigger key={t.id} value={t.id} className="gap-1.5"><t.icon className="size-3.5" aria-hidden="true" />{t.label}</TabsTrigger>)}</TabsList>
      {/* Les textes d'une section arrivent à son ouverture : seule la section attend, sinon toute la page disparaît et l'onglet perd le focus. */}
      <Suspense fallback={null}>

      <TabsContent value="controls" className="space-y-4"><ProcurementControlSettings /><RfqSettingsCard /><PurchaseContractSettingsCard /><SupplierScoreSettingsCard /><PurchasingAlertsCard /></TabsContent>
      <TabsContent value="email"><PurchaseEmailSettingsCard /></TabsContent>
      <TabsContent value="portal"><PortalSettingsCard /></TabsContent>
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

            <Button size="sm" onClick={saveSLA} disabled={update.isPending}>{t("settings.save_sla")}</Button>
          </CardContent>
        </Card></TabsContent>

      <TabsContent value="approval"><ProcurementSeparationSetting /><DelegationSetting /><ApprovalThresholdsEditor kind="procurement" /></TabsContent>

      <TabsContent value="printing"><PurchasePrintSettings scope="procurement" /></TabsContent>

      <TabsContent value="glposting"><div className="flex flex-col gap-4"><ModulePostingSettings modules={["AP", "STK"]} kinds={["supplier", "item"]} /><GlTransferPanel module="PURCHASING" /></div></TabsContent>


      </Suspense>
    </Tabs>
    </PageShell>
  );
}
