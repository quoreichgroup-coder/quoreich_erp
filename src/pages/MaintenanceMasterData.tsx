import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EquipmentSheet } from "@/components/maintenance/MaintenanceEquipmentSheet";
import { IdentifyEquipmentDialog } from "@/components/maintenance/MaintenanceIdentify";
import { TaskListsTab } from "@/components/maintenance/MaintenanceTaskLists";
import { ClassesTab, ObjectClassFields } from "@/components/maintenance/MaintenanceClasses";
import { CalendarsTab } from "@/components/maintenance/MaintenanceCalendars";
import { MasterDataImportDialog } from "@/components/maintenance/MaintenanceImport";
import { BulkBar, BulkButton, SelectAllHead, SelectCell, useSelection } from "@/components/BulkSelection";
import { printEquipmentLabels } from "@/lib/maintenance-labels";
import { useAnalyticsSetup } from "@/hooks/use-analytics-setup";
import { useMaintenanceCalendars } from "@/hooks/use-maintenance";
import { FieldSelect, MaintenancePage, formatDate, formatHours, formatMoney } from "@/components/maintenance/MaintenanceCommon";
import { maintenanceErrorMessage, useMaintenanceEquipment, useMaintenanceMutation, useMaintenanceRead } from "@/hooks/use-maintenance";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { parseAmount } from "@/lib/maintenance";
import { useCodeStructures } from "@/hooks/use-code-structures";
import { levelsSummary, maskExample, maskLevel, parentCode } from "@/lib/code-structures";
import { useMaintenanceRun } from "@/hooks/use-maintenance";
import {
  CRITICALITY_LABEL, NOTIFICATION_STATUS_LABEL, ORDER_STATUS_LABEL, TECHNICAL_STATUS_LABEL, characteristicInput, characteristicText,
  type MaintenanceEngineering, type MaintenanceEquipment, type MaintenanceEquipmentDetail, type MaintenanceLocation, type MaintenanceSetup, type MaintenanceWorkCenter, type MaintenanceCalendar,
} from "@/lib/maintenance";

import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
const STATUS_LABEL = TECHNICAL_STATUS_LABEL;

export default function MaintenanceMasterData() {
  // Charge le catalogue Maintenance (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("maintenance");
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab");
  const tab = ["locations", "work-centers", "calendars", "task-lists", "classes"].includes(requested ?? "") ? requested! : "equipment";
  return <MaintenancePage title={tr("maintenance:master_data.donnees_de_base_de_maintenance")}
    description={tr("maintenance:master_data.les_equipements_viennent_du_registre_stocks")}>
    {({ tenantId, setup }) => <Tabs value={tab} onValueChange={(value) => setParams({ tab: value }, { replace: true })}>
      <TabsList>
        <TabsTrigger value="equipment">{tr("maintenance:master_data.equipements")}</TabsTrigger>
        <TabsTrigger value="locations">{tr("maintenance:master_data.emplacements_fonctionnels")}</TabsTrigger>
        <TabsTrigger value="work-centers">{tr("maintenance:master_data.postes_de_travail")}</TabsTrigger>
        <TabsTrigger value="calendars">{tr("maintenance:master_data.calendriers")}</TabsTrigger>
        <TabsTrigger value="task-lists">{tr("maintenance:master_data.gammes")}</TabsTrigger>
        <TabsTrigger value="classes">{tr("maintenance:master_data.classes")}</TabsTrigger>
      </TabsList>
      <TabsContent value="equipment"><EquipmentTab tenantId={tenantId} setup={setup} /></TabsContent>
      <TabsContent value="locations"><LocationsTab tenantId={tenantId} setup={setup} /></TabsContent>
      <TabsContent value="work-centers"><WorkCentersTab tenantId={tenantId} setup={setup} /></TabsContent>
      <TabsContent value="calendars"><CalendarsTab tenantId={tenantId} setup={setup} /></TabsContent>
      <TabsContent value="task-lists"><TaskListsTab tenantId={tenantId} setup={setup} /></TabsContent>
      <TabsContent value="classes"><ClassesTab tenantId={tenantId} setup={setup} /></TabsContent>
    </Tabs>}
  </MaintenancePage>;
}

