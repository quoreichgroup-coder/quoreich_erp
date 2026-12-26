import { useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Link } from "react-router-dom";
import { PaginationBar } from "@/components/DataTableControls";
import { PAGE_SIZE } from "@/components/maintenance/common/lists";
import { MaintenanceStatus } from "@/components/maintenance/common/status";
import { formatQuantity, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { BomDialog } from "@/components/maintenance/MaintenanceServicesBom";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import { useTableFeatures } from "@/hooks/use-table-features";
import { tr } from "@/i18n";
import { CRITICALITY_LABEL, TECHNICAL_STATUS_LABEL, type MaintenanceSetup } from "@/lib/maintenance";
import { visibleNodes, type ObjectBom, type Structure, type StructureNode } from "@/lib/maintenance-structure";

const t = (key: string, values?: Record<string, unknown>) => tr(`maintenance:structure.${key}`, values);
const link = "underline underline-offset-4 max-md:inline-flex max-md:min-h-11 max-md:items-center";

/** Arborescence dépliée : emplacements, équipements, pièces, et composants des ensembles. Quantité pour un parent, et quantité cumulée. */
export function StructureTree({ tenantId, setup, structure }: { tenantId: string; setup: MaintenanceSetup; structure: Structure }) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [parts, setParts] = useState(true);
  const [assembly, setAssembly] = useState<StructureNode | null>(null);
  const canEngineer = setup.permissions["maintenance.engineering"] === true;
  const rows = visibleNodes(structure.nodes, collapsed, parts);
  const table = useTableFeatures({ data: rows, pageSize: PAGE_SIZE });
  const toggle = (key: string) => setCollapsed((old) => { const s = new Set(old); if (!s.delete(key)) s.add(key); return s; });
  const branches = structure.nodes.filter((n) => structure.nodes.some((x) => x.parent_key === n.key)).map((n) => n.key);
  const address = (n: StructureNode) => `/maintenance/master-data?tab=${n.kind === "location" ? "locations&location" : "equipment&equipment"}=${n.id}`;
  return <div data-testid="eam-structure">
    <div className="mb-2 flex flex-wrap items-center gap-2">
      <Button size="sm" variant="outline" onClick={() => setCollapsed(new Set())}>{t("expand_all")}</Button>
      <Button size="sm" variant="outline" onClick={() => { setCollapsed(new Set(branches)); table.setPage(0); }}>{t("collapse_all")}</Button>
      <div className="flex min-h-9 items-center gap-2"><Switch id="eam-structure-parts" checked={parts} onCheckedChange={(on) => { setParts(on); table.setPage(0); }} />
        <Label htmlFor="eam-structure-parts">{t("show_parts")}</Label></div>
    </div>
    {structure.total > structure.nodes.length && <p role="status" className="mb-2 text-xs text-muted-foreground">
      {t("truncated", { shown: structure.nodes.length, total: structure.total })}</p>}
    <Table aria-label={t("title")} className="md:[&_:is(td,th)]:px-2 md:[&_td]:py-1.5" mobileColumns={[{ label: t("object"), kind: "primary" }, { label: t("state") },
      { label: tr("maintenance:ui.quantity") }, { label: t("on_hand") }]}>
      <TableHeader><TableRow><TableHead>{t("object")}</TableHead><TableHead>{t("state")}</TableHead>
        <TableHead className="text-right">{tr("maintenance:ui.quantity")}</TableHead><TableHead className="text-right">{t("on_hand")}</TableHead></TableRow></TableHeader>
      <TableBody>{table.pagedData.map(({ node: n, hasChildren }) => <TableRow key={n.key} data-kind={n.kind}>
        <TableCell><div className="flex items-start gap-1" style={{ paddingLeft: `${Math.min(n.depth, 8) * 0.75}rem` }}>
          {hasChildren ? <Button size="icon" variant="ghost" className="size-6 shrink-0 max-md:size-11" aria-expanded={!collapsed.has(n.key)}
            aria-label={tr(collapsed.has(n.key) ? "maintenance:tpl.unfold" : "maintenance:tpl.fold", { code: n.code })} onClick={() => toggle(n.key)}>
            {collapsed.has(n.key) ? <ChevronRight className="size-4" aria-hidden /> : <ChevronDown className="size-4" aria-hidden />}</Button>
            : <span aria-hidden className="w-6 shrink-0 max-md:hidden" />}
          <div className="min-w-0 break-words">
            {n.kind === "item" ? <span className="font-mono text-xs">{n.code}</span> : <Link className={`${link} font-mono text-xs`} to={address(n)}>{n.code}</Link>} {n.name}
            <div className="text-xs text-muted-foreground">{t(n.assembly ? "kind_assembly" : `kind_${n.kind}`)}{n.note ? ` · ${n.note}` : ""}
              {n.kind === "item" && canEngineer && <Button size="sm" variant="link" className="h-auto whitespace-normal px-2 py-0 text-left text-xs max-md:min-h-11" onClick={() => setAssembly(n)}>
                {t(n.assembly ? "edit_assembly" : "make_assembly")}<span className="sr-only"> {n.code}</span></Button>}</div>
          </div></div></TableCell>
        <TableCell>{n.kind === "equipment" ? <><MaintenanceStatus status={n.status ?? ""} label={TECHNICAL_STATUS_LABEL[n.status ?? ""] ?? tr("maintenance:master_data.non_decrit")} />
          {n.criticality && <div className="text-xs text-muted-foreground">{t("criticality", { level: CRITICALITY_LABEL[n.criticality as keyof typeof CRITICALITY_LABEL] })}</div>}</>
          : n.kind === "location" ? tr(n.status === "active" ? "maintenance:master_data.actif" : "maintenance:master_data.inactif") : "—"}</TableCell>
        <TableCell className="md:text-right">{n.quantity === null ? "—" : <>{formatQuantity(n.quantity)}{n.unit ? ` ${n.unit}` : ""}
          {Number(n.total) !== Number(n.quantity) && <div className="text-xs text-muted-foreground">{t("total", { quantity: formatQuantity(n.total ?? 0) })}</div>}</>}</TableCell>
        <TableCell className="md:text-right">{n.on_hand === null ? "—" : <span className={Number(n.on_hand) < Number(n.total) ? "font-medium text-destructive" : undefined}>{formatQuantity(n.on_hand)}</span>}</TableCell>
      </TableRow>)}</TableBody>
    </Table>
    {rows.length > PAGE_SIZE && <PaginationBar page={table.page} totalPages={table.totalPages} totalItems={table.totalItems} pageSize={PAGE_SIZE} onPageChange={table.setPage} />}
    {assembly && <AssemblyDialog tenantId={tenantId} setup={setup} item={assembly} onClose={() => setAssembly(null)} />}
  </div>;
}

/** Composants d'un article qui est lui-même un ensemble : ils apparaissent partout où l'article est monté. */
function AssemblyDialog({ tenantId, setup, item, onClose }: { tenantId: string; setup: MaintenanceSetup; item: StructureNode; onClose: () => void }) {
  const query = useMaintenanceRead<ObjectBom>(tenantId, "read_assembly", { item_id: item.id });
  const { run, busy } = useMaintenanceRun(tenantId);
  if (!query.data) return <LoadError query={query} />;
  return <BomDialog setup={{ ...setup, items: setup.items.filter((i) => i.id !== item.id) }} title={t("assembly_title", { code: item.code, name: item.name })} help={t("assembly_help")}
    lines={query.data.lines} busy={busy} onClose={onClose} onSubmit={async (data) => {
      if (await run("save_object_bom", { assembly_item_id: item.id, expected_version: query.data.version, ...data }, tr("maintenance:messages.nomenclature_enregistree"))) onClose();
    }} />;
}
