import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { StatusBadge } from "@/components/StatusBadge";
import { Bullet } from "@/components/charts/Bullet";
import { ExportButtons } from "@/components/ExportButtons";
import { FieldSelect, formatQuantity, LoadError } from "@/components/maintenance/MaintenanceCommon";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { GridNoMatch, GridStatus, useGrid } from "@/components/maintenance/common/grid";
import { usePaged } from "@/components/maintenance/common/lists";
import { useMaintenanceRead, useMaintenanceRun } from "@/hooks/use-maintenance";
import type { MaintenanceSetup } from "@/lib/maintenance";
import type { CriticalPart, PartStatus } from "@/lib/maintenance-reliability";
import { tr } from "@/i18n";

const t = (key: string, values?: Record<string, unknown>) => tr(`maintenance:reliability.${key}`, values);
const TONE: Record<PartStatus, "error" | "warning" | "success" | "neutral"> = { out: "error", low: "warning", ok: "success", no_threshold: "neutral" };
const right = { headClassName: "md:text-right", cellClassName: "md:text-right" };

/**
 * Pièces critiques (V487) : celles dont le manque arrête un équipement critique. La liste propose aussi les pièces des
 * équipements de criticité élevée qui n'ont pas encore été examinées. Stock et seuils viennent des Stocks, lus seulement.
 */