function useSave(tenantId: string) {
  const mutation = useMaintenanceMutation(tenantId);
  return {
    busy: mutation.isPending,
    save: async (action: "save_object" | "save_location", data: Record<string, unknown>, done: string) => {
      try {
        await mutation.mutateAsync({ action, data });
        toast.success(done);
        return true;
      } catch (error) {
        toast.error(maintenanceErrorMessage(error));
        return false;
      }
    },
  };
}

const equipmentId = (e: MaintenanceEquipment) => e.id;

function EquipmentTab({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const [editing, setEditing] = useState<MaintenanceEquipment | null>(null);
  const [history, setHistory] = useState<string | null>(null);
  const [sheet, setSheet] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [params, setParams] = useSearchParams();
  const linkedCode = params.get("code");
  const [identifying, setIdentifying] = useState(Boolean(linkedCode));
  const closeIdentify = () => {
    setIdentifying(false);
    if (linkedCode) { const next = new URLSearchParams(params); next.delete("code"); setParams(next, { replace: true }); }
  };
  const { save, busy } = useSave(tenantId);
  const canEdit = setup.permissions["maintenance.master_data"] === true;
  const locationName = (id: string | null) => setup.locations.find((l) => l.id === id)?.name ?? "—";
  const sel = useSelection(setup.equipment, equipmentId);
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
  return <Card>
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2"><CardTitle>{tr("maintenance:master_data.equipements")}</CardTitle>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => setIdentifying(true)}>{tr("maintenance:master_data.identifier")}</Button>
        <Button variant="outline" disabled={!canEdit} onClick={() => setImporting(true)}>{tr("maintenance:master_data.importer")}</Button>
      </div></CardHeader>
    {identifying && <IdentifyEquipmentDialog tenantId={tenantId} initialCode={linkedCode ?? undefined} onClose={closeIdentify}
      onFound={(id) => { closeIdentify(); setSheet(id); }} />}
    {importing && <MasterDataImportDialog tenantId={tenantId} onClose={() => setImporting(false)} />}
    <BulkBar count={sel.chosen.length} onClear={sel.clear} testId="eam-equipment-bulk">
      <BulkButton count={sel.chosen.length} label={tr("maintenance:master_data.etiquettes_qr")} disabled={printing} onClick={printLabels} />
    </BulkBar>
    <CardContent className="overflow-x-auto">
      <Table aria-label={tr("maintenance:master_data.equipements")}>
        <TableHeader><TableRow>
          <SelectAllHead sel={sel} pageIds={setup.equipment.map((e) => e.id)} label={tr("maintenance:master_data.selectionner_tous_les_equipements")} />
          <TableHead>{tr("maintenance:master_data.code")}</TableHead><TableHead>{tr("maintenance:master_data.designation")}</TableHead><TableHead>{tr("maintenance:master_data.emplacement_fonctionnel")}</TableHead>
          <TableHead>{tr("maintenance:master_data.criticite")}</TableHead><TableHead>{tr("maintenance:master_data.statut_technique")}</TableHead><TableHead className="text-right">{tr("maintenance:master_data.actions")}</TableHead>
        </TableRow></TableHeader>
        <TableBody>
          {setup.equipment.map((e) => <TableRow key={e.id}>
            <SelectCell sel={sel} id={e.id} label={tr("maintenance:tpl.select_equipment", { code: e.code })} />
            <TableCell className="font-mono text-xs">{e.code}</TableCell>
            <TableCell>{e.name}{e.asset_code && <div className="text-xs text-muted-foreground">{tr("maintenance:master_data.immobilisation")} {e.asset_code}</div>}</TableCell>
            <TableCell>{locationName(e.functional_location_id)}</TableCell>
            <TableCell>{e.criticality ? CRITICALITY_LABEL[e.criticality] : "—"}</TableCell>
            <TableCell>{e.technical_status ? STATUS_LABEL[e.technical_status] : tr("maintenance:master_data.non_decrit")}</TableCell>
            <TableCell className="space-x-1 whitespace-nowrap text-right">
              <Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setEditing(e)}>{tr("maintenance:master_data.decrire")}</Button>
              <Button size="sm" variant="outline" disabled={e.object_version === 0} onClick={() => setSheet(e.id)}>{tr("maintenance:master_data.fiche")}</Button>
              <Button size="sm" variant="ghost" onClick={() => setHistory(e.id)}>{tr("maintenance:master_data.historique")}</Button>
            </TableCell>
          </TableRow>)}
          {setup.equipment.length === 0 && <TableRow><TableCell colSpan={7} className="text-center text-muted-foreground">
            {tr("maintenance:master_data.aucun_equipement_enregistrez_les_dans_stocks")}</TableCell></TableRow>}
        </TableBody>
      </Table>
    </CardContent>
    {editing && <ObjectDialogLoader tenantId={tenantId} setup={setup} equipment={editing} busy={busy} onClose={() => setEditing(null)}
      onSubmit={async (data) => { if (await save("save_object", data, tr("maintenance:messages.equipement_decrit"))) setEditing(null); }} />}
    {sheet && <EquipmentSheet tenantId={tenantId} setup={setup} id={sheet} onClose={() => setSheet(null)} />}
    {history && <HistoryDialog tenantId={tenantId} id={history} onClose={() => setHistory(null)} />}
  </Card>;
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
  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent>
      <DialogHeader><DialogTitle>{equipment.code} — {equipment.name}</DialogTitle></DialogHeader>
      <div className="space-y-3">
        <FieldSelect id="eam-object-location" label={tr("maintenance:master_data.emplacement_fonctionnel")} value={location} onChange={setLocation} placeholder="—"
          options={setup.locations.filter((l) => l.active).map((l) => ({ value: l.id, label: `${l.code} — ${l.name}` }))} />
        <FieldSelect id="eam-object-parent" label={tr("maintenance:master_data.equipement_parent")} value={parent} onChange={setParent} placeholder="—"
          options={parents.map((e) => ({ value: e.id, label: `${e.code} — ${e.name}` }))} />
        <ObjectClassFields engineering={engineering} classId={classId} onClassChange={setClassId} values={values} onValuesChange={setValues} />
        <FieldSelect id="eam-object-criticality" label={tr("maintenance:master_data.criticite")} value={criticality} onChange={setCriticality}
          options={Object.entries(CRITICALITY_LABEL).map(([value, label]) => ({ value, label }))} />
        <FieldSelect id="eam-object-status" label={tr("maintenance:master_data.statut_technique")} value={status} onChange={setStatus}
          disabled={status === "planned" || status === "decommissioned"}
          options={Object.entries(STATUS_LABEL).filter(([value]) => equipment.object_version === 0
            ? value !== "decommissioned" : value === status || value === "in_service" || value === "out_of_service")
            .map(([value, label]) => ({ value, label }))} />
        <FieldSelect id="eam-object-section" label={tr("maintenance:audit.default_section")} value={section} onChange={setSection}
          placeholder={tr("maintenance:services_bom.aucune")} options={sections} />
        <p className="text-xs text-muted-foreground">{tr("maintenance:audit.default_section_hint")}</p>
        <p className="text-xs text-muted-foreground">{tr("maintenance:master_data.mise_en_service_installation_demontage_et")}</p>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{tr("maintenance:master_data.annuler")}</Button>
        <Button disabled={busy} onClick={() => onSubmit({
          equipment_id: equipment.id, expected_version: equipment.object_version, functional_location_id: location || null,
          parent_equipment_id: parent || null, criticality, technical_status: status, class_id: classId || null,
          analytic_value_id: section || null,
          ...(classId ? { characteristics: Object.fromEntries([...classCodes].map((code) => [code, characteristicInput(values[code] ?? "")])) } : {}),
        })}>{tr("maintenance:master_data.enregistrer")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function HistoryDialog({ tenantId, id, onClose }: { tenantId: string; id: string; onClose: () => void }) {
  const detail = useMaintenanceEquipment(tenantId, id);
  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent className="max-w-2xl">
      <DialogHeader><DialogTitle>{tr("maintenance:master_data.historique_de_maintenance")} {detail.data?.equipment.code ?? ""}</DialogTitle></DialogHeader>
      {detail.isPending ? <p className="text-sm text-muted-foreground">{tr("maintenance:master_data.chargement")}</p>
        : detail.error ? <p role="alert" className="text-sm text-destructive">{detail.error.message}</p>
        : <div className="max-h-[70vh] space-y-3 overflow-y-auto text-sm">
          <div><h3 className="font-semibold">{tr("maintenance:master_data.ordres_de_travail")}</h3>
            <ul>{detail.data!.orders.map((o) => <li key={o.id}>{o.number} · {o.title} · {ORDER_STATUS_LABEL[o.status]} ·
              {` ${formatHours(o.actual_hours)}`}</li>)}{detail.data!.orders.length === 0 && <li className="text-muted-foreground">{tr("maintenance:master_data.aucun")}</li>}</ul></div>
          <div><h3 className="font-semibold">{tr("maintenance:master_data.notifications")}</h3>
            <ul>{detail.data!.notifications.map((n) => <li key={n.id}>{n.number} · {n.title} · {NOTIFICATION_STATUS_LABEL[n.status]} ·
              {` ${formatDate(n.reported_at)}`}</li>)}{detail.data!.notifications.length === 0 && <li className="text-muted-foreground">{tr("maintenance:master_data.aucune")}</li>}</ul></div>
          <div><h3 className="font-semibold">{tr("maintenance:master_data.garde_stocks")}</h3>
            <ul>{detail.data!.custody.map((c, i) => <li key={i}>{String(c.occurred_on ?? "")} · {String(c.action ?? "")} ·
              {` ${String(c.actor_name ?? "")}`}</li>)}{detail.data!.custody.length === 0 && <li className="text-muted-foreground">{tr("maintenance:master_data.aucun_mouvement")}</li>}</ul></div>
        </div>}
    </DialogContent>
  </Dialog>;
}

function LocationsTab({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const [editing, setEditing] = useState<MaintenanceLocation | "new" | null>(null);
  const [importing, setImporting] = useState(false);
  const { save, busy } = useSave(tenantId);
  const canEdit = setup.permissions["maintenance.master_data"] === true;
  const structures = useCodeStructures();
  return <Card>
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
      <CardTitle>{tr("maintenance:master_data.emplacements_fonctionnels")}</CardTitle>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={!canEdit} onClick={() => setImporting(true)}>{tr("maintenance:master_data.importer")}</Button>
        <Button disabled={!canEdit} onClick={() => setEditing("new")}>{tr("maintenance:master_data.nouvel_emplacement")}</Button>
      </div>
    </CardHeader>
    {importing && <MasterDataImportDialog tenantId={tenantId} onClose={() => setImporting(false)} />}
    <CardContent className="overflow-x-auto">
      <Table aria-label={tr("maintenance:master_data.emplacements_fonctionnels")}>
        <TableHeader><TableRow><TableHead>{tr("maintenance:master_data.code")}</TableHead><TableHead>{tr("maintenance:master_data.nom")}</TableHead><TableHead>{tr("maintenance:master_data.parent")}</TableHead>
          <TableHead>{tr("maintenance:master_data.structure")}</TableHead><TableHead>{tr("maintenance:master_data.etat")}</TableHead><TableHead className="text-right">{tr("maintenance:master_data.actions")}</TableHead></TableRow></TableHeader>
        <TableBody>
          {setup.locations.map((l) => <TableRow key={l.id}>
            <TableCell className="font-mono text-xs">{l.code}</TableCell><TableCell>{l.name}</TableCell>
            <TableCell>{setup.locations.find((p) => p.id === l.parent_id)?.code ?? "—"}</TableCell>
            <TableCell className="text-xs" data-testid="location-structure">{structures.data?.find((x) => x.id === l.structure_id)?.code
              ?? ((structures.data?.length ?? 0) > 0 ? tr("maintenance:master_data.hors_structure") : "—")}</TableCell>
            <TableCell><Badge variant="outline">{l.active ? tr("maintenance:master_data.actif") : tr("maintenance:master_data.inactif")}</Badge></TableCell>
            <TableCell className="text-right"><Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setEditing(l)}>{tr("maintenance:master_data.modifier")}</Button></TableCell>
          </TableRow>)}
          {setup.locations.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">{tr("maintenance:master_data.aucun_emplacement")}</TableCell></TableRow>}
        </TableBody>
      </Table>
    </CardContent>
    {editing && <LocationDialog setup={setup} location={editing === "new" ? null : editing} busy={busy} onClose={() => setEditing(null)}
      onSubmit={async (data) => { if (await save("save_location", data, tr("maintenance:messages.emplacement_enregistre"))) setEditing(null); }} />}
  </Card>;
}

function LocationDialog({ setup, location, busy, onClose, onSubmit }: {
  setup: MaintenanceSetup; location: MaintenanceLocation | null; busy: boolean; onClose: () => void;
  onSubmit: (data: Record<string, unknown>) => void;
}) {
  // V341 : une structure de codification (indicateur de structure SAP) fixe la forme du code et déduit le poste
  // supérieur ; un poste existant sans structure garde son code libre.
  const structures = useCodeStructures();
  const usable = (structures.data ?? []).filter((s) => s.object_kind === "functional_location" && s.active);
  const fallback = usable.find((s) => s.is_default)?.id ?? "";
  const [structureId, setStructureId] = useState<string>(location ? location.structure_id ?? "" : "");
  const chosen = location ? structureId : structureId || fallback;
  const structure = usable.find((s) => s.id === chosen) ?? (structures.data ?? []).find((s) => s.id === chosen);
  const [code, setCode] = useState(location?.code ?? "");
  const [name, setName] = useState(location?.name ?? "");
  const [parent, setParent] = useState(location?.parent_id ?? "");
  const [active, setActive] = useState(location?.active ?? true);
  const level = structure ? maskLevel(structure.edit_mask, structure.level_ends, code) : null;
  const expectedParent = structure ? parentCode(structure.edit_mask, structure.level_ends, code) : null;
  const derivedParent = expectedParent ? setup.locations.find((l) => l.code.toUpperCase() === expectedParent) : undefined;
  const codeProblem = structure && code.trim() && !level
    ? tr("maintenance:master_data.code_hors_masque", { mask: structure.edit_mask, levels: levelsSummary(structure) })
    : expectedParent && !derivedParent ? `Poste supérieur ${expectedParent} absent : créez-le d'abord.` : "";
  const parentValue = structure ? derivedParent?.id ?? "" : parent;
  return <Dialog open onOpenChange={(open) => !open && onClose()}>
    <DialogContent>
      <DialogHeader><DialogTitle>{location ? tr("maintenance:tpl.location_code", { code: location.code }) : tr("maintenance:master_data.nouvel_emplacement_fonctionnel")}</DialogTitle></DialogHeader>
      <div className="space-y-3">
        {!location && usable.length > 0 && <FieldSelect id="eam-location-structure" label={tr("maintenance:master_data.structure_codification")} value={chosen}
          onChange={setStructureId} placeholder={fallback ? undefined : tr("maintenance:master_data.aucune_structure")}
          options={usable.map((s) => ({ value: s.id, label: `${s.code} — ${s.label} (${s.edit_mask})` }))} />}
        {location && <p className="text-xs text-muted-foreground" data-testid="location-structure-info">
          {structure ? tr("maintenance:master_data.structure_info", { code: structure.code, mask: structure.edit_mask }) : tr("maintenance:master_data.hors_structure_info")}</p>}
        <div className="space-y-1"><Label htmlFor="eam-location-code">{tr("maintenance:master_data.code_2")}</Label>
          <Input id="eam-location-code" value={code} maxLength={40} disabled={Boolean(location)} className="font-mono"
            placeholder={structure ? maskExample(structure.edit_mask) : undefined}
            onChange={(e) => setCode(structure ? e.target.value.toUpperCase() : e.target.value)} />
          {structure && !location && <p className="text-xs text-muted-foreground">{tr("maintenance:master_data.niveaux", { levels: levelsSummary(structure) })}{level ? tr("maintenance:master_data.niveau_atteint", { name: structure.level_names[level - 1] }) : ""}</p>}
          {codeProblem && !location && <p role="alert" className="text-xs text-destructive">{codeProblem}</p>}
        </div>
        <div className="space-y-1"><Label htmlFor="eam-location-name">{tr("maintenance:master_data.nom_2")}</Label>
          <Input id="eam-location-name" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} /></div>
        <FieldSelect id="eam-location-parent" label={tr("maintenance:master_data.emplacement_parent")} value={parentValue} onChange={setParent} placeholder="—"
          disabled={Boolean(structure)}
          options={setup.locations.filter((l) => l.id !== location?.id).map((l) => ({ value: l.id, label: `${l.code} — ${l.name}` }))} />
        {structure && <p className="text-xs text-muted-foreground">{tr("maintenance:master_data.parent_deduit")}</p>}
        <div className="flex items-center gap-2"><Switch id="eam-location-active" checked={active} onCheckedChange={setActive} />
          <Label htmlFor="eam-location-active">{tr("maintenance:master_data.actif")}</Label></div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{tr("maintenance:master_data.annuler")}</Button>
        <Button disabled={busy || !code.trim() || !name.trim() || (!location && Boolean(codeProblem))} onClick={() => onSubmit(location
          ? { id: location.id, expected_version: location.version, name, parent_id: parentValue || null, active }
          : { code, name, parent_id: parentValue || null, active, ...(chosen ? { structure_id: chosen } : {}) })}>{tr("maintenance:master_data.enregistrer")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

/** Postes de travail (V266) : capacité journalière et taux horaire, qui valorise la main-d'œuvre des ordres. */
function WorkCentersTab({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const data = useMaintenanceRead<MaintenanceEngineering>(tenantId, "read_engineering");
  const { run, busy } = useMaintenanceRun(tenantId);
  const [editing, setEditing] = useState<MaintenanceWorkCenter | "new" | null>(null);
  const canEdit = setup.permissions["maintenance.engineering"] === true || setup.permissions["maintenance.master_data"] === true;
  const centers = data.data?.work_centers ?? [];
  const { calendars } = useMaintenanceCalendars(tenantId);
  return <Card>
    <CardHeader className="flex flex-row items-center justify-between">
      <CardTitle>{tr("maintenance:master_data.postes_de_travail")}</CardTitle>
      <Button disabled={!canEdit} onClick={() => setEditing("new")}>{tr("maintenance:master_data.nouveau_poste")}</Button>
    </CardHeader>
    <CardContent className="overflow-x-auto">
      {data.error && <p role="alert" className="text-sm text-destructive">{data.error.message}</p>}
      <Table aria-label={tr("maintenance:master_data.postes_de_travail")}>
        <TableHeader><TableRow><TableHead>{tr("maintenance:master_data.code")}</TableHead><TableHead>{tr("maintenance:master_data.nom")}</TableHead><TableHead className="text-right">{tr("maintenance:master_data.heures_par_jour")}</TableHead>
          <TableHead className="text-right">{tr("maintenance:master_data.effectif")}</TableHead><TableHead className="text-right">{tr("maintenance:master_data.taux_horaire")}</TableHead><TableHead>{tr("maintenance:master_data.calendrier")}</TableHead><TableHead>{tr("maintenance:master_data.etat")}</TableHead>
          <TableHead className="text-right">{tr("maintenance:master_data.actions")}</TableHead></TableRow></TableHeader>
        <TableBody>
          {centers.map((c) => <TableRow key={c.id}>
            <TableCell className="font-mono text-xs">{c.code}</TableCell><TableCell>{c.name}</TableCell>
            <TableCell className="text-right">{formatHours(c.hours_per_day)}</TableCell><TableCell className="text-right">{c.headcount}</TableCell>
            <TableCell className="text-right">{c.hourly_rate === null ? "—" : formatMoney(c.hourly_rate)}</TableCell>
            <TableCell>{calendars.find((x) => x.id === c.calendar_id)?.code ?? <span className="text-muted-foreground">{tr("maintenance:master_data.lunven")}</span>}</TableCell>
            <TableCell><Badge variant="outline">{c.active ? tr("maintenance:master_data.actif") : tr("maintenance:master_data.inactif")}</Badge></TableCell>
            <TableCell className="text-right"><Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setEditing(c)}>{tr("maintenance:master_data.modifier")}</Button></TableCell>
          </TableRow>)}
          {data.data && centers.length === 0 && <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground">{tr("maintenance:master_data.aucun_poste_de_travail")}</TableCell></TableRow>}
        </TableBody>
      </Table>
    </CardContent>
    {editing && <WorkCenterDialog center={editing === "new" ? null : editing} calendars={calendars} busy={busy} onClose={() => setEditing(null)}
      onSubmit={async (d) => { if (await run("save_work_center", d, tr("maintenance:messages.poste_de_travail_enregistre"))) setEditing(null); }} />}
  </Card>;
}

function WorkCenterDialog({ center, calendars, busy, onClose, onSubmit }: {
  center: MaintenanceWorkCenter | null; calendars: MaintenanceCalendar[]; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [code, setCode] = useState(center?.code ?? "");
  const [name, setName] = useState(center?.name ?? "");
  const [hours, setHours] = useState(String(center?.hours_per_day ?? 8));
  const [headcount, setHeadcount] = useState(String(center?.headcount ?? 1));
  const [rate, setRate] = useState(center?.hourly_rate === null || center?.hourly_rate === undefined ? "" : String(center.hourly_rate));
  const [active, setActive] = useState(center?.active ?? true);
  const [calendar, setCalendar] = useState(center?.calendar_id ?? "");
  return <FormDialog title={center ? tr("maintenance:tpl.center_code", { code: center.code }) : tr("maintenance:master_data.nouveau_poste_de_travail")} busy={busy} onClose={onClose}
    canSubmit={Boolean(code.trim() && name.trim() && parseAmount(hours) && parseAmount(headcount))}
    onSubmit={() => onSubmit({
      ...(center ? { id: center.id, expected_version: center.version } : { code }),
      name, hours_per_day: parseAmount(hours), headcount: parseAmount(headcount), hourly_rate: parseAmount(rate), active, calendar_id: calendar || null,
    })}>
    <TextField id="eam-center-code" label={tr("maintenance:master_data.code")} value={code} onChange={setCode} required disabled={Boolean(center)} />
    <TextField id="eam-center-name" label={tr("maintenance:master_data.nom")} value={name} onChange={setName} required />
    <TextField id="eam-center-hours" label={tr("maintenance:master_data.heures_par_jour")} value={hours} onChange={setHours} required />
    <TextField id="eam-center-headcount" label={tr("maintenance:master_data.effectif")} value={headcount} onChange={setHeadcount} required />
    <TextField id="eam-center-rate" label={tr("maintenance:master_data.taux_horaire_xof")} value={rate} onChange={setRate} />
    <FieldSelect id="eam-center-calendar" label={tr("maintenance:master_data.calendrier")} value={calendar} onChange={setCalendar} placeholder={tr("maintenance:master_data.lundi_a_vendredi")}
      options={calendars.filter((c) => c.active || c.id === calendar).map((c) => ({ value: c.id, label: `${c.code} — ${c.name}` }))} />
    <div className="flex items-center gap-2"><Switch id="eam-center-active" checked={active} onCheckedChange={setActive} />
      <Label htmlFor="eam-center-active">{tr("maintenance:master_data.actif")}</Label></div>
  </FormDialog>;
}
