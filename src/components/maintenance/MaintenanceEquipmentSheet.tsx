import { useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Link } from "react-router-dom";
import { LinesTable, Section } from "@/components/maintenance/common/lines";
import { EquipmentPermit } from "@/components/maintenance/PermitSettings";
import { EquipmentStops } from "@/components/downtime/EquipmentStops";
import { CriticalitySection } from "@/components/maintenance/reliability/CriticalitySection";
import { PlaceNotice } from "@/components/maintenance/equipment/PlaceNotice";
import { StructureTree } from "@/components/maintenance/equipment/StructureTree";
import type { Structure } from "@/lib/maintenance-structure";
import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { FieldSelect, formatDate, formatHours, formatMoment, formatQuantity, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog } from "@/components/maintenance/MaintenanceForms";
import { useMaintenanceCalendars, useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import { BomDialog } from "@/components/maintenance/MaintenanceServicesBom";
import { MaintenanceWarranties } from "@/components/maintenance/MaintenanceWarranties";
import { MaintenanceClaims } from "@/components/maintenance/MaintenanceClaims";
import { Attachments } from "@/components/Attachments";
import {
  NOTIFICATION_STATUS_LABEL, ORDER_STATUS_LABEL, TECHNICAL_STATUS_LABEL, eventLabel, hoursPerDay, lifecycleActions, toLocalInput,
  type MaintenanceEquipmentDetail, type MaintenanceSetup,
  personName,
} from "@/lib/maintenance";

import { confirmLeavePage, UnsavedZone, useUnsavedZone } from "@/components/maintenance/common/unsaved";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
type Step = "commission" | "install" | "dismantle" | "decommission";
const STEP_TITLE: Record<Step, string> = lazyValue(() => ({ commission: tr("maintenance:labels.step.commission"), install: tr("maintenance:labels.step.install"), dismantle: tr("maintenance:labels.step.dismantle"), decommission: tr("maintenance:labels.step.decommission") }));

/**
 * Fiche d'équipement (V266), en pleine page à l'adresse ?tab=equipment&equipment=… : statut technique, installation en cours, sous-équipements, cycle de vie et historique.
 * Mise en service, installation, démontage et déclassement passent par leur action dédiée ; la base vérifie l'ordre
 * des étapes (ordres ou anomalies encore ouverts, sous-équipements installés, dates futures refusées).
 */
export function EquipmentSheet({ tenantId, setup, id, onClose }: {
  tenantId: string; setup: MaintenanceSetup; id: string; onClose: () => void;
}) {
  const detail = useMaintenanceRead<MaintenanceEquipmentDetail>(tenantId, "read_equipment_detail", { id });
  const { run, busy } = useMaintenanceRun(tenantId);
  const [step, setStep] = useState<Step | null>(null);
  const structure = useMaintenanceRead<Structure>(tenantId, "read_structure", { equipment_id: id });
  const [bom, setBom] = useState(false);
  const canEngineer = setup.permissions["maintenance.engineering"] === true;
  const canEdit = setup.permissions["maintenance.master_data"] === true;
  const d = detail.data;
  const current = d?.installations.find((i) => !i.removed_at) ?? null;
  const status = d?.object?.technical_status ?? d?.equipment.technical_status ?? null;
  const allowed = lifecycleActions(status, Boolean(current));
  const where = (i: NonNullable<typeof current>) => i.location_code ? `${i.location_code} — ${i.location_name}`
    : tr("maintenance:tpl.on_parent", { code: i.parent_code, name: i.parent_name });

  // L'emplacement peut être affecté (saisie ou importation) sans installation datée : le dire, sinon la fiche contredit la liste.
  const assigned = setup.locations.find((l) => l.id === d?.equipment.functional_location_id);
  const title = useRef<HTMLHeadingElement>(null);
  const shown = d?.equipment.id;
  useEffect(() => { if (shown) title.current?.focus(); }, [shown]);
  const sections = d?.object ? [
    ["eam-sheet-status", tr("maintenance:ui.identity")], ["eam-sheet-criticality", tr("maintenance:reliability.section")], ["eam-sheet-orders", tr("maintenance:equipment_sheet.ordres_de_travail")],
    ["eam-sheet-notifications", tr("maintenance:equipment_sheet.notifications")], ["eam-sheet-bom", tr("maintenance:equipment_sheet.nomenclature")], ["eam-sheet-structure", tr("maintenance:structure.title")],
    ["eam-sheet-warranties", tr("maintenance:warranties.title")],
    ["eam-sheet-installations", tr("maintenance:equipment_sheet.installations")], ["eam-sheet-log", tr("maintenance:equipment_sheet.journal")],
  ] : [];
  const goTo = (section: string) => { const el = document.getElementById(section); el?.scrollIntoView({ block: "start" }); el?.focus({ preventScroll: true }); };
  const link = "underline underline-offset-4 max-md:inline-flex max-md:min-h-11 max-md:items-center";

  return <Card>
    <CardHeader className="space-y-2">
      <Button variant="ghost" size="sm" className="-ml-3 self-start" onClick={async () => { if (await confirmLeavePage()) onClose(); }}><ArrowLeft aria-hidden="true" className="mr-1 size-4" />{tr("maintenance:ui.back_to_equipment")}</Button>
      <CardTitle ref={title} tabIndex={-1} className="break-words leading-tight outline-none max-md:text-xl">{tr("maintenance:equipment_sheet.fiche_equipement")} {d ? `${d.equipment.code} — ${d.equipment.name}` : ""}</CardTitle>
      {sections.length > 0 && <nav aria-label={tr("maintenance:ui.equipment_sections")} className="flex flex-wrap gap-1">
        {sections.map(([section, label]) => <Button key={section} variant="outline" size="sm" onClick={() => goTo(section)}>{label}</Button>)}</nav>}
    </CardHeader>
    <CardContent>
      {detail.isPending ? <p className="text-sm text-muted-foreground">{tr("maintenance:equipment_sheet.chargement")}</p>
        : detail.error && !detail.data ? <p role="alert" className="text-sm text-destructive">{detail.error.message}</p>
        : !d!.object ? <p className="text-sm text-muted-foreground">{tr("maintenance:equipment_sheet.equipement_non_decrit_en_maintenance_utilisez")}</p>
        : <div className="space-y-6 text-sm" data-testid="eam-equipment-sheet">
          <Section id="eam-sheet-status" title={tr("maintenance:ui.identity")}><div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <MaintenanceStatus status={status ?? ""} label={TECHNICAL_STATUS_LABEL[status ?? ""] ?? "—"} />
              {d!.object.commissioned_on && <span className="text-muted-foreground">{tr("maintenance:equipment_sheet.en_service_depuis_le")} {formatDate(d!.object.commissioned_on)}</span>}
              {d!.object.decommissioned_on && <span className="text-muted-foreground">
                {tr("maintenance:equipment_sheet.declasse_le")} {formatDate(d!.object.decommissioned_on)} : {d!.object.decommission_reason}</span>}
            </div>
            <p><span className="font-medium">{tr("maintenance:equipment_sheet.installation")} </span>{current ? tr("maintenance:tpl.where_since", { where: where(current), date: formatMoment(current.installed_at) })
              : assigned ? tr("maintenance:tpl.assigned_not_installed", { where: `${assigned.code} — ${assigned.name}` })
              : tr("maintenance:equipment_sheet.non_installe")}</p>
            <div className="flex flex-wrap gap-2">
              {(Object.keys(STEP_TITLE) as Step[]).filter((s) => allowed[s]).map((s) =>
                <Button key={s} size="sm" variant={s === "decommission" ? "outline" : "default"} disabled={!canEdit || busy}
                  onClick={() => setStep(s)}>{STEP_TITLE[s]}</Button>)}
            </div>
            {d!.children.length > 0 && <div><h4 className="font-medium">{tr("maintenance:equipment_sheet.sous_equipements_installes")}</h4>
              <ul>{d!.children.map((x) => <li key={x.id}><Link className={link} to={{ search: `?tab=equipment&equipment=${x.id}` }}>{x.code}</Link> — {x.name}</li>)}</ul></div>}
          </div></Section>
          <CriticalitySection tenantId={tenantId} detail={d!} canEdit={canEdit} />
          <EquipmentPermit tenantId={tenantId} equipmentId={d!.equipment.id} value={d!.object?.permit_type_id ?? null} canEdit={canEdit} />
          <Section id="eam-sheet-orders" title={tr("maintenance:equipment_sheet.ordres_de_travail")}>
            <LinesTable label={tr("maintenance:equipment_sheet.ordres_de_travail")} empty={tr("maintenance:equipment_sheet.aucun")}
              columns={[{ label: tr("maintenance:ui.number"), whole: true, wide: true }, { label: tr("maintenance:ui.title"), primary: true }, { label: tr("maintenance:ui.status") }, { label: tr("maintenance:ui.actual"), numeric: true }]}
              rows={d!.orders.map((o) => ({ key: o.id, cells: [<Link className={link} to={`/maintenance/transactions?tab=orders&order=${o.id}`}>{o.number}</Link>, o.title,
                <MaintenanceStatus status={o.status} label={ORDER_STATUS_LABEL[o.status]} />, o.actual_hours == null ? "—" : formatHours(o.actual_hours)] }))} />
          </Section>
          <Section id="eam-sheet-notifications" title={tr("maintenance:equipment_sheet.notifications")}>
            <LinesTable label={tr("maintenance:equipment_sheet.notifications")} empty={tr("maintenance:equipment_sheet.aucune")}
              columns={[{ label: tr("maintenance:ui.number"), whole: true, wide: true }, { label: tr("maintenance:ui.title"), primary: true }, { label: tr("maintenance:ui.status") }, { label: tr("maintenance:ui.reported"), whole: true, wide: true }]}
              rows={d!.notifications.map((n) => ({ key: n.id, cells: [<Link className={link} to={`/maintenance/transactions?notification=${n.id}`}>{n.number}</Link>, n.title,
                <MaintenanceStatus status={n.status} label={NOTIFICATION_STATUS_LABEL[n.status]} />, formatDate(n.reported_at)] }))} />
          </Section>
          <EquipmentStops tenantId={tenantId} equipmentId={id} />
          <Section id="eam-sheet-bom" title={tr("maintenance:equipment_sheet.nomenclature")} action={<Button size="sm" variant="outline" disabled={!canEngineer || busy}
            onClick={() => setBom(true)}>{tr("maintenance:equipment_sheet.modifier_la_nomenclature")}</Button>}>
            <LinesTable label={tr("maintenance:equipment_sheet.nomenclature")} testId="eam-equipment-bom" empty={tr("maintenance:equipment_sheet.aucune_piece")}
              columns={[{ label: tr("maintenance:ui.part"), primary: true }, { label: tr("maintenance:ui.quantity"), numeric: true }, { label: tr("maintenance:ui.note"), wide: true }]}
              rows={(d!.bom ?? []).map((b) => ({ key: b.item_id, cells: [`${b.item_code} — ${b.item_name}`, `${formatQuantity(b.quantity)}${b.unit ? ` ${b.unit}` : ""}`, b.note || "—"] }))} />
          </Section>
          <Section id="eam-sheet-structure" title={tr("maintenance:structure.title")}>
            <LoadError query={structure} />
            {structure.data && <StructureTree tenantId={tenantId} setup={setup} structure={structure.data} />}
          </Section>
          <MaintenanceWarranties tenantId={tenantId} setup={setup} equipmentId={id} />
          <MaintenanceClaims tenantId={tenantId} setup={setup} equipmentId={id} />
          <Section id="eam-sheet-installations" title={tr("maintenance:equipment_sheet.installations")}>
            <LinesTable label={tr("maintenance:equipment_sheet.installations")} empty={tr("maintenance:equipment_sheet.aucune_installation")}
              columns={[{ label: tr("maintenance:equipment_sheet.ou"), primary: true }, { label: tr("maintenance:equipment_sheet.installe") }, { label: tr("maintenance:equipment_sheet.demonte") }, { label: tr("maintenance:equipment_sheet.motif"), wide: true }]}
              rows={d!.installations.map((i) => ({ key: i.id, cells: [where(i),
                <>{formatMoment(i.installed_at)}<div className="text-xs text-muted-foreground">{personName(i.installed_by_name)}</div></>,
                i.removed_at ? <>{formatMoment(i.removed_at)}<div className="text-xs text-muted-foreground">{personName(i.removed_by_name)}</div></> : "—",
                i.removal_reason ?? i.install_reason ?? "—"] }))} />
          </Section>
          <UnsavedZone className="" version={d!.object.version}><TimeModelSection tenantId={tenantId} equipmentId={id} object={d!.object} canEdit={canEdit} /></UnsavedZone>
          <Attachments docType="eam_equipment" docId={d!.equipment.id} />
          <Section id="eam-sheet-log" title={tr("maintenance:equipment_sheet.journal")}>
            <ul className="space-y-0.5">{d!.events.map((e) => <li key={e.seq}>{formatMoment(e.occurred_at)} · {eventLabel(e.action)} · {personName(e.actor_name)}</li>)}</ul>
          </Section>
        </div>}
      {bom && d && <BomDialog setup={setup} lines={d.bom ?? []} busy={busy} onClose={() => setBom(false)}
        onSubmit={async (data) => { if (await run("save_bom", { equipment_id: d.equipment.id, expected_version: d.bom_version ?? 0, ...data }, tr("maintenance:messages.nomenclature_enregistree"))) setBom(false); }} />}
      {step && d?.object && <StepDialog step={step} setup={setup} mobile={d.object.is_mobile} equipmentId={d.equipment.id}
        version={d.object.version} busy={busy} onClose={() => setStep(null)}
        onSubmit={async (data) => { if (await run(step, data, tr("maintenance:tpl.step_saved", { step: STEP_TITLE[step] }))) setStep(null); }} />}
    </CardContent>
  </Card>;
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
  const zone = useUnsavedZone();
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
      <Button size="sm" disabled={!canEdit || busy || invalid} onClick={async () => {
        if (await run("set_object_time_model", {
          equipment_id: equipmentId, expected_version: object.version, operating_calendar_id: calendar || null, operating_hours_per_day: hpd,
        }, tr("maintenance:messages.temps_d_ouverture_enregistre"))) zone.saved();
      }}>{tr("maintenance:equipment_sheet.enregistrer")}</Button>
    </div>
    {invalid && <p className="text-xs text-destructive">{tr("maintenance:equipment_sheet.plus_de_0_et_au_plus_24_heures")}</p>}
  </div>;
}

function StepDialog({ step, setup, mobile, equipmentId, version, busy, onClose, onSubmit }: {
  step: Step; setup: MaintenanceSetup; mobile: boolean; equipmentId: string; version: number; busy: boolean; onClose: () => void;
  onSubmit: (data: Record<string, unknown>) => void;
}) {
  const now = toLocalInput(new Date().toISOString());
  const [moment, setMoment] = useState(step === "install" || step === "dismantle" ? now : now.slice(0, 10));
  const [reason, setReason] = useState("");
  const [target, setTarget] = useState("location");
  const [location, setLocation] = useState(() => {
    const known = setup.equipment.find((e) => e.id === equipmentId)?.functional_location_id;
    return setup.locations.some((l) => l.active && l.id === known) ? known! : "";
  });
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
      {target === "location" && <PlaceNotice setup={setup} locationId={location} equipmentId={equipmentId} mobile={mobile} />}
    </>}
    <div className="space-y-1"><Label htmlFor="eam-step-date">{timed ? tr("maintenance:equipment_sheet.date_et_heure") : tr("maintenance:equipment_sheet.date")}</Label>
      <Input id="eam-step-date" type={timed ? "datetime-local" : "date"} value={moment} onChange={(e) => setMoment(e.target.value)} /></div>
    {step !== "commission" && <div className="space-y-1"><Label htmlFor="eam-step-reason">{tr("maintenance:equipment_sheet.motif")}{reasonRequired ? " *" : ""}</Label>
      <Textarea id="eam-step-reason" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} /></div>}
  </FormDialog>;
}
