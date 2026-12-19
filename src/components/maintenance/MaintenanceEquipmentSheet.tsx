import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { FieldSelect, formatDate, formatMoment } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog } from "@/components/maintenance/MaintenanceForms";
import { useMaintenanceCalendars, useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import { BomDialog } from "@/components/maintenance/MaintenanceServicesBom";
import { Attachments } from "@/components/Attachments";
import {
  NOTIFICATION_STATUS_LABEL, ORDER_STATUS_LABEL, TECHNICAL_STATUS_LABEL, hoursPerDay, lifecycleActions, toLocalInput,
  type MaintenanceEquipmentDetail, type MaintenanceSetup,
} from "@/lib/maintenance";

import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
type Step = "commission" | "install" | "dismantle" | "decommission";
const STEP_TITLE: Record<Step, string> = lazyValue(() => ({ commission: tr("maintenance:labels.step.commission"), install: tr("maintenance:labels.step.install"), dismantle: tr("maintenance:labels.step.dismantle"), decommission: tr("maintenance:labels.step.decommission") }));

/**
 * Fiche d'équipement (V266) : statut technique, installation en cours, sous-équipements, cycle de vie et historique.
 * Mise en service, installation, démontage et déclassement passent par leur action dédiée ; la base vérifie l'ordre
 * des étapes (ordres ou anomalies encore ouverts, sous-équipements installés, dates futures refusées).
 */
export function EquipmentSheet({ tenantId, setup, id, onClose }: {
  tenantId: string; setup: MaintenanceSetup; id: string; onClose: () => void;
}) {
  const detail = useMaintenanceRead<MaintenanceEquipmentDetail>(tenantId, "read_equipment_detail", { id });
  const { run, busy } = useMaintenanceRun(tenantId);
  const [step, setStep] = useState<Step | null>(null);
  const [bom, setBom] = useState(false);
  const canEngineer = setup.permissions["maintenance.engineering"] === true;
  const canEdit = setup.permissions["maintenance.master_data"] === true;
  const d = detail.data;
  const current = d?.installations.find((i) => !i.removed_at) ?? null;
  const status = d?.object?.technical_status ?? d?.equipment.technical_status ?? null;
  const allowed = lifecycleActions(status, Boolean(current));
  const where = (i: NonNullable<typeof current>) => i.location_code ? `${i.location_code} — ${i.location_name}`
    : tr("maintenance:tpl.on_parent", { code: i.parent_code, name: i.parent_name });

  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent className="max-w-3xl">
      <DialogHeader><DialogTitle>{tr("maintenance:equipment_sheet.fiche_equipement")} {d ? `${d.equipment.code} — ${d.equipment.name}` : ""}</DialogTitle></DialogHeader>
      {detail.isPending ? <p className="text-sm text-muted-foreground">{tr("maintenance:equipment_sheet.chargement")}</p>
        : detail.error ? <p role="alert" className="text-sm text-destructive">{detail.error.message}</p>
        : !d!.object ? <p className="text-sm text-muted-foreground">{tr("maintenance:equipment_sheet.equipement_non_decrit_en_maintenance_utilisez")}</p>
        : <div className="max-h-[70vh] space-y-4 overflow-y-auto text-sm" data-testid="eam-equipment-sheet">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline">{TECHNICAL_STATUS_LABEL[status ?? ""] ?? "—"}</Badge>
            {d!.object.commissioned_on && <span className="text-muted-foreground">{tr("maintenance:equipment_sheet.en_service_depuis_le")} {formatDate(d!.object.commissioned_on)}</span>}
            {d!.object.decommissioned_on && <span className="text-muted-foreground">
              {tr("maintenance:equipment_sheet.declasse_le")} {formatDate(d!.object.decommissioned_on)} : {d!.object.decommission_reason}</span>}
          </div>
          <p><span className="font-medium">{tr("maintenance:equipment_sheet.installation")} </span>{current ? tr("maintenance:tpl.where_since", { where: where(current), date: formatMoment(current.installed_at) })
            : tr("maintenance:equipment_sheet.non_installe")}</p>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(STEP_TITLE) as Step[]).filter((s) => allowed[s]).map((s) =>
              <Button key={s} size="sm" variant={s === "decommission" ? "outline" : "default"} disabled={!canEdit || busy}
                onClick={() => setStep(s)}>{STEP_TITLE[s]}</Button>)}
          </div>
          {d!.children.length > 0 && <div><h3 className="font-semibold">{tr("maintenance:equipment_sheet.sous_equipements_installes")}</h3>
            <ul>{d!.children.map((c) => <li key={c.id}>{c.code} — {c.name}</li>)}</ul></div>}
          <TimeModelSection key={d!.object.version} tenantId={tenantId} equipmentId={id} object={d!.object} canEdit={canEdit} />
          <div><div className="flex items-center justify-between gap-2"><h3 className="font-semibold">{tr("maintenance:equipment_sheet.nomenclature")}</h3>
              <Button size="sm" variant="outline" disabled={!canEngineer || busy} onClick={() => setBom(true)}>{tr("maintenance:equipment_sheet.modifier_la_nomenclature")}</Button></div>
            <ul data-testid="eam-equipment-bom">{(d!.bom ?? []).map((b) => <li key={b.item_id}>{b.item_code} — {b.item_name} : {b.quantity}
              {b.unit ? ` ${b.unit}` : ""}{b.note ? ` (${b.note})` : ""}</li>)}
              {(d!.bom ?? []).length === 0 && <li className="text-muted-foreground">{tr("maintenance:equipment_sheet.aucune_piece")}</li>}</ul></div>
          <div><h3 className="font-semibold">{tr("maintenance:equipment_sheet.installations")}</h3>
            <Table aria-label={tr("maintenance:equipment_sheet.installations")}><TableHeader><TableRow><TableHead>{tr("maintenance:equipment_sheet.ou")}</TableHead><TableHead>{tr("maintenance:equipment_sheet.installe")}</TableHead><TableHead>{tr("maintenance:equipment_sheet.demonte")}</TableHead>
              <TableHead>{tr("maintenance:equipment_sheet.motif")}</TableHead></TableRow></TableHeader>
              <TableBody>{d!.installations.map((i) => <TableRow key={i.id}>
                <TableCell>{where(i)}</TableCell>
                <TableCell>{formatMoment(i.installed_at)}<div className="text-xs text-muted-foreground">{i.installed_by_name}</div></TableCell>
                <TableCell>{i.removed_at ? <>{formatMoment(i.removed_at)}<div className="text-xs text-muted-foreground">{i.removed_by_name}</div></> : "—"}</TableCell>
                <TableCell>{i.removal_reason ?? i.install_reason ?? "—"}</TableCell>
              </TableRow>)}
              {d!.installations.length === 0 && <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">
                {tr("maintenance:equipment_sheet.aucune_installation")}</TableCell></TableRow>}</TableBody></Table></div>
          <div><h3 className="font-semibold">{tr("maintenance:equipment_sheet.ordres_de_travail")}</h3>
            <ul>{d!.orders.map((o) => <li key={o.id}>{o.number} · {o.title} · {ORDER_STATUS_LABEL[o.status]}</li>)}
              {d!.orders.length === 0 && <li className="text-muted-foreground">{tr("maintenance:equipment_sheet.aucun")}</li>}</ul></div>
          <div><h3 className="font-semibold">{tr("maintenance:equipment_sheet.notifications")}</h3>
            <ul>{d!.notifications.map((n) => <li key={n.id}>{n.number} · {n.title} · {NOTIFICATION_STATUS_LABEL[n.status]}</li>)}
              {d!.notifications.length === 0 && <li className="text-muted-foreground">{tr("maintenance:equipment_sheet.aucune")}</li>}</ul></div>
          <Attachments docType="eam_equipment" docId={d!.equipment.id} />
          <div><h3 className="font-semibold">{tr("maintenance:equipment_sheet.journal")}</h3>
            <ul>{d!.events.map((e) => <li key={e.seq}>{formatMoment(e.occurred_at)} · {e.action} · {e.actor_name}</li>)}</ul></div>
        </div>}
      {bom && d && <BomDialog setup={setup} lines={d.bom ?? []} busy={busy} onClose={() => setBom(false)}
        onSubmit={async (data) => { if (await run("save_bom", { equipment_id: d.equipment.id, ...data }, tr("maintenance:messages.nomenclature_enregistree"))) setBom(false); }} />}
      {step && d?.object && <StepDialog step={step} setup={setup} equipmentId={d.equipment.id}
        version={d.object.version} busy={busy} onClose={() => setStep(null)}
        onSubmit={async (data) => { if (await run(step, data, tr("maintenance:tpl.step_saved", { step: STEP_TITLE[step] }))) setStep(null); }} />}
    </DialogContent>
  </Dialog>;
}

