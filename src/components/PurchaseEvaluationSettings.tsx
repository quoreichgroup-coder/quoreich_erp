import { useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { UnsavedZone, useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMyAccess } from "@/hooks/use-my-access";
import { useProcurementSettings, useUpdateProcurementSettings } from "@/hooks/use-procurement-data";

/* Réglages des contrats et de la note des fournisseurs : deux cartes, chacune enregistrée seule. */
const FIELDS = ["score_weight_delay", "score_weight_quantity", "score_weight_quality", "score_weight_price", "score_good", "score_fair", "score_min_receipts"] as const;
type Field = (typeof FIELDS)[number];

function SettingsCard({ title, help, testId, canEdit, children, error, pending, onSave }: { title: string; help: string; testId: string; canEdit: boolean; children: ReactNode; error?: string | null; pending: boolean; onSave: () => void }) {
  const { t } = useTranslation(["procurement", "maintenance"]);
  return <Card className="max-w-2xl border-border" data-testid={testId}><CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{title}</CardTitle></CardHeader>
    <CardContent className="space-y-3 p-4 pt-0"><p className="text-xs text-muted-foreground">{help}</p>
      {!canEdit && <p className="text-xs text-muted-foreground">{t("controls.alerts_read_only", { right: "procurement.settings" })}</p>}
      {children}{error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {canEdit && <Button size="sm" className="max-md:min-h-11" disabled={!!error || pending} onClick={onSave}>{t("common:actions.save")}</Button>}</CardContent></Card>;
}

function ContractForm({ settings, canEdit }: { settings: any; canEdit: boolean }) {
  const { t } = useTranslation("procurement");
  const zone = useUnsavedZone();
  const update = useUpdateProcurementSettings();
  const [mode, setMode] = useState<string>(settings.contract_control ?? "warn");
  return <SettingsCard testId="contract-settings" title={t("contracts.settings_title")} help={t("contracts.settings_help")} canEdit={canEdit} pending={update.isPending} onSave={() => update.mutate({ id: settings.id, contract_control: mode }, { onSuccess: zone.saved })}>
    <div className="space-y-1.5"><Label htmlFor="set-contract-control" className="text-xs">{t("contracts.control")}</Label>
      <select id="set-contract-control" className="h-11 w-full rounded-md border border-input bg-background px-3 text-base sm:h-9 sm:max-w-sm sm:text-sm" disabled={!canEdit} value={mode} onChange={(e) => setMode(e.target.value)}>
        {["off", "warn", "block"].map((m) => <option key={m} value={m}>{t(`contracts.control_${m}`)}</option>)}</select></div>
  </SettingsCard>;
}

function ScoreForm({ settings, canEdit }: { settings: any; canEdit: boolean }) {
  const { t } = useTranslation("procurement");
  const zone = useUnsavedZone();
  const update = useUpdateProcurementSettings();
  const [values, setValues] = useState<Record<Field, string>>(() => Object.fromEntries(FIELDS.map((f) => [f, String(settings[f] ?? "")])) as Record<Field, string>);
  const n = (f: Field) => Number(values[f]);
  const whole = FIELDS.every((f) => values[f].trim() !== "" && Number.isInteger(n(f)) && n(f) >= (f === "score_min_receipts" || f === "score_good" ? 1 : 0) && n(f) <= 100);
  const error = !whole ? t("score.settings_range") : FIELDS.slice(0, 4).every((f) => n(f) === 0) ? t("score.settings_weights") : n("score_fair") >= n("score_good") ? t("score.settings_order") : null;
  return <SettingsCard testId="score-settings" title={t("score.settings_title")} help={t("score.settings_help")} canEdit={canEdit} error={error} pending={update.isPending}
    onSave={() => update.mutate({ id: settings.id, ...Object.fromEntries(FIELDS.map((f) => [f, n(f)])) }, { onSuccess: zone.saved })}>
    <div className="grid gap-3 sm:grid-cols-2">{FIELDS.map((f) => <div key={f} className="space-y-1.5"><Label htmlFor={`set-${f}`} className="text-xs">{t(`score.set_${f.replace("score_", "")}`)}</Label>
      <Input id={`set-${f}`} type="number" min={0} max={100} className="h-11 text-base sm:h-8 sm:w-32 sm:text-xs" disabled={!canEdit} value={values[f]} onChange={(e) => setValues({ ...values, [f]: e.target.value })} /></div>)}</div>
  </SettingsCard>;
}

function useCard() {
  const { data: settings } = useProcurementSettings();
  const { data: access } = useMyAccess();
  return { settings: settings as any, canEdit: (access?.permissions ?? []).includes("procurement.settings") };
}

export function PurchaseContractSettingsCard() {
  const { settings, canEdit } = useCard();
  return settings?.id ? <UnsavedZone className="block" version={String(settings.contract_control)}><ContractForm settings={settings} canEdit={canEdit} /></UnsavedZone> : null;
}

export function SupplierScoreSettingsCard() {
  const { settings, canEdit } = useCard();
  return settings?.id ? <UnsavedZone className="block" version={FIELDS.map((f) => settings[f]).join("|")}><ScoreForm settings={settings} canEdit={canEdit} /></UnsavedZone> : null;
}
