import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { UnsavedZone, useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useAPGeneralSettings, useUpdateAPGeneralSettings } from "@/hooks/use-ap-data";
import { useMyAccess } from "@/hooks/use-my-access";
import { useProcurementSettings, useUpdateProcurementSettings } from "@/hooks/use-procurement-data";

/* Alertes de la cloche (V624) : une carte par module, enregistrée seule ; un délai vide coupe l'alerte. */
const validPercent = (value: string) => value === "" || (Number(value) >= 1 && Number(value) <= 100);
const validDays = (value: string) => value === "" || (Number.isInteger(Number(value)) && Number(value) >= 0 && Number(value) <= 365);
const toDays = (value: string) => (value === "" ? null : Number(value));
const fromDays = (value: number | null | undefined) => (value == null ? "" : String(value));

function AlertsCard({ canEdit, right, pending, valid, onSave, children }: { canEdit: boolean; right: string; pending: boolean; valid: boolean; onSave: () => void; children: ReactNode }) {
  const { t } = useTranslation(["procurement", "maintenance"]);
  return <Card className="max-w-2xl border-border" data-testid="alert-settings">
    <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("controls.alerts_title")}</CardTitle></CardHeader>
    <CardContent className="space-y-3 p-4 pt-0">
      <p className="text-xs text-muted-foreground">{t("controls.alerts_help")}</p>
      {!canEdit && <p className="text-xs text-muted-foreground">{t("controls.alerts_read_only", { right })}</p>}
      {children}
      {!valid && <p role="alert" className="text-xs text-destructive">{t("controls.alert_days_range")}</p>}
      {canEdit && <Button size="sm" className="max-md:min-h-11" disabled={!valid || pending} onClick={onSave}>{t("controls.alerts_save")}</Button>}
    </CardContent>
  </Card>;
}

function Days({ id, label, help, value, disabled, onChange, max = 365 }: { max?: number; id: string; label: string; help: string; value: string; disabled: boolean; onChange: (value: string) => void }) {
  return <div className="space-y-1.5"><Label htmlFor={id} className="text-xs">{label}</Label>
    <Input id={id} type="number" min={0} max={max} aria-describedby={`${id}-help`} className="h-11 text-base sm:h-8 sm:w-40 sm:text-xs" value={value} disabled={disabled} onChange={(event) => onChange(event.target.value)} />
    <p id={`${id}-help`} className="text-xs text-muted-foreground">{help}</p></div>;
}

function PurchasingForm({ settings, canEdit }: { settings: any; canEdit: boolean }) {
  const { t } = useTranslation("procurement");
  const zone = useUnsavedZone();
  const update = useUpdateProcurementSettings();
  const [orders, setOrders] = useState<boolean>(settings.alert_late_orders ?? true);
  const [shipments, setShipments] = useState<boolean>(settings.alert_late_shipments ?? true);
  const [days, setDays] = useState(fromDays(settings.alert_missing_document_days));
  const [contractDays, setContractDays] = useState(fromDays(settings.alert_contract_days));
  const [contractPct, setContractPct] = useState(fromDays(settings.alert_contract_pct));
  const row = (id: string, label: string, help: string, checked: boolean, set: (value: boolean) => void) => <div className="flex items-center justify-between gap-3 rounded border border-border p-3">
    <div><Label htmlFor={id} className="text-xs font-medium">{label}</Label><p className="text-xs text-muted-foreground">{help}</p></div>
    <Switch id={id} checked={checked} onCheckedChange={set} disabled={!canEdit} aria-label={label} /></div>;
  return <AlertsCard canEdit={canEdit} right="procurement.settings" pending={update.isPending} valid={validDays(days) && validDays(contractDays) && validPercent(contractPct)}
    onSave={() => update.mutate({ id: settings.id, alert_late_orders: orders, alert_late_shipments: shipments, alert_missing_document_days: toDays(days), alert_contract_days: toDays(contractDays), alert_contract_pct: toDays(contractPct) }, { onSuccess: zone.saved })}>
    {row("set-alert-orders", t("controls.alert_late_orders"), t("controls.alert_late_orders_help"), orders, setOrders)}
    {row("set-alert-shipments", t("controls.alert_late_shipments"), t("controls.alert_late_shipments_help"), shipments, setShipments)}
    <Days id="set-alert-documents" label={t("controls.alert_documents")} help={t("controls.alert_documents_help")} value={days} disabled={!canEdit} onChange={setDays} />
    <Days id="set-alert-contract-days" label={t("controls.alert_contract_days")} help={t("controls.alert_contract_days_help")} value={contractDays} disabled={!canEdit} onChange={setContractDays} />
    <Days id="set-alert-contract-pct" max={100} label={t("controls.alert_contract_pct")} help={t("controls.alert_contract_pct_help")} value={contractPct} disabled={!canEdit} onChange={setContractPct} />
  </AlertsCard>;
}

export function PurchasingAlertsCard() {
  const { data: settings } = useProcurementSettings();
  const { data: access } = useMyAccess();
  if (!settings?.id) return null;
  return <UnsavedZone className="block" version={`${settings.alert_late_orders}|${settings.alert_late_shipments}|${settings.alert_missing_document_days}|${settings.alert_contract_days}|${settings.alert_contract_pct}`}>
    <PurchasingForm settings={settings} canEdit={(access?.permissions ?? []).includes("procurement.settings")} /></UnsavedZone>;
}

function PayablesForm({ value, canEdit }: { value: number | null; canEdit: boolean }) {
  const { t } = useTranslation("payables");
  const zone = useUnsavedZone();
  const update = useUpdateAPGeneralSettings();
  const [days, setDays] = useState(fromDays(value));
  return <AlertsCard canEdit={canEdit} right="ap.settings" pending={update.isPending} valid={validDays(days)} onSave={() => update.mutate({ alert_due_days: toDays(days) }, { onSuccess: zone.saved })}>
    <Days id="ap-alert-days" label={t("settings.alert_days")} help={t("settings.alert_days_hint")} value={days} disabled={!canEdit} onChange={setDays} />
  </AlertsCard>;
}

export function PayablesAlertsCard() {
  const { data: settings } = useAPGeneralSettings();
  const { data: access } = useMyAccess();
  if (!settings) return null;
  return <UnsavedZone className="block" version={String(settings.alert_due_days)}>
    <PayablesForm value={settings.alert_due_days ?? null} canEdit={(access?.permissions ?? []).includes("ap.settings")} /></UnsavedZone>;
}
