import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { FieldSelect } from "@/components/maintenance/MaintenanceCommon";
import { TextField } from "@/components/maintenance/MaintenanceForms";
import { useMaintenanceCalendars, useMaintenanceRun } from "@/hooks/use-maintenance";
import { hoursPerDay, timeModelText, type AvailabilityBasis, type MaintenanceSetup } from "@/lib/maintenance";

/**
 * Paramètres V255 : temps d'ouverture servant à la disponibilité et au MTBF (continu par défaut, ou calendrier
 * industriel + heures par jour ouvré ; un équipement peut avoir le sien dans sa fiche) et approbation du planning figé
 * (désactivée par défaut ; deuxième personne exigée par défaut quand elle est active).
 */
export function MaintenanceTimeSettings({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const { run, busy } = useMaintenanceRun(tenantId);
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
    <CardHeader><CardTitle>Disponibilité et planning figé</CardTitle></CardHeader>
    <CardContent className="grid gap-4 md:grid-cols-2">
      <div className="space-y-3">
        <FieldSelect id="eam-settings-basis" label="Temps d'ouverture des équipements" value={basis}
          onChange={(v) => setBasis(v as AvailabilityBasis)} disabled={!canEdit}
          options={[{ value: "continuous", label: "Continu (24 h sur 24)" }, { value: "calendar", label: "Selon un calendrier" }]} />
        {basis === "calendar" && <>
          <FieldSelect id="eam-settings-calendar" label="Calendrier d'ouverture" value={calendar} onChange={setCalendar}
            placeholder="Aucun : tous les jours" options={options} disabled={!canEdit} />
          <TextField id="eam-settings-hours" label="Heures d'ouverture par jour ouvré" value={hours} onChange={setHours} disabled={!canEdit} />
          {hpd === null && <p className="text-xs text-destructive">Plus de 0 et au plus 24 heures.</p>}
        </>}
        <p className="text-xs text-muted-foreground" data-testid="eam-time-model">
          Disponibilité et MTBF rapportés à : {timeModelText(basis, code, hpd ?? undefined)}. Une exception datée du calendrier
          remplace les heures du jour ; un équipement peut avoir son propre modèle dans sa fiche.</p>
      </div>
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Switch id="eam-settings-baseline-approval" checked={approval} disabled={!canEdit} onCheckedChange={setApproval} />
          <Label htmlFor="eam-settings-baseline-approval">Un planning figé doit être approuvé</Label>
        </div>
        {approval && <div className="flex items-center gap-2">
          <Switch id="eam-settings-baseline-second" checked={second} disabled={!canEdit} onCheckedChange={setSecond} />
          <Label htmlFor="eam-settings-baseline-second">Par une autre personne que son auteur</Label>
        </div>}
      </div>
      <div className="md:col-span-2">
        {!canEdit && <p className="mb-2 text-sm text-muted-foreground">Le droit « Paramétrer la maintenance » est requis.</p>}
        <Button size="sm" disabled={!canEdit || busy || (basis === "calendar" && hpd === null)} onClick={() => run("save_settings", {
          availability_basis: basis,
          ...(basis === "calendar" ? { availability_calendar_id: calendar || null, availability_hours_per_day: hpd } : {}),
          baseline_approval: approval, baseline_second_person: second, expected_version: s.version,
        }, "Paramètres enregistrés")}>Enregistrer la disponibilité et le planning figé</Button>
      </div>
    </CardContent>
  </Card>;
}
