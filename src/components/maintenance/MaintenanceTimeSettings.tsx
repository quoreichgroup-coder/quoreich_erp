import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { FieldSelect } from "@/components/maintenance/MaintenanceCommon";
import { TextField } from "@/components/maintenance/MaintenanceForms";
import { useMaintenanceCalendars, useMaintenanceRun } from "@/hooks/use-maintenance";
import { hoursPerDay, timeModelText, type AvailabilityBasis, type MaintenanceSetup } from "@/lib/maintenance";

import { useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { tr } from "@/i18n";
/**
 * Paramètres V270 : temps d'ouverture servant à la disponibilité et au MTBF (continu par défaut, ou calendrier
 * industriel + heures par jour ouvré ; un équipement peut avoir le sien dans sa fiche) et approbation du planning figé
 * (désactivée par défaut ; deuxième personne exigée par défaut quand elle est active).
 */
export function MaintenanceTimeSettings({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const { run, busy } = useMaintenanceRun(tenantId);
  const zone = useUnsavedZone();
  const { calendars } = useMaintenanceCalendars(tenantId);
  const s = setup.settings;
  const canEdit = setup.permissions["maintenance.settings"] === true;
  const [basis, setBasis] = useState<AvailabilityBasis>(s.availability_basis ?? "continuous");
  const [calendar, setCalendar] = useState(s.availability_calendar_id ?? "");
  const [hours, setHours] = useState(String(s.availability_hours_per_day ?? 24).replace(".", ","));
  const [approval, setApproval] = useState(s.baseline_approval ?? false);
  const [second, setSecond] = useState(s.baseline_second_person ?? true);
  const hpd = hoursPerDay(hours);
  const options = calendars.filter((c) => c.active || c.id === calendar).map((c) => ({ value: c.id, label: `${c.code} — ${c.name}` }));
  const code = calendars.find((c) => c.id === calendar)?.code ?? null;

  return <Card className="lg:col-span-2">
    <CardHeader><CardTitle>{tr("maintenance:time_settings.disponibilite_et_planning_fige")}</CardTitle></CardHeader>
    <CardContent className="grid gap-4 md:grid-cols-2">
      <div className="space-y-3">
        <FieldSelect id="eam-settings-basis" label={tr("maintenance:time_settings.temps_d_ouverture_des_equipements")} value={basis}
          onChange={(v) => setBasis(v as AvailabilityBasis)} disabled={!canEdit}
          options={[{ value: "continuous", label: tr("maintenance:messages.continu_24_h_sur_24") }, { value: "calendar", label: tr("maintenance:messages.selon_un_calendrier") }]} />
        {basis === "calendar" && <>
          <FieldSelect id="eam-settings-calendar" label={tr("maintenance:time_settings.calendrier_d_ouverture")} value={calendar} onChange={setCalendar}
            placeholder={tr("maintenance:time_settings.aucun_tous_les_jours")} options={options} disabled={!canEdit} />
          <TextField id="eam-settings-hours" label={tr("maintenance:time_settings.heures_d_ouverture_par_jour_ouvre")} value={hours} onChange={setHours} disabled={!canEdit} />
          {hpd === null && <p className="text-xs text-destructive">{tr("maintenance:time_settings.plus_de_0_et_au_plus_24_heures")}</p>}
        </>}
        <p className="text-xs text-muted-foreground" data-testid="eam-time-model">
          {tr("maintenance:time_settings.disponibilite_et_mtbf_rapportes_a")} {timeModelText(basis, code, hpd ?? undefined)}{tr("maintenance:time_settings.une_exception_datee_du_calendrier_remplace_les")}</p>
      </div>
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Switch id="eam-settings-baseline-approval" checked={approval} disabled={!canEdit} onCheckedChange={setApproval} />
          <Label htmlFor="eam-settings-baseline-approval">{tr("maintenance:time_settings.un_planning_fige_doit_etre_approuve")}</Label>
        </div>
        {approval && <div className="flex items-center gap-2">
          <Switch id="eam-settings-baseline-second" checked={second} disabled={!canEdit} onCheckedChange={setSecond} />
          <Label htmlFor="eam-settings-baseline-second">{tr("maintenance:time_settings.par_une_autre_personne_que_son_auteur")}</Label>
        </div>}
      </div>
      <div className="md:col-span-2">
        {!canEdit && <p className="mb-2 text-sm text-muted-foreground">{tr("maintenance:time_settings.le_droit_parametrer_la_maintenance_est_requis")}</p>}
        <Button size="sm" disabled={!canEdit || busy || (basis === "calendar" && hpd === null)} onClick={async () => { if (await run("save_settings", {
          availability_basis: basis,
          ...(basis === "calendar" ? { availability_calendar_id: calendar || null, availability_hours_per_day: hpd } : {}),
          baseline_approval: approval, baseline_second_person: second, expected_version: s.version,
        }, tr("maintenance:messages.parametres_enregistres"))) zone.saved(); }}>{tr("maintenance:time_settings.enregistrer_la_disponibilite_et_le_planning_fige")}</Button>
      </div>
    </CardContent>
  </Card>;
}
