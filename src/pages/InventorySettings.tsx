import { StockClosingSettings } from "@/components/StockClosingEntries";
import { PriceVarianceSettings, StockReasonSettings } from "@/components/StockReasonSettings";
import { StockOpeningSettings } from "@/components/StockOpeningSettings";
import { StockValuationMethod } from "@/components/StockValuationMethod";
import { StockAccountingModeDialog } from "@/components/StockAccountingModeDialog";
import { PageHeader } from "@/components/PageHeader";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { BookOpen, ClipboardList, FileText, Package, Settings, ShieldCheck } from "lucide-react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { useTranslation } from "react-i18next";
import { InventoryCatalogueSettings } from "@/components/inventory-catalog/InventoryCatalogueSettings";
import { InventoryRolesPanel } from "@/components/InventoryRolesPanel";
import { InventoryCampaignPolicyCard } from "@/components/InventoryCampaignPolicyCard";
import { InventoryCampaignNumberingCard } from "@/components/InventoryCampaignNumberingCard";
import { InventoryCyclePolicyCard } from "@/components/InventoryCyclePolicyCard";
import { ModulePostingSettings } from "@/components/AccountSets";
import { GlTransferPanel } from "@/components/GlTransferPanel";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useTenantId } from "@/hooks/use-tenant";
import { useInventorySettings, useUpdateInventorySettings, useWarehouses, useMyInventoryRoles } from "@/hooks/use-inventory-data";
import { CAMPAIGN_SCOPE_LABEL, type CampaignSettingsItemScope } from "@/lib/inventory-campaign";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";

const SECTION_IDS = ["traitement", "catalogue", "inventaires", "documents", "comptabilite", "droits"] as const;
const sections = lazyValue(() => [
  { id: "traitement", label: tr("inventory:settings.tab_processing"), icon: Settings },
  { id: "catalogue", label: "", icon: Package },
  { id: "inventaires", label: tr("inventory:settings.tab_counts"), icon: ClipboardList },
  { id: "documents", label: tr("inventory:settings.tab_documents"), icon: FileText },
  { id: "comptabilite", label: tr("inventory:settings.tab_accounting"), icon: BookOpen },
  { id: "droits", label: tr("inventory:settings.tab_rights"), icon: ShieldCheck },
]);

