import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { locationTree, type LocationNode } from "@/lib/maintenance-views";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MasterDataImportDialog } from "@/components/maintenance/MaintenanceImport";
import { FieldSelect } from "@/components/maintenance/MaintenanceCommon";
import { useCodeStructures } from "@/hooks/use-code-structures";
import { levelsSummary, maskExample, maskLevel, parentCode } from "@/lib/code-structures";
import { type MaintenanceLocation, type MaintenanceSetup } from "@/lib/maintenance";
import { DialogError, GuardedCancel, GuardedDialog } from "@/components/maintenance/common/unsaved";
import { tr } from "@/i18n";
import { useSave } from "@/components/maintenance/common/use-save";

export function LocationsTab({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const [editing, setEditing] = useState<MaintenanceLocation | "new" | null>(null);
  const [importing, setImporting] = useState(false);
  const [search, setSearch] = useState("");
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const nodes = useMemo(() => locationTree(setup.locations, collapsed, search), [setup.locations, collapsed, search]);
  const toggle = (id: string) => setCollapsed((c) => { const n = new Set(c); if (!n.delete(id)) n.add(id); return n; });
  const { save, busy } = useSave(tenantId);
  const canEdit = setup.permissions["maintenance.master_data"] === true;
  const structures = useCodeStructures();
  const grid = useGrid<LocationNode>("locations", [
    { key: "code", label: tr("maintenance:master_data.code"), kind: "primary", pin: "start", cellClassName: "font-mono text-xs", cell: ({ location: l, depth, hasChildren }) => <><span className="flex items-center gap-1" style={{ paddingLeft: `${Math.min(depth, 6) * 1.25}rem` }}>
              {hasChildren && !search.trim()
                ? <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0 max-md:h-11 max-md:w-11" aria-expanded={!collapsed.has(l.id)}
                  aria-label={tr(collapsed.has(l.id) ? "maintenance:tpl.unfold" : "maintenance:tpl.fold", { code: l.code })} onClick={() => toggle(l.id)}>
                  {collapsed.has(l.id) ? <ChevronRight className="h-4 w-4" aria-hidden /> : <ChevronDown className="h-4 w-4" aria-hidden />}</Button>
                : <span aria-hidden className="w-7 shrink-0 max-md:w-0" />}
              {l.code}</span></> },
    { key: "name", label: tr("maintenance:master_data.nom"), cell: ({ location: l, depth, hasChildren }) => <>{l.name}</> },
    { key: "parent", label: tr("maintenance:master_data.parent"), cell: ({ location: l, depth, hasChildren }) => <>{setup.locations.find((p) => p.id === l.parent_id)?.code ?? "—"}</> },
    { key: "structure", label: tr("maintenance:master_data.structure"), render: ({ location: l, depth, hasChildren }) => <TableCell className="text-xs" data-testid="location-structure">{structures.data?.find((x) => x.id === l.structure_id)?.code
              ?? ((structures.data?.length ?? 0) > 0 ? tr("maintenance:master_data.hors_structure") : "—")}</TableCell> },
    { key: "state", label: tr("maintenance:master_data.etat"), cell: ({ location: l, depth, hasChildren }) => <><Badge variant="outline">{l.active ? tr("maintenance:master_data.actif") : tr("maintenance:master_data.inactif")}</Badge></> },
    { key: "actions", label: tr("maintenance:master_data.actions"), kind: "actions", pin: "end", headClassName: "text-right", cellClassName: "text-right", cell: ({ location: l, depth, hasChildren }) => <><Button size="sm" variant="outline" disabled={!canEdit} onClick={() => setEditing(l)}>{tr("maintenance:master_data.modifier")}</Button></> },
  ], nodes, { sortable: false });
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
      <div className="mb-3 max-w-md space-y-1"><Label htmlFor="eam-location-search">{tr("maintenance:ui.search_location")}</Label>
        <Input id="eam-location-search" type="search" value={search} maxLength={100} onChange={(e) => setSearch(e.target.value)} /></div>
      <GridStatus grid={grid} />
      <Table aria-label={tr("maintenance:master_data.emplacements_fonctionnels")} mobileColumns={grid.mobileColumns}>
        <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
        <TableBody>
          {grid.rows.map(({ location: l, depth, hasChildren }) => <TableRow key={l.id}>{grid.cells({ location: l, depth, hasChildren })}</TableRow>)}
          <GridNoMatch grid={grid} />
          {setup.locations.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">{tr("maintenance:master_data.aucun_emplacement")}</TableCell></TableRow>}
          {setup.locations.length > 0 && nodes.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">{tr("maintenance:ui.no_match")}</TableCell></TableRow>}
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
  return <GuardedDialog busy={busy} onClose={onClose}>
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
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:master_data.annuler")}</GuardedCancel>
        <Button disabled={busy || !code.trim() || !name.trim() || (!location && Boolean(codeProblem))} onClick={() => onSubmit(location
          ? { id: location.id, expected_version: location.version, name, parent_id: parentValue || null, active }
          : { code, name, parent_id: parentValue || null, active, ...(chosen ? { structure_id: chosen } : {}) })}>{tr("maintenance:master_data.enregistrer")}</Button>
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}
