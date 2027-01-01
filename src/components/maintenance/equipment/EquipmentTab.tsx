import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useEffect, useMemo, useRef, useState } from "react";
import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { PaginationBar } from "@/components/DataTableControls";
import { PAGE_SIZE } from "@/components/maintenance/common/lists";
import { useTableFeatures } from "@/hooks/use-table-features";
import { matchesSearch } from "@/lib/maintenance-views";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EquipmentSheet } from "@/components/maintenance/MaintenanceEquipmentSheet";
import { IdentifyEquipmentDialog } from "@/components/maintenance/MaintenanceIdentify";
import { ObjectClassFields } from "@/components/maintenance/MaintenanceClasses";
import { MasterDataImportDialog } from "@/components/maintenance/MaintenanceImport";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, useSelection } from "@/components/BulkSelection";
import { printEquipmentLabels } from "@/lib/maintenance-labels";
import { useAnalyticsSetup } from "@/hooks/use-analytics-setup";
import { FieldSelect, formatDate, formatHours } from "@/components/maintenance/MaintenanceCommon";
import { useMaintenanceEquipment, useMaintenanceRead } from "@/hooks/use-maintenance";
import {
  CRITICALITY_LABEL, NOTIFICATION_STATUS_LABEL, ORDER_STATUS_LABEL, TECHNICAL_STATUS_LABEL, characteristicInput, characteristicText,
  type MaintenanceEngineering, type MaintenanceEquipment, type MaintenanceEquipmentDetail, type MaintenanceSetup,
  personName,
} from "@/lib/maintenance";
import { SidePanel } from "@/components/maintenance/MaintenanceForms";
import { tr } from "@/i18n";
import { PlaceNotice } from "@/components/maintenance/equipment/PlaceNotice";
import { useSave } from "@/components/maintenance/common/use-save";

const STATUS_LABEL = TECHNICAL_STATUS_LABEL;

const equipmentId = (e: MaintenanceEquipment) => e.id;