function InventorySettingsSections({ tenantId }: { tenantId?: string }) {
  const { t } = useTranslation("common", { keyPrefix: "inventoryCatalogue" });
  useTranslation("inventory");
  const [params, setParams] = useSearchParams();
  const section = SECTION_IDS.find((id) => id === params.get("tab")) ?? SECTION_IDS[0];
  const settings = useInventorySettings();
  const warehouses = useWarehouses();
  const update = useUpdateInventorySettings();
  const { data: perms } = useMyInventoryRoles();
  const canEdit = Boolean(perms?.canSettings);
  const [processing, setProcessing] = useState<{ negative_stock_allowed?: boolean; adjustment_reason_required?: boolean; expired_batch_policy?: string; availability_check?: string; backdated_movements?: string; future_adjustments?: boolean; critical_part_alerts_enabled?: boolean; equipment_stock_control?: string }>({});
  const [depot, setDepot] = useState<string>();
  const [scope, setScope] = useState<CampaignSettingsItemScope>();
  const formsDisabled = !canEdit || !settings.isSuccess || update.isPending;
  const negative = processing.negative_stock_allowed ?? Boolean(settings.data?.negative_stock_allowed ?? false);
  const reasonRequired = processing.adjustment_reason_required ?? Boolean(settings.data?.adjustment_reason_required ?? true);
  // V343 : lots périmés exclus du prélèvement automatique (FEFO) des livraisons, de toutes les sorties, ou jamais.
  const availabilityCheck = processing.availability_check ?? String((settings.data as { availability_check?: string } | undefined)?.availability_check ?? "off");
  // V553 : mouvement daté avant le dernier mouvement de l'article, accepté ou refusé à la saisie.
  const backdated = processing.backdated_movements ?? String((settings.data as { backdated_movements?: string } | undefined)?.backdated_movements ?? "allow");
  // V743 : alertes de la cloche, ajustement daté dans le futur, unités réservées aux équipements inscrits.
  const extra = settings.data as { future_adjustments?: boolean; critical_part_alerts_enabled?: boolean; equipment_stock_control?: string } | undefined;
  const future = processing.future_adjustments ?? extra?.future_adjustments ?? false;
  const criticalAlerts = processing.critical_part_alerts_enabled ?? extra?.critical_part_alerts_enabled ?? true;
  const unitControl = processing.equipment_stock_control ?? extra?.equipment_stock_control ?? "block";
  const expiredPolicy = processing.expired_batch_policy ?? String((settings.data as { expired_batch_policy?: string } | undefined)?.expired_batch_policy ?? "block_deliveries");
  const defaultDepot = depot ?? String(settings.data?.default_warehouse_id ?? "");
  const itemScope = scope ?? (settings.data?.campaign_item_scope as CampaignSettingsItemScope | undefined) ?? "warehouse";
  const autoGl = Boolean(settings.data?.auto_je_on_movement ?? true);

  const readOnly = !canEdit && <p className="text-sm text-muted-foreground">
    {tr("inventory:settings.read_only")}
  </p>;

  return <Tabs value={section} onValueChange={(tab) => setParams({ tab }, { replace: true })} className="space-y-4">
    <TabsList aria-label={tr("inventory:settings.sections")}
      className="h-auto w-full flex-wrap justify-start rounded-none border-b bg-transparent p-0 sm:flex-nowrap sm:overflow-x-auto">
      {sections.map(({ id, label, icon: Icon }) => <TabsTrigger key={id} value={id}
        className="shrink-0 gap-1.5 rounded-none border-b-2 border-transparent px-3 py-2 text-xs data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-primary data-[state=active]:shadow-none">
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />{id === "catalogue" ? t("catalogue") : label}
      </TabsTrigger>)}
    </TabsList>

    {tenantId && settings.isPending && <p role="status" className="text-sm">{tr("inventory:settings.loading")}</p>}
    {settings.isError && <div role="alert" className="text-sm text-destructive">{settings.error.message}{" "}
      <Button size="sm" variant="outline" onClick={() => void settings.refetch()}>{tr("inventory:settings.retry")}</Button></div>}

    <TabsContent value="traitement">
      <Card className="max-w-2xl">
        <CardHeader><CardTitle className="text-sm">{tr("inventory:settings.movement_rules")}</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1">
            <Label htmlFor="inventory-negative">{tr("inventory:settings.negative")}</Label>
            <div className="flex items-center gap-2">
              <Switch id="inventory-negative" checked={negative} disabled={formsDisabled}
                onCheckedChange={(value) => setProcessing({ ...processing, negative_stock_allowed: value })} />
              <span className="text-sm text-muted-foreground">{negative ? tr("inventory:settings.allowed") : tr("inventory:settings.blocked")}</span>
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="inventory-reason-required">{tr("inventory:settings.reason_required")}</Label>
            <div className="flex items-center gap-2">
              <Switch id="inventory-reason-required" checked={reasonRequired} disabled={formsDisabled}
                onCheckedChange={(value) => setProcessing({ ...processing, adjustment_reason_required: value })} />
              <span className="text-sm text-muted-foreground">{reasonRequired ? tr("inventory:settings.mandatory") : tr("inventory:settings.optional")}</span>
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="inventory-expired-policy">{tr("inventory:settings.expired")}</Label>
            <select id="inventory-expired-policy" className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={expiredPolicy} disabled={formsDisabled} onChange={(e) => setProcessing({ ...processing, expired_batch_policy: e.target.value })}>
              <option value="block_deliveries">{tr("inventory:settings.expired_deliveries")}</option>
              <option value="block_all">{tr("inventory:settings.expired_all")}</option>
              <option value="allow">{tr("inventory:settings.expired_allow")}</option>
            </select>
            <p className="text-xs text-muted-foreground">{tr("inventory:settings.fefo")}</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="inventory-availability-check">{tr("inventory:settings.availability")}</Label>
            <select id="inventory-availability-check" className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={availabilityCheck} disabled={formsDisabled} onChange={(e) => setProcessing({ ...processing, availability_check: e.target.value })}>
              <option value="off">{tr("inventory:settings.av_off")}</option>
              <option value="warn">{tr("inventory:settings.av_warn")}</option>
              <option value="block">{tr("inventory:settings.av_block")}</option>
            </select>
            <p className="text-xs text-muted-foreground">{tr("inventory:settings.availability_help")}</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="inventory-backdated">{tr("inventory:settings.backdated")}</Label>
            <select id="inventory-backdated" className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={backdated} disabled={formsDisabled} onChange={(e) => setProcessing({ ...processing, backdated_movements: e.target.value })}>
              <option value="allow">{tr("inventory:settings.backdated_allow")}</option>
              <option value="block">{tr("inventory:settings.backdated_block")}</option>
            </select>
            <p className="text-xs text-muted-foreground">{tr("inventory:settings.backdated_help")}</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="inventory-unit-control">{tr("inventory:settings.units")}</Label>
            <select id="inventory-unit-control" className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              value={unitControl} disabled={formsDisabled} onChange={(e) => setProcessing({ ...processing, equipment_stock_control: e.target.value })}>
              <option value="block">{tr("inventory:settings.units_block")}</option>
              <option value="off">{tr("inventory:settings.units_off")}</option>
            </select>
            <p className="text-xs text-muted-foreground">{tr("inventory:settings.units_help")}</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="inventory-future">{tr("inventory:settings.future")}</Label>
            <div className="flex items-center gap-2">
              <Switch id="inventory-future" checked={future} disabled={formsDisabled}
                onCheckedChange={(value) => setProcessing({ ...processing, future_adjustments: value })} />
              <span className="text-sm text-muted-foreground">{tr("inventory:settings.future_help")}</span>
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="inventory-critical-alerts">{tr("inventory:settings.critical_alerts")}</Label>
            <div className="flex items-center gap-2">
              <Switch id="inventory-critical-alerts" checked={criticalAlerts} disabled={formsDisabled}
                onCheckedChange={(value) => setProcessing({ ...processing, critical_part_alerts_enabled: value })} />
              <span className="text-sm text-muted-foreground">{tr("inventory:settings.critical_alerts_help")}</span>
            </div>
          </div>
          {readOnly}
          <Button size="sm" disabled={formsDisabled || !Object.keys(processing).length}
            onClick={() => update.mutate(processing, { onSuccess: () => setProcessing({}) })}>{tr("inventory:settings.save_processing")}</Button>
        </CardContent>
      </Card>
    </TabsContent>

    <TabsContent value="catalogue"><InventoryCatalogueSettings /></TabsContent>

    <TabsContent value="inventaires" className="grid items-start gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader><CardTitle className="text-sm">{tr("inventory:settings.campaign_prep")}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <Label htmlFor="inventory-default-depot">{tr("inventory:settings.default_depot")}</Label>
          <select id="inventory-default-depot" className="min-w-0 max-w-full block h-9 w-full rounded-md border border-input bg-background px-2"
            value={defaultDepot} disabled={formsDisabled || !warehouses.isSuccess} onChange={(event) => setDepot(event.target.value)}>
            <option value="">{tr("inventory:settings.no_default_depot")}</option>
            {(warehouses.data ?? []).map((warehouse) => <option key={warehouse.id} value={warehouse.id}>
              {warehouse.code} — {warehouse.name}
            </option>)}
          </select>
          {warehouses.isError && <p role="alert">{tr("inventory:settings.depots_error")}</p>}
          <Label htmlFor="inventory-default-scope">{tr("inventory:settings.default_scope")}</Label>
          <select id="inventory-default-scope" className="min-w-0 max-w-full block h-9 w-full rounded-md border border-input bg-background px-2"
            value={itemScope} disabled={formsDisabled} onChange={(event) => setScope(event.target.value as CampaignSettingsItemScope)}>
            {Object.entries(CAMPAIGN_SCOPE_LABEL).filter(([value]) => value !== "cycle")
              .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
          <p className="text-sm text-muted-foreground">
            {tr("inventory:settings.scope_help")}
          </p>
          {readOnly}
          <Button size="sm" disabled={formsDisabled || (depot !== undefined && !warehouses.isSuccess) || (depot === undefined && scope === undefined)}
            onClick={() => update.mutate({
              ...(depot !== undefined ? { default_warehouse_id: defaultDepot || null } : {}),
              ...(scope !== undefined ? { campaign_item_scope: itemScope } : {}),
            }, { onSuccess: () => { setDepot(undefined); setScope(undefined); } })}>
            {tr("inventory:settings.save_prep")}
          </Button>
          <p className="text-sm"><Link className="text-primary underline" to="/inventory/transactions?tab=campaign-catalog">{tr("inventory:settings.open_catalog")}</Link></p>
        </CardContent>
      </Card>
      {canEdit && tenantId && <InventoryCampaignPolicyCard tenantId={tenantId} />}
      {canEdit && tenantId && <InventoryCyclePolicyCard tenantId={tenantId} />}
    </TabsContent>

    <TabsContent value="documents" className="max-w-2xl">
      {canEdit && tenantId ? <InventoryCampaignNumberingCard tenantId={tenantId} /> : readOnly}
    </TabsContent>

    <TabsContent value="comptabilite" className="grid items-start gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader><CardTitle className="text-sm">{tr("inventory:settings.accounting")}</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm"><span className="font-medium">{autoGl ? tr("inventory:settings.permanent") : tr("inventory:settings.periodic")}</span>
            {autoGl && <span className="text-muted-foreground"> · {tr("inventory:settings.permanent_on")}</span>}</p>
          <p className="text-sm text-muted-foreground">{tr("inventory:settings.accounting_help")}</p>
          {readOnly}
          <StockAccountingModeDialog permanent={autoGl} disabled={formsDisabled} />
          <StockValuationMethod disabled={formsDisabled} />
        </CardContent>
      </Card>
      <StockOpeningSettings disabled={formsDisabled} />
      <StockClosingSettings disabled={formsDisabled} />
      <PriceVarianceSettings disabled={formsDisabled} />
      <StockReasonSettings disabled={formsDisabled} />
      <ModulePostingSettings modules={["STK"]} kinds={["item"]} />
      <div className="min-w-0 lg:col-span-2"><GlTransferPanel module="INVENTORY" /></div>
    </TabsContent>

    <TabsContent value="droits"><InventoryRolesPanel /></TabsContent>
  </Tabs>;
}

export default function InventorySettings() {
  useTranslation("inventory");
  const { data: tenantId } = useTenantId();
  return <PageShell>
    <Breadcrumb items={[{ label: tr("inventory:control.bc_stocks") }, { label: tr("inventory:control.bc_module"), href: "/inventory" }, { label: tr("inventory:settings.bc_settings") }]} />
    <GuidanceBanner title={tr("inventory:settings.title")}
      description={tr("inventory:settings.banner")} />
    <PageHeader title={tr("inventory:settings.title")} />
    <InventorySettingsSections key={tenantId ?? ""} tenantId={tenantId} />
  </PageShell>;
}
