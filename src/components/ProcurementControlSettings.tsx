import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { useEffect, useState, useRef } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useProcurementSettings, useUpdateProcurementSettings } from "@/hooks/use-procurement-data";
import { useMyAccess } from "@/hooks/use-my-access";

/*
 * Paramètres « Contrôles et suivi » des achats (V57) : aucune de ces règles n'est figée dans le
 * code ; la base les lit à chaque opération. Modifiables avec le droit procurement.settings.
 */
const METHODES: [string, string][] = lazyValue(() => [["bank_transfer", tr("procurement:controls.bank_transfer")], ["check", tr("procurement:controls.cheque")], ["cash", tr("procurement:controls.cash")], ["mobile_money", tr("procurement:controls.mobile_money")]]);

export function ProcurementControlSettings() {
  const { t } = useTranslation("procurement");
  const { data: s } = useProcurementSettings();
  const update = useUpdateProcurementSettings();
  const { data: access } = useMyAccess();
  const canEdit = (access?.permissions ?? []).includes("procurement.settings");
  const [methods, setMethods] = useState<string[]>(["bank_transfer"]);
  const [grace, setGrace] = useState("0");
  const [lead, setLead] = useState("0");
  const [inclReq, setInclReq] = useState(true);
  const [inclRes, setInclRes] = useState(true);
  const [inclProd, setInclProd] = useState(true);
  const [inclQuality, setInclQuality] = useState(true);
  const [serviceSecond, setServiceSecond] = useState(false);

  // Copie des réglages dans le formulaire une seule fois par ligne : une relecture en arrière-plan
  // (temps réel, invalidation) ne doit pas effacer une saisie en cours avant « Enregistrer ».
  const loadedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!s || loadedFor.current === s.id) return;
    loadedFor.current = s.id;
    setMethods([...new Set(["bank_transfer", ...(s.bank_control_methods ?? [])])]);
    setGrace(String(s.followup_grace_days ?? 0));
    setLead(String(s.default_lead_time_days ?? 0));
    setInclReq(s.replenishment_include_requisitions ?? true);
    setInclRes(s.replenishment_include_reservations ?? true);
    setInclProd(s.replenishment_include_production ?? true);
    setInclQuality(s.replenishment_include_quality ?? true);
    setGrni(s.grni_on_receipt ?? false);
    setReceiptControl(s.uninvoiced_receipt_control ?? "warning");
    setImportControl(s.import_cost_close_control ?? "warning");
    setRateBasis(s.receipt_rate_basis ?? "receipt");
    setServiceSecond(s.service_acceptance_second_person ?? false);
  }, [s]);

  const [grni, setGrni] = useState(false);
  const [receiptControl, setReceiptControl] = useState("warning");
  const [importControl, setImportControl] = useState("warning");
  const [rateBasis, setRateBasis] = useState("receipt");
  const g = Number(grace), l = Number(lead);
  const error = !Number.isInteger(g) || g < 0 || g > 365 ? t("controls.tolerance_0_365_days")
    : !Number.isInteger(l) || l < 0 || l > 3650 ? t("controls.default_lead_time_0_3") : null;

  const row = (id: string, label: string, help: string, checked: boolean, set: (v: boolean) => void) => (
    <div className="flex items-center justify-between gap-3 p-3 border border-border rounded">
      <div><Label htmlFor={id} className="text-xs font-medium">{label}</Label><p className="text-[11px] text-muted-foreground">{help}</p></div>
      <Switch id={id} checked={checked} onCheckedChange={set} disabled={!canEdit || !s} aria-label={label} />
    </div>
  );

  const levels: [string, string][] = [["off", t("controls.level_off")], ["info", t("controls.level_info")], ["warning", t("controls.level_warning")], ["block", t("controls.level_block")]];
  const choice = (id: string, label: string, help: string, value: string, set: (v: string) => void, options: [string, string][]) => (
    <div className="flex flex-wrap items-center justify-between gap-3 p-3 border border-border rounded">
      <div className="min-w-0 flex-1 basis-60"><Label htmlFor={id} className="text-xs font-medium">{label}</Label><p className="text-[11px] text-muted-foreground">{help}</p></div>
      <select id={id} className="h-8 min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-xs" value={value} disabled={!canEdit || !s} onChange={(e) => set(e.target.value)}>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </div>
  );

  return (
    <Card data-testid="procurement-controls" className="border-border max-w-2xl">
      <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("shared.controls_and_follow_up")}</CardTitle></CardHeader>
      <CardContent className="p-4 pt-0 space-y-3">
        {!canEdit && <p className="text-xs text-muted-foreground">{t("controls.read_only_edit_purchasing_settings")}</p>}
        {/* Obligatoire pour les virements (V613) : la base refuse de le couper. */}
        <div className="flex items-center justify-between gap-3 p-3 border border-border rounded">
          <div><Label htmlFor="set-dual" className="text-xs font-medium">{t("controls.dual_control_bank_details")}</Label>
            <p className="text-[11px] text-muted-foreground">{t("controls.changed_account_bic_validated_another")} {t("controls.dual_control_mandatory")}</p></div>
          <Switch id="set-dual" checked disabled aria-label={t("controls.dual_control_bank_details")} />
        </div>
        <fieldset className="p-3 border border-border rounded space-y-2" disabled={!canEdit || !s}>
          <legend className="text-xs font-medium px-1">{t("controls.payment_methods_subject_dual_control")}</legend>
          <div className="flex flex-wrap gap-4">
            {METHODES.map(([v, lbl]) => (
              <label key={v} className="min-h-11 flex items-center gap-1.5 text-xs">
                <input type="checkbox" checked={methods.includes(v)} disabled={v === "bank_transfer"}
                  onChange={(e) => setMethods(e.target.checked ? [...methods, v] : methods.filter((m) => m !== v))} />{lbl}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5"><Label htmlFor="set-grace" className="text-xs">{t("controls.tolerance_before_late_days")}</Label>
            <Input id="set-grace" type="number" min={0} className="h-8 text-xs" value={grace} disabled={!canEdit || !s} onChange={(e) => setGrace(e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="set-lead" className="text-xs">{t("controls.default_delivery_lead_time_days")}</Label>
            <Input id="set-lead" type="number" min={0} className="h-8 text-xs" value={lead} disabled={!canEdit || !s} onChange={(e) => setLead(e.target.value)} />
            <p className="text-[10px] text-muted-foreground">{t("controls.used_when_supplier_record_has")}</p></div>
        </div>
        {row("set-req", t("controls.projected_stock_include_open_purchase"),
          t("controls.unconverted_requisition_avoids_proposing_same"), inclReq, setInclReq)}
        {row("set-res", t("controls.projected_stock_deduct_undelivered_customer"),
          t("controls.reserves_stock_promised_customers_before"), inclRes, setInclRes)}
        {row("set-prod", t("controls.projected_stock_include_released_production"),
          t("controls.adds_expected_products_reserves_components"), inclProd, setInclProd)}
        {row("set-quality", t("controls.projected_stock_include_quality"), t("controls.projected_stock_include_quality_help"), inclQuality, setInclQuality)}
        {row("set-grni", t("controls.post_receipts_as_goods_received"),
          t("controls.receipt_purchases_408_order_price"), grni, setGrni)}
        {choice("set-uninvoiced", t("controls.uninvoiced_receipts"), t("controls.uninvoiced_receipts_help"), receiptControl, setReceiptControl, levels)}
        {choice("set-import-costs", t("controls.import_costs_close"), t("controls.import_costs_close_help"), importControl, setImportControl, levels)}
        {choice("set-receipt-rate", t("controls.receipt_rate"), t("controls.receipt_rate_help"), rateBasis, setRateBasis,
          [["receipt", t("controls.receipt_rate_receipt")], ["order", t("controls.receipt_rate_order")]])}
        {row("set-service-second", t("controls.service_completion_attested_another_person"),
          t("controls.receipt_service_validated_authorised_person"), serviceSecond, setServiceSecond)}
        {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
        {canEdit && (
          <Button size="sm" disabled={!!error || update.isPending || !s?.id} onClick={() => update.mutate({
            id: s.id, bank_control_methods: methods, followup_grace_days: g, default_lead_time_days: l,
            replenishment_include_requisitions: inclReq, replenishment_include_reservations: inclRes, replenishment_include_production: inclProd, replenishment_include_quality: inclQuality, grni_on_receipt: grni,
            uninvoiced_receipt_control: receiptControl, import_cost_close_control: importControl, receipt_rate_basis: rateBasis,
            service_acceptance_second_person: serviceSecond,
          })}>{t("common:actions.save")}</Button>
        )}
      </CardContent>
    </Card>
  );
}