export function EquipmentTab({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const [editing, setEditing] = useState<MaintenanceEquipment | null>(null);
  const [history, setHistory] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [params, setParams] = useSearchParams();
  const linkedCode = params.get("code");
  const sheet = params.get("equipment");
  const openSheet = (id: string | null) => setParams(id ? { tab: "equipment", equipment: id } : { tab: "equipment" });
  // En quittant la fiche (bouton ou Retour), le focus revient sur l'équipement dans la liste.
  const lastOpened = useRef<string | null>(null);
  useEffect(() => {
    if (sheet) lastOpened.current = sheet;
    else if (lastOpened.current) { document.getElementById(`eam-sheet-open-${lastOpened.current}`)?.focus(); lastOpened.current = null; }
  }, [sheet]);
  const [identifying, setIdentifying] = useState(Boolean(linkedCode));
  const closeIdentify = () => {
    setIdentifying(false);
    if (linkedCode) { const next = new URLSearchParams(params); next.delete("code"); setParams(next, { replace: true }); }
  };
  const { save, busy } = useSave(tenantId);
  const canEdit = setup.permissions["maintenance.master_data"] === true;
  const locationName = (id: string | null) => setup.locations.find((l) => l.id === id)?.name ?? "—";
  const sel = useSelection(setup.equipment, equipmentId);
  const [search, setSearch] = useState("");
  const found = useMemo(() => {
    const places = new Map(setup.locations.map((l) => [l.id, `${l.code} ${l.name}`]));
    return setup.equipment.filter((e) => matchesSearch(search, e.code, e.name, places.get(e.functional_location_id ?? "")));
  }, [setup.equipment, setup.locations, search]);
  const grid = useGrid<MaintenanceEquipment>("equipment", [
    { key: "select", label: "", kind: "selection", pin: "start", render: (e) => <SelectCell sel={sel} id={e.id} label={tr("maintenance:tpl.select_equipment", { code: e.code })} /> },
    { key: "code", label: tr("maintenance:master_data.code"), text: (e) => e.code, cellClassName: "font-mono text-xs", cell: (e) => <>{e.code}</> },
    { key: "name", label: tr("maintenance:master_data.designation"), kind: "primary", text: (e) => e.name, cell: (e) => <>{e.name}{e.asset_code && <div className="text-xs text-muted-foreground">{tr("maintenance:master_data.immobilisation")} {e.asset_code}</div>}</> },
    { key: "location", label: tr("maintenance:master_data.emplacement_fonctionnel"), text: (e) => e.functional_location_id ? locationName(e.functional_location_id) : "", cell: (e) => <>{locationName(e.functional_location_id)}</> },
    { key: "criticality", label: tr("maintenance:master_data.criticite"), filter: "values", text: (e) => e.criticality ? CRITICALITY_LABEL[e.criticality] : "", cell: (e) => <>{e.criticality ? CRITICALITY_LABEL[e.criticality] : "—"}</> },
    { key: "status", label: tr("maintenance:master_data.statut_technique"), filter: "values", text: (e) => e.technical_status ? STATUS_LABEL[e.technical_status] : tr("maintenance:master_data.non_decrit"), cell: (e) => <>{e.technical_status ? <MaintenanceStatus status={e.technical_status} label={STATUS_LABEL[e.technical_status]} /> : tr("maintenance:master_data.non_decrit")}</> },
    { key: "actions", label: tr("maintenance:master_data.actions"), kind: "actions", pin: "end", headClassName: "text-right", cellClassName: "text-right", cell: (e) => <><div className="flex flex-wrap justify-end gap-1 max-md:justify-start">
              <Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setEditing(e)}>{tr("maintenance:master_data.decrire")}</Button>
              <Button id={`eam-sheet-open-${e.id}`} size="sm" variant="outline" disabled={e.object_version === 0} onClick={() => openSheet(e.id)}>{tr("maintenance:master_data.fiche")}</Button>
              <Button size="sm" variant="ghost" onClick={() => setHistory(e.id)}>{tr("maintenance:master_data.historique")}</Button>
            </div></> },
  ], found);
  // Une ligne masquée par un filtre de colonne ne doit pas rester dans une action groupée.
  const clearSelection = sel.clear;
  useEffect(() => { clearSelection(); }, [grid.filterKey, clearSelection]);
  const table = useTableFeatures({ data: grid.rows, pageSize: PAGE_SIZE });
  const firstPage = table.setPage;
  useEffect(() => { firstPage(0); }, [grid.viewKey, firstPage]);
  const [printing, setPrinting] = useState(false);
  const printLabels = async () => {
    setPrinting(true);
    try {
      await printEquipmentLabels(sel.chosen.map((e) => ({ code: e.code, name: e.name,
        location: e.functional_location_id ? locationName(e.functional_location_id) : e.location })), window.location.origin);
      toast.success(tr("maintenance:tpl.labels_generated", { n: sel.chosen.length }));
    } catch (error) {
      toast.error(tr("maintenance:messages.impossible_de_generer_les_etiquettes"), { description: error instanceof Error ? error.message : undefined });
    } finally { setPrinting(false); }
  };
  // La fiche remplace la liste ; celle-ci reste montée pour garder recherche, page et sélection.
  return <>
  {sheet && <EquipmentSheet key={sheet} tenantId={tenantId} setup={setup} id={sheet} onClose={() => openSheet(null)} />}
  <Card className={sheet ? "hidden" : undefined}>
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2"><CardTitle>{tr("maintenance:master_data.equipements")}</CardTitle>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => setIdentifying(true)}>{tr("maintenance:master_data.identifier")}</Button>
        <Button variant="outline" disabled={!canEdit} onClick={() => setImporting(true)}>{tr("maintenance:master_data.importer")}</Button>
      </div></CardHeader>
    {identifying && <IdentifyEquipmentDialog tenantId={tenantId} initialCode={linkedCode ?? undefined} onClose={closeIdentify}
      onFound={(id) => { setIdentifying(false); openSheet(id); }} />}
    {importing && <MasterDataImportDialog tenantId={tenantId} onClose={() => setImporting(false)} />}
    <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="eam-equipment-bulk">
      <BulkButton count={sel.chosen.length} label={tr("maintenance:master_data.etiquettes_qr")} disabled={printing} onClick={printLabels} />
    </BulkBar>
    <CardContent className="overflow-x-auto">
      <div className="mb-3 max-w-md space-y-1"><Label htmlFor="eam-equipment-search">{tr("maintenance:ui.search_equipment")}</Label>
        <Input id="eam-equipment-search" type="search" value={search} maxLength={100} placeholder={tr("maintenance:ui.search_equipment_hint")}
          onChange={(e) => { setSearch(e.target.value); table.setPage(0); }} /></div>
      <GridStatus grid={grid} />
      <Table aria-label={tr("maintenance:master_data.equipements")} mobileColumns={grid.mobileColumns}>
        <TableHeader><TableRow>{grid.heads({ select: <SelectAllHead sel={sel} pageIds={table.pagedData.map(equipmentId)} label={tr("maintenance:master_data.selectionner_tous_les_equipements")} /> })}</TableRow></TableHeader>
        <TableBody>
          {table.pagedData.map((e) => <TableRow key={e.id}>{grid.cells(e)}</TableRow>)}
          <GridNoMatch grid={grid} />
          {setup.equipment.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">
            {tr("maintenance:master_data.aucun_equipement_enregistrez_les_dans_stocks")}</TableCell></TableRow>}
          {setup.equipment.length > 0 && found.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">
            {tr("maintenance:ui.no_match")}</TableCell></TableRow>}
        </TableBody>
      </Table>
      <PaginationBar page={table.page} totalPages={table.totalPages} totalItems={table.totalItems} pageSize={PAGE_SIZE} onPageChange={table.setPage} />
    </CardContent>
    {editing && <ObjectDialogLoader tenantId={tenantId} setup={setup} equipment={editing} busy={busy} onClose={() => setEditing(null)}
      onSubmit={async (data) => { if (await save("save_object", data, tr("maintenance:messages.equipement_decrit"))) setEditing(null); }} />}
    {history && <HistoryDialog tenantId={tenantId} id={history} onClose={() => setHistory(null)} />}
  </Card></>;
}