/**
 * Modèle de temps propre à l'équipement (V270) : vide = celui de la société (Paramètres). Sert à la disponibilité et au
 * MTBF ; n'a d'effet que si la société mesure l'ouverture selon un calendrier.
 */
function TimeModelSection({ tenantId, equipmentId, object, canEdit }: {
  tenantId: string; equipmentId: string; canEdit: boolean;
  object: NonNullable<MaintenanceEquipmentDetail["object"]>;
}) {
  const { run, busy } = useMaintenanceRun(tenantId);
  const { calendars } = useMaintenanceCalendars(tenantId);
  const [calendar, setCalendar] = useState(object.operating_calendar_id ?? "");
  const [hours, setHours] = useState(object.operating_hours_per_day == null ? "" : String(object.operating_hours_per_day).replace(".", ","));
  const hpd = hours.trim() === "" ? null : hoursPerDay(hours);
  const invalid = hours.trim() !== "" && hpd === null;
  const options = calendars.filter((c) => c.active || c.id === calendar).map((c) => ({ value: c.id, label: `${c.code} — ${c.name}` }));
  return <div data-testid="eam-equipment-time-model">
    <h3 className="font-semibold">{tr("maintenance:equipment_sheet.temps_d_ouverture")}</h3>
    <p className="text-xs text-muted-foreground">{tr("maintenance:equipment_sheet.vide_le_modele_de_la_societe_s_applique")}</p>
    <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_12rem_auto] sm:items-end">
      <FieldSelect id="eam-object-calendar" label={tr("maintenance:equipment_sheet.calendrier_propre")} value={calendar} onChange={setCalendar}
        placeholder={tr("maintenance:equipment_sheet.celui_de_la_societe")} options={options} disabled={!canEdit} />
      <div className="space-y-1"><Label htmlFor="eam-object-hours">{tr("maintenance:equipment_sheet.heures_par_jour_ouvre")}</Label>
        <Input id="eam-object-hours" value={hours} onChange={(e) => setHours(e.target.value)} placeholder={tr("maintenance:equipment_sheet.celles_de_la_societe")}
          disabled={!canEdit} /></div>
      <Button size="sm" disabled={!canEdit || busy || invalid} onClick={() => run("set_object_time_model", {
        equipment_id: equipmentId, expected_version: object.version, operating_calendar_id: calendar || null, operating_hours_per_day: hpd,
      }, tr("maintenance:messages.temps_d_ouverture_enregistre"))}>{tr("maintenance:equipment_sheet.enregistrer")}</Button>
    </div>
    {invalid && <p className="text-xs text-destructive">{tr("maintenance:equipment_sheet.plus_de_0_et_au_plus_24_heures")}</p>}
  </div>;
}