export function CriticalPartsTab({ tenantId, setup }: { tenantId: string; setup: MaintenanceSetup }) {
  const q = useMaintenanceRead<{ parts: CriticalPart[] }>(tenantId, "read_critical_parts");
  const { run, busy } = useMaintenanceRun(tenantId);
  const canMark = setup.permissions["maintenance.engineering"] === true;
  const [marking, setMarking] = useState<CriticalPart | "new" | null>(null);
  const parts = q.data?.parts ?? [];
  const review = parts.filter((p) => !p.marked).length, risk = parts.filter((p) => p.marked && (p.status === "out" || p.status === "low")).length;
  const free = (p: CriticalPart) => Number(p.available ?? p.on_hand), unset = parts.filter((p) => p.marked && p.status === "no_threshold").length;
  const quantity = (p: CriticalPart, n: number) => `${formatQuantity(n)}${p.unit ? ` ${p.unit}` : ""}`;
  const grid = useGrid<CriticalPart>("critical-parts", [
    { key: "item", label: t("part"), kind: "primary", text: (p) => `${p.item_code} — ${p.item_name}` },
    { key: "state", label: t("part_state"), filter: "values", text: (p) => t(p.marked ? "part_marked" : "part_review") },
    { key: "stock", label: t("part_stock"), text: (p) => quantity(p, free(p)), sort: free, cell: (p) => <div className="space-y-1">
      <div className="md:whitespace-nowrap">{p.threshold == null ? quantity(p, free(p)) : t("stock_of", { stock: formatQuantity(free(p)), threshold: quantity(p, p.threshold) })}</div>
      {free(p) !== Number(p.on_hand) && <div className="text-xs text-muted-foreground">{t("on_hand", { stock: quantity(p, p.on_hand) })}</div>}
      <Bullet value={free(p)} target={p.threshold} label={t("stock_of", { stock: formatQuantity(free(p)), threshold: quantity(p, p.threshold ?? 0) })} /></div> },
    { key: "status", label: tr("maintenance:indicators.statut"), filter: "values", text: (p) => t(`stock_${p.status}`), cell: (p) => <StatusBadge status={TONE[p.status]} label={t(`stock_${p.status}`)} className="dark:text-foreground" /> },
    { key: "lead", label: t("lead_time"), text: (p) => (p.lead_time_days == null ? "—" : t("days", { n: p.lead_time_days })), sort: (p) => p.lead_time_days, ...right },
    { key: "equipment", label: t("used_on"), text: (p) => p.equipment_codes ?? "—" },
    { key: "reason", label: t("reason"), text: (p) => p.reason ?? "—" },
    { key: "actions", label: tr("maintenance:master_data.actions"), kind: "actions", pin: "end", headClassName: "text-right", cellClassName: "text-right", text: () => "", cell: (p) => <div className="flex flex-wrap justify-end gap-1 max-md:justify-start">
      <Button size="sm" variant="outline" disabled={!canMark || busy} onClick={() => setMarking(p)}>{t(p.marked ? "edit_reason" : "mark")}</Button>
      {p.marked && <Button size="sm" variant="ghost" disabled={!canMark || busy} onClick={() => run("mark_critical_part", { item_id: p.item_id, critical: false }, t("unmarked"))}>{t("unmark")}</Button>}
    </div> },
  ], parts);
  const paged = usePaged(grid.rows);
  return <Card>
    <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
      <div><CardTitle>{t("parts_title")}</CardTitle><p className="text-sm text-muted-foreground">{t("parts_help")}</p></div>
      <div className="flex flex-wrap gap-2">
        <ExportButtons label={t("export")} filename="pieces-critiques" disabled={setup.permissions["maintenance.export"] !== true}
          rows={grid.rows.map((p): Record<string, string | number> => ({ code: p.item_code, piece: p.item_name, etat: t(p.marked ? "part_marked" : "part_review"), stock: free(p), seuil: p.threshold ?? "",
            statut: t(`stock_${p.status}`), delai: p.lead_time_days ?? "", equipements: p.equipment_codes ?? "", motif: p.reason ?? "" }))}
          columns={[{ key: "code", header: tr("maintenance:indicators.code") }, { key: "piece", header: t("part") }, { key: "etat", header: t("part_state") }, { key: "stock", header: t("part_stock") }, { key: "seuil", header: t("threshold") },
            { key: "statut", header: tr("maintenance:indicators.statut") }, { key: "delai", header: t("lead_time") }, { key: "equipements", header: t("used_on") }, { key: "motif", header: t("reason") }]} />
        <Button disabled={!canMark} onClick={() => setMarking("new")}>{t("add_part")}</Button>
      </div>
    </CardHeader>
    <CardContent className="space-y-3 overflow-x-auto">
      <LoadError query={q} />
      {q.data && <>
        {(risk > 0 || review > 0 || unset > 0) && <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm" data-testid="eam-parts-summary">
          {[risk > 0 ? t("parts_risk", { n: risk }) : "", unset > 0 ? t("parts_unset", { n: unset }) : "", review > 0 ? t("parts_review", { n: review }) : ""].filter(Boolean).join(" ")}</p>}
        <GridStatus grid={grid} />{paged.search}
        <Table aria-label={t("parts_title")} mobileColumns={grid.mobileColumns}>
          <TableHeader><TableRow>{grid.heads()}</TableRow></TableHeader>
          <TableBody>
            {paged.rows.map((p) => <TableRow key={p.item_id}>{grid.cells(p)}</TableRow>)}
            <GridNoMatch grid={grid} />
            {parts.length === 0 && <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">{t("parts_empty")}</TableCell></TableRow>}
          </TableBody>
        </Table>
        {paged.bar}
      </>}
      {marking && <MarkDialog part={marking === "new" ? null : marking} busy={busy} onClose={() => setMarking(null)}
        items={setup.items.filter((i) => !parts.some((p) => p.marked && p.item_id === i.id))}
        onSubmit={async (data) => { if (await run("mark_critical_part", data, t("marked"))) setMarking(null); }} />}
    </CardContent>
  </Card>;
}

function MarkDialog({ part, items, busy, onClose, onSubmit }: {
  part: CriticalPart | null; items: MaintenanceSetup["items"]; busy: boolean; onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
}) {
  const [item, setItem] = useState(part?.item_id ?? "");
  const [reason, setReason] = useState(part?.reason ?? "");
  return <FormDialog title={part ? `${part.item_code} — ${part.item_name}` : t("add_part")} busy={busy} canSubmit={item !== "" && reason.trim() !== ""} onClose={onClose}
    onSubmit={() => onSubmit({ item_id: item, reason: reason.trim() })}>
    {!part && <FieldSelect id="eam-critical-item" label={t("part")} value={item} onChange={setItem} placeholder={tr("maintenance:equipment_sheet.choisir")}
      options={items.map((i) => ({ value: i.id, label: `${i.code} — ${i.name}` }))} />}
    <TextField id="eam-critical-reason" label={t("reason")} value={reason} onChange={(v) => setReason(v.slice(0, 500))} placeholder={t("reason_hint")} required />
  </FormDialog>;
}