/** Attend la fiche (classe et valeurs actuelles) avant d'ouvrir « Décrire » : le formulaire part de l'état enregistré. */
function ObjectDialogLoader(props: { tenantId: string; setup: MaintenanceSetup; equipment: MaintenanceEquipment; busy: boolean;
  onClose: () => void; onSubmit: (data: Record<string, unknown>) => void }) {
  const described = props.equipment.object_version > 0;
  const detail = useMaintenanceRead<MaintenanceEquipmentDetail>(props.tenantId, "read_equipment_detail", { id: props.equipment.id }, described);
  const engineering = useMaintenanceRead<MaintenanceEngineering>(props.tenantId, "read_engineering");
  if ((described && detail.isPending) || engineering.isPending) return null;
  return <ObjectDialog {...props} engineering={engineering.data} detail={described ? detail.data : undefined} />;
}

function ObjectDialog({ setup, equipment, busy, onClose, onSubmit, engineering, detail }: {
  setup: MaintenanceSetup; equipment: MaintenanceEquipment; busy: boolean; onClose: () => void;
  onSubmit: (data: Record<string, unknown>) => void; engineering?: MaintenanceEngineering; detail?: MaintenanceEquipmentDetail;
}) {
  const [classId, setClassId] = useState(detail?.object?.class_id ?? "");
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries((detail?.characteristics ?? []).map((c) => [c.code, characteristicText(c.value)])));
  const classCodes = new Set((engineering?.classes ?? []).find((c) => c.id === classId)?.characteristics
    .map((x) => (engineering?.characteristics ?? []).find((c) => c.id === x.characteristic_id)?.code).filter(Boolean) as string[]);
  const [location, setLocation] = useState(equipment.functional_location_id ?? "");
  const [parent, setParent] = useState(equipment.parent_equipment_id ?? "");
  const [criticality, setCriticality] = useState<string>(equipment.criticality ?? "medium");
  const [status, setStatus] = useState(equipment.technical_status ?? "in_service");
  // D-B (gel du 20/12/2026) : section reprise sur chaque nouvel ordre de l'équipement.
  const analytics = useAnalyticsSetup();
  const currentSection = detail?.object?.analytic_value_id ?? "";
  const [section, setSection] = useState(currentSection);
  const sections = (analytics.data?.axes ?? []).filter((a) => a.active)
    .flatMap((a) => a.values.filter((v) => v.active || v.id === currentSection).map((v) => ({ value: v.id, label: `${a.code} / ${v.code} — ${v.name}` })));
  const parents = setup.equipment.filter((e) => e.id !== equipment.id && e.object_version > 0);
  return <SidePanel busy={busy} onClose={onClose} title={<>{equipment.code} — {equipment.name}</>}
    footer={<Button disabled={busy} onClick={() => onSubmit({
          equipment_id: equipment.id, expected_version: equipment.object_version, functional_location_id: location || null,
          parent_equipment_id: parent || null, criticality, technical_status: status, class_id: classId || null,
          analytic_value_id: section || null,
          ...(classId ? { characteristics: Object.fromEntries([...classCodes].map((code) => [code, characteristicInput(values[code] ?? "")])) } : {}),
        })}>{tr("maintenance:master_data.enregistrer")}</Button>}>
    <FieldSelect id="eam-object-location" label={tr("maintenance:master_data.emplacement_fonctionnel")} value={location} onChange={setLocation} placeholder="—"
      options={setup.locations.filter((l) => l.active).map((l) => ({ value: l.id, label: `${l.code} — ${l.name}` }))} />
    {!parent && location !== (equipment.functional_location_id ?? "") && <PlaceNotice setup={setup} locationId={location} equipmentId={equipment.id} mobile={detail?.object?.is_mobile} />}
    <FieldSelect id="eam-object-parent" label={tr("maintenance:master_data.equipement_parent")} value={parent} onChange={setParent} placeholder="—"
      options={parents.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />
    <ObjectClassFields engineering={engineering} classId={classId} onClassChange={setClassId} values={values} onValuesChange={setValues} />
    <FieldSelect id="eam-object-criticality" label={tr("maintenance:master_data.criticite")} value={criticality} onChange={setCriticality}
      disabled={Boolean(detail?.assessment)} options={Object.entries(CRITICALITY_LABEL).map(([value, label]) => ({ value, label }))} />
    {detail?.assessment && <p className="text-xs text-muted-foreground">{tr("maintenance:reliability.assessed_locked")}</p>}
    <FieldSelect id="eam-object-status" label={tr("maintenance:master_data.statut_technique")} value={status} onChange={setStatus}
      disabled={status === "planned" || status === "decommissioned"}
      options={Object.entries(STATUS_LABEL).filter(([value]) => equipment.object_version === 0
        ? value !== "decommissioned" : value === status || value === "in_service" || value === "out_of_service")
        .map(([value, label]) => ({ value, label }))} />
    <FieldSelect id="eam-object-section" label={tr("maintenance:audit.default_section")} value={section} onChange={setSection}
      placeholder={tr("maintenance:services_bom.aucune")} options={sections} />
    <p className="text-xs text-muted-foreground">{tr("maintenance:audit.default_section_hint")}</p>
    <p className="text-xs text-muted-foreground">{tr("maintenance:master_data.mise_en_service_installation_demontage_et")}</p>
  </SidePanel>;
}