function StepDialog({ step, setup, equipmentId, version, busy, onClose, onSubmit }: {
  step: Step; setup: MaintenanceSetup; equipmentId: string; version: number; busy: boolean; onClose: () => void;
  onSubmit: (data: Record<string, unknown>) => void;
}) {
  const now = toLocalInput(new Date().toISOString());
  const [moment, setMoment] = useState(step === "install" || step === "dismantle" ? now : now.slice(0, 10));
  const [reason, setReason] = useState("");
  const [target, setTarget] = useState("location");
  const [location, setLocation] = useState("");
  const [parent, setParent] = useState("");
  const timed = step === "install" || step === "dismantle";
  const reasonRequired = step === "dismantle" || step === "decommission";
  const valid = Boolean(moment) && (!reasonRequired || reason.trim().length > 0)
    && (step !== "install" || (target === "location" ? Boolean(location) : Boolean(parent)));
  const data = (): Record<string, unknown> => {
    const base: Record<string, unknown> = { equipment_id: equipmentId, expected_version: version };
    if (step === "commission") return { ...base, commissioned_on: moment };
    if (step === "decommission") return { ...base, decommissioned_on: moment, reason };
    const at = new Date(moment).toISOString();
    if (step === "dismantle") return { ...base, removed_at: at, reason };
    return { ...base, installed_at: at, reason: reason.trim() || null,
      functional_location_id: target === "location" ? location : null, parent_equipment_id: target === "parent" ? parent : null };
  };
  return <FormDialog title={STEP_TITLE[step]} busy={busy} canSubmit={valid} onClose={onClose} onSubmit={() => onSubmit(data())}>
    {step === "install" && <>
      <FieldSelect id="eam-step-target" label={tr("maintenance:equipment_sheet.installer")} value={target} onChange={setTarget}
        options={[{ value: "location", label: tr("maintenance:messages.sur_un_emplacement_fonctionnel") }, { value: "parent", label: tr("maintenance:messages.dans_un_equipement_parent") }]} />
      {target === "location"
        ? <FieldSelect id="eam-step-location" label={tr("maintenance:equipment_sheet.emplacement_fonctionnel")} value={location} onChange={setLocation} placeholder={tr("maintenance:equipment_sheet.choisir")}
          options={setup.locations.filter((l) => l.active).map((l) => ({ value: l.id, label: `${l.code} — ${l.name}` }))} />
        : <FieldSelect id="eam-step-parent" label={tr("maintenance:equipment_sheet.equipement_parent")} value={parent} onChange={setParent} placeholder={tr("maintenance:equipment_sheet.choisir")}
          options={setup.equipment.filter((e) => e.id !== equipmentId && e.object_version > 0 && e.technical_status !== "decommissioned")
            .map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />}
    </>}
    <div className="space-y-1"><Label htmlFor="eam-step-date">{timed ? tr("maintenance:equipment_sheet.date_et_heure") : tr("maintenance:equipment_sheet.date")}</Label>
      <Input id="eam-step-date" type={timed ? "datetime-local" : "date"} value={moment} onChange={(e) => setMoment(e.target.value)} /></div>
    {step !== "commission" && <div className="space-y-1"><Label htmlFor="eam-step-reason">{tr("maintenance:equipment_sheet.motif")}{reasonRequired ? " *" : ""}</Label>
      <Textarea id="eam-step-reason" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} /></div>}
  </FormDialog>;
}
