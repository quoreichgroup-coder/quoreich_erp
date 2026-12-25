import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { LoadError } from "@/components/maintenance/MaintenanceCommon";
import { TextField } from "@/components/maintenance/MaintenanceForms";
import { UnsavedZone, useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import { CRITICALITY_LABEL, parseAmount } from "@/lib/maintenance";
import { CONSEQUENCES, LEVELS, TARGETS, targetValid, type ReliabilitySettings } from "@/lib/maintenance-reliability";
import { tr } from "@/i18n";

const t = (key: string, values?: Record<string, unknown>) => tr(`maintenance:reliability.${key}`, values);
type Props = { tenantId: string; settings: ReliabilitySettings; canEdit: boolean };

/** Paramètres de fiabilité (V487) : objectifs des indicateurs et classes de conséquence. Rien n'est prérempli. */
export function ReliabilitySettingsCards({ tenantId, canEdit }: { tenantId: string; canEdit: boolean }) {
  const q = useMaintenanceRead<ReliabilitySettings>(tenantId, "read_reliability_settings");
  const s = q.data;
  return <><LoadError query={q} />{s && <>
    <UnsavedZone version={s.version}><TargetsCard tenantId={tenantId} settings={s} canEdit={canEdit} /></UnsavedZone>
    <UnsavedZone version={s.version}><ConsequencesCard tenantId={tenantId} settings={s} canEdit={canEdit} /></UnsavedZone>
  </>}</>;
}

function TargetsCard({ tenantId, settings, canEdit }: Props) {
  const { run, busy } = useMaintenanceRun(tenantId);
  const zone = useUnsavedZone();
  const stored = Object.fromEntries(TARGETS.map((x) => [x.key, settings.targets[x.key] == null ? "" : String(settings.targets[x.key]).replace(".", ",")]));
  const [form, setForm] = useState<Record<string, string>>(stored);
  const read = (key: string) => (form[key].trim() === "" ? null : parseAmount(form[key]) ?? NaN);
  const changed = TARGETS.filter((x) => form[x.key].trim() !== stored[x.key]);
  const valid = TARGETS.every((x) => targetValid(x.key, read(x.key)));
  return <Card data-testid="eam-targets-settings">
    <CardHeader><CardTitle>{t("targets_title")}</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      <p className="text-sm text-muted-foreground">{t("targets_help")}</p>
      <div className="grid gap-3 sm:grid-cols-2">{TARGETS.map((x) => <TextField key={x.key} id={`eam-target-${x.key}`} disabled={!canEdit}
        label={t(`target_${x.key}`)} value={form[x.key]} onChange={(v) => setForm((f) => ({ ...f, [x.key]: v }))} placeholder={t("no_target")} />)}</div>
      {!valid && <p role="alert" className="text-xs text-destructive">{t("target_invalid")}</p>}
      <Button size="sm" disabled={!canEdit || busy || !valid || changed.length === 0} onClick={async () => {
        if (await run("save_reliability_settings", { expected_version: settings.version, targets: Object.fromEntries(changed.map((x) => [x.key, read(x.key)])) },
          tr("maintenance:messages.parametres_enregistres"))) zone.saved();
      }}>{tr("maintenance:settings.enregistrer")}</Button>
    </CardContent>
  </Card>;
}

function ConsequencesCard({ tenantId, settings, canEdit }: Props) {
  const { run, busy } = useMaintenanceRun(tenantId);
  const zone = useUnsavedZone();
  const [form, setForm] = useState(settings.criteria);
  const none = CONSEQUENCES.every((k) => !form[k].active);
  const same = JSON.stringify(form) === JSON.stringify(settings.criteria);
  return <Card className="lg:col-span-2" data-testid="eam-consequences-settings">
    <CardHeader><CardTitle>{t("consequences_title")}</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("consequences_help")}</p>
      {CONSEQUENCES.map((k) => <fieldset key={k} className="space-y-2 border-t pt-3">
        <legend className="sr-only">{t(`consequence_${k}`)}</legend>
        <div className="flex items-center gap-2"><Switch id={`eam-consequence-${k}`} checked={form[k].active} disabled={!canEdit}
          onCheckedChange={(active) => setForm((f) => ({ ...f, [k]: { ...f[k], active } }))} />
          <Label htmlFor={`eam-consequence-${k}`}>{t(`consequence_${k}`)}</Label></div>
        {form[k].active && <div className="grid gap-3 md:grid-cols-3">{LEVELS.map((l) => <TextField key={l} id={`eam-consequence-${k}-${l}`} disabled={!canEdit}
          label={CRITICALITY_LABEL[l]} value={form[k][l] ?? ""} placeholder={t(`example_${k}_${l}`)}
          onChange={(v) => setForm((f) => ({ ...f, [k]: { ...f[k], [l]: v.slice(0, 300) || null } }))} />)}</div>}
      </fieldset>)}
      {none && <p role="alert" className="text-xs text-destructive">{t("consequences_none")}</p>}
      <Button size="sm" disabled={!canEdit || busy || none || same} onClick={async () => {
        if (await run("save_reliability_settings", { expected_version: settings.version, criteria: form }, tr("maintenance:messages.parametres_enregistres"))) zone.saved();
      }}>{tr("maintenance:settings.enregistrer")}</Button>
    </CardContent>
  </Card>;
}