function HistoryDialog({ tenantId, id, onClose }: { tenantId: string; id: string; onClose: () => void }) {
  const detail = useMaintenanceEquipment(tenantId, id);
  const link = "underline underline-offset-4 max-md:inline-flex max-md:min-h-11 max-md:items-center";
  return <SidePanel busy={false} onClose={onClose} cancelLabel={tr("maintenance:transactions.fermer")} testId="eam-equipment-history"
    title={`${tr("maintenance:master_data.historique_de_maintenance")} ${detail.data?.equipment.code ?? ""}`}>
      {detail.isPending ? <p className="text-sm text-muted-foreground">{tr("maintenance:master_data.chargement")}</p>
        : detail.error && !detail.data ? <p role="alert" className="text-sm text-destructive">{detail.error.message}</p>
        : <div className="space-y-3 text-sm">
          <div><h3 className="font-semibold">{tr("maintenance:master_data.ordres_de_travail")}</h3>
            <ul>{detail.data!.orders.map((o) => <li key={o.id}><Link className={link} to={`/maintenance/transactions?tab=orders&order=${o.id}`}>{o.number}</Link> · {o.title} · {ORDER_STATUS_LABEL[o.status]} ·
              {` ${formatHours(o.actual_hours)}`}</li>)}{detail.data!.orders.length === 0 && <li className="text-muted-foreground">{tr("maintenance:master_data.aucun")}</li>}</ul></div>
          <div><h3 className="font-semibold">{tr("maintenance:master_data.notifications")}</h3>
            <ul>{detail.data!.notifications.map((n) => <li key={n.id}><Link className={link} to={`/maintenance/transactions?tab=notifications&search=${encodeURIComponent(n.number)}`}>{n.number}</Link> · {n.title} · {NOTIFICATION_STATUS_LABEL[n.status]} ·
              {` ${formatDate(n.reported_at)}`}</li>)}{detail.data!.notifications.length === 0 && <li className="text-muted-foreground">{tr("maintenance:master_data.aucune")}</li>}</ul></div>
          <div><h3 className="font-semibold">{tr("maintenance:master_data.garde_stocks")}</h3>
            <ul>{detail.data!.custody.map((c, i) => <li key={i}>{formatDate(String(c.occurred_on ?? ""))} · {tr(`common:equipment.event.${String(c.action)}`)} ·
              {` ${personName(c.actor_name as string | null)}`}</li>)}{detail.data!.custody.length === 0 && <li className="text-muted-foreground">{tr("maintenance:master_data.aucun_mouvement")}</li>}</ul></div>
        </div>}
  </SidePanel>;
}
