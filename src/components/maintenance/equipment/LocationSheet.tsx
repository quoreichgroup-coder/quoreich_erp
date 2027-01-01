import { useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Link } from "react-router-dom";
import { LinesTable, Section } from "@/components/maintenance/common/lines";
import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { PlaceNotice } from "@/components/maintenance/equipment/PlaceNotice";
import { StructureTree } from "@/components/maintenance/equipment/StructureTree";
import { FieldSelect, formatDate, formatMoment, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { BomDialog } from "@/components/maintenance/MaintenanceServicesBom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import { tr } from "@/i18n";
import { eventLabel, NOTIFICATION_STATUS_LABEL, ORDER_STATUS_LABEL, personName, toLocalInput, type MaintenanceSetup } from "@/lib/maintenance";
import type { LocationDetail } from "@/lib/maintenance-structure";

const t = (key: string, values?: Record<string, unknown>) => tr(`maintenance:location_sheet.${key}`, values);
const link = "underline underline-offset-4 max-md:inline-flex max-md:min-h-11 max-md:items-center";

/** Fiche d'un emplacement fonctionnel (V485) : sa place, sa structure dépliée, ses pièces, et les travaux de tout ce qu'il porte. */
export function LocationSheet({ tenantId, setup, id, onClose, onEdit, onAddChild }: {
  tenantId: string; setup: MaintenanceSetup; id: string; onClose: () => void; onEdit: () => void; onAddChild: () => void;
}) {
  const query = useMaintenanceRead<LocationDetail>(tenantId, "read_location", { id });
  const { run, busy } = useMaintenanceRun(tenantId);
  const [dialog, setDialog] = useState<"bom" | "install" | null>(null);
  const canEdit = setup.permissions["maintenance.master_data"] === true, canEngineer = setup.permissions["maintenance.engineering"] === true;
  const title = useRef<HTMLHeadingElement>(null);
  const d = query.data;
  const shown = d?.location.id;
  useEffect(() => { if (shown) title.current?.focus(); }, [shown]);
  const close = () => setDialog(null);
  const counters = d ? ([["locations", d.counts.locations], ["equipment", d.counts.equipment], ["open_orders", d.counts.open_orders], ["open_notifications", d.counts.open_notifications]] as const) : [];
  return <Card data-testid="eam-location-sheet">
    <CardHeader className="space-y-2">
      <Button variant="ghost" size="sm" className="-ml-3 self-start" onClick={onClose}><ArrowLeft aria-hidden="true" className="mr-1 size-4" />{t("back")}</Button>
      <CardTitle ref={title} tabIndex={-1} className="break-words leading-tight outline-none max-md:text-xl">{t("title")} {d ? `${d.location.code} — ${d.location.name}` : ""}</CardTitle>
      {d && <nav aria-label={t("path")} className="flex flex-wrap items-center gap-x-1 text-sm text-muted-foreground">
        {d.path.map((p) => <span key={p.id}><Link className={link} to={{ search: `?tab=locations&location=${p.id}` }}>{p.code}</Link> /</span>)}
        <span>{d.location.code}</span>{!d.location.active && <span> · {tr("maintenance:master_data.inactif")}</span>}</nav>}
      {d && <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!canEdit || busy || !d.location.active} onClick={() => setDialog("install")}>{t("install")}</Button>
        <Button size="sm" variant="outline" disabled={!canEdit || !d.location.active} onClick={onAddChild}>{t("add_child")}</Button>
        <Button size="sm" variant="outline" disabled={!canEngineer || busy} onClick={() => setDialog("bom")}>{t("edit_bom")}</Button>
        <Button size="sm" variant="outline" disabled={!canEdit} onClick={onEdit}>{tr("maintenance:master_data.modifier")}</Button>
      </div>}
    </CardHeader>
    <CardContent className="space-y-6 text-sm">
      <LoadError query={query} />
      {query.isPending && <p className="text-muted-foreground">{tr("maintenance:equipment_sheet.chargement")}</p>}
      {d && <>
        <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="eam-location-counts">{counters.map(([key, n]) =>
          <div key={key} className="rounded-md border p-3"><dt className="text-xs text-muted-foreground">{t(key)}</dt><dd className="text-xl font-semibold">{n}</dd></div>)}</dl>
        <Section id="eam-location-structure" title={tr("maintenance:structure.title")}><StructureTree tenantId={tenantId} setup={setup} structure={d.structure} /></Section>
        <Section title={tr("maintenance:equipment_sheet.ordres_de_travail")}><LinesTable label={tr("maintenance:equipment_sheet.ordres_de_travail")} empty={tr("maintenance:equipment_sheet.aucun")}
          columns={[{ label: tr("maintenance:ui.number"), whole: true }, { label: tr("maintenance:ui.title"), primary: true }, { label: tr("maintenance:reporting.equipement") }, { label: tr("maintenance:ui.status") }]}
          rows={d.orders.map((o) => ({ key: o.id, cells: [<Link className={link} to={`/maintenance/transactions?tab=orders&order=${o.id}`}>{o.number}</Link>, o.title, o.equipment_code ?? "—",
            <MaintenanceStatus status={o.status} label={ORDER_STATUS_LABEL[o.status]} />] }))} /></Section>
        <Section title={tr("maintenance:equipment_sheet.notifications")}><LinesTable label={tr("maintenance:equipment_sheet.notifications")} empty={tr("maintenance:equipment_sheet.aucune")}
          columns={[{ label: tr("maintenance:ui.number"), whole: true }, { label: tr("maintenance:ui.title"), primary: true }, { label: tr("maintenance:reporting.equipement") }, { label: tr("maintenance:ui.status") }, { label: tr("maintenance:ui.reported"), whole: true }]}
          rows={d.notifications.map((n) => ({ key: n.id, cells: [<Link className={link} to={`/maintenance/transactions?tab=notifications&search=${encodeURIComponent(n.number)}`}>{n.number}</Link>, n.title, n.equipment_code ?? "—",
            <MaintenanceStatus status={n.status} label={NOTIFICATION_STATUS_LABEL[n.status]} />, formatDate(n.reported_at)] }))} /></Section>
        <Section title={t("plans")}><LinesTable label={t("plans")} empty={tr("maintenance:equipment_sheet.aucun")}
          columns={[{ label: tr("maintenance:master_data.code"), whole: true }, { label: tr("maintenance:master_data.nom"), primary: true }, { label: tr("maintenance:reporting.equipement") }, { label: tr("maintenance:master_data.etat") }]}
          rows={d.plans.map((p) => ({ key: p.id, cells: [p.code, p.name, p.equipment_code, tr(p.status === "active" ? "maintenance:master_data.actif" : "maintenance:master_data.inactif")] }))} /></Section>
        <Section title={tr("maintenance:equipment_sheet.journal")}><ul className="space-y-0.5">{d.events.map((e) => <li key={e.seq}>{formatMoment(e.occurred_at)} · {eventLabel(e.action)} · {personName(e.actor_name)}</li>)}</ul></Section>
        {dialog === "bom" && <BomDialog setup={setup} title={t("bom_title", { code: d.location.code })} help={t("bom_help")} lines={d.bom.lines} busy={busy} onClose={close}
          onSubmit={async (data) => { if (await run("save_object_bom", { functional_location_id: id, expected_version: d.bom.version, ...data }, tr("maintenance:messages.nomenclature_enregistree"))) close(); }} />}
        {dialog === "install" && <InstallDialog setup={setup} id={id} code={d.location.code} busy={busy} onClose={close}
          onSubmit={async (data) => { if (await run("install", { ...data, functional_location_id: id }, t("installed"))) close(); }} />}
      </>}
    </CardContent>
  </Card>;
}

function InstallDialog({ setup, id, code, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; id: string; code: string; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  // Un équipement déjà placé se démonte d'abord depuis sa fiche : la base le refuserait.
  const free = setup.equipment.filter((e) => e.object_version > 0 && e.technical_status !== "decommissioned" && !e.functional_location_id && !e.parent_equipment_id);
  const [equipment, setEquipment] = useState("");
  const [at, setAt] = useState(toLocalInput(new Date().toISOString()));
  const chosen = free.find((e) => e.id === equipment);
  return <FormDialog title={t("install_title", { code })} busy={busy} canSubmit={Boolean(chosen && at)} onClose={onClose} submitLabel={t("install")}
    onSubmit={() => onSubmit({ equipment_id: chosen!.id, expected_version: chosen!.object_version, installed_at: new Date(at).toISOString() })}>
    <FieldSelect id="eam-location-install" label={tr("maintenance:reporting.equipement")} value={equipment} onChange={setEquipment} placeholder={tr("maintenance:equipment_sheet.choisir")}
      options={free.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />
    <PlaceNotice setup={setup} locationId={id} equipmentId={equipment} />
    <TextField id="eam-location-install-at" label={tr("maintenance:equipment_sheet.date_et_heure")} type="datetime-local" value={at} onChange={setAt} />
    <p className="text-xs text-muted-foreground">{t(free.length ? "install_help" : "install_none")}</p>
  </FormDialog>;
}
