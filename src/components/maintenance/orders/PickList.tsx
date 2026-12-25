import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useBulkRun } from "@/components/BulkSelection";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { LinesTable, Section } from "@/components/maintenance/common/lines";
import { DialogError, GuardedCancel, GuardedDialog } from "@/components/maintenance/common/unsaved";
import { FieldSelect, formatQuantity } from "@/components/maintenance/MaintenanceCommon";
import { Button } from "@/components/ui/button";
import { DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { maintenanceAction, useMaintenanceRead } from "@/hooks/use-maintenance";
import { ORDER_STATUS_LABEL } from "@/lib/maintenance";
import { binsText, issuesByOrder, pickListDocument, pickWarehouses, proposedText, type PickList } from "@/lib/maintenance-pick-list";
import { tr } from "@/i18n";

const t = (key: string, vars?: Record<string, unknown>) => tr(`maintenance:pick.${key}`, vars);

/** Liste de prélèvement : le document du magasinier et la sortie du stock, pour un ou plusieurs ordres. */
export function PickListDialog({ tenantId, ids, canIssue, onClose }: { tenantId: string; ids: string[]; canIssue: boolean; onClose: () => void }) {
  const query = useMaintenanceRead<PickList>(tenantId, "read_pick_list", { ids });
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [warehouse, setWarehouse] = useState("");
  const bulk = useBulkRun();
  const cache = useQueryClient();
  const list = query.data;
  const all = list?.lines ?? [];
  const lines = all.filter((l) => !warehouse || l.warehouse_id === warehouse);
  const warehouses = pickWarehouses(all);
  const issues = issuesByOrder(lines, typed);
  const skipped = (list?.orders ?? []).filter((o) => !all.some((l) => l.order_id === o.id));
  const issue = async () => {
    const byId = new Map(issues!.map((x) => [x.order_id, x.lines]));
    const versions = new Map(list!.orders.map((o) => [o.id, o.version]));
    const result = await bulk.mutateAsync({ ids: [...byId.keys()], done: t("done"), invalidate: ["maintenance", "stock-movements", "items"],
      run: async (id) => { await maintenanceAction(tenantId, "issue_parts", { id, expected_version: versions.get(id), lines: byId.get(id) }); } });
    // Un ordre refusé reste affiché avec son reste à sortir ; les autres ont disparu de la liste relue.
    if (result.echecs.length === 0 && lines.length === all.length) onClose();
    else { await cache.invalidateQueries({ queryKey: ["maintenance"] }); if (result.echecs.length === 0) { setTyped({}); setWarehouse(""); } }
  };

  return <GuardedDialog busy={bulk.isPending} onClose={onClose}>
    <DialogContent className="max-h-[90dvh] max-w-5xl overflow-y-auto" data-testid="eam-pick-list">
      <DialogHeader><DialogTitle>{t("title")}</DialogTitle><DialogDescription>{t("help")}</DialogDescription></DialogHeader>
      {query.error && <p role="alert" className="text-sm text-destructive">{query.error.message}</p>}
      {!list && !query.error && <p className="text-sm text-muted-foreground" role="status">{t("loading")}</p>}
      {list && <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          {warehouses.length > 1 ? <FieldSelect id="eam-pick-warehouse" label={t("warehouse")} value={warehouse} onChange={setWarehouse} placeholder={t("all_warehouses")}
            options={warehouses.map((w) => ({ value: w.id, label: w.label }))} /> : <span />}
          <DocumentPrintButtons testId="eam-pick-print" disabled={lines.length === 0} build={() => pickListDocument(list, lines)} />
        </div>
        {all.length === 0 && <p className="text-sm">{t("nothing")}</p>}
        {warehouses.filter((w) => !warehouse || w.id === warehouse).map((w) => <Section key={w.id} title={w.label}>
          <LinesTable label={t("table", { warehouse: w.label })} empty={t("nothing")}
            columns={[{ label: t("item"), primary: true }, { label: t("bin") }, { label: t("order") }, { label: t("to_pick"), numeric: true },
              { label: t("on_hand"), numeric: true }, ...(canIssue ? [{ label: t("issued_now"), numeric: true }] : [])]}
            rows={lines.filter((l) => l.warehouse_id === w.id).map((l) => ({ key: l.material_id, cells: [
              <>{l.item_code} {l.item_name}{Number(l.proposed) < Number(l.to_pick)
                && <div className="text-xs font-semibold text-destructive">{t("short", { n: formatQuantity(Number(l.to_pick) - Number(l.proposed)) })}</div>}</>,
              binsText(l) || "—", <span key="o" className="font-mono text-xs">{l.order_number}</span>,
              `${formatQuantity(l.to_pick)}${l.unit ? ` ${l.unit}` : ""}`, formatQuantity(l.on_hand),
              ...(canIssue ? [<Input key="q" inputMode="decimal" className="w-24 text-right md:ml-auto" aria-label={t("issued_label", { item: l.item_code, order: l.order_number })}
                value={typed[l.material_id] ?? proposedText(l)} onChange={(e) => setTyped({ ...typed, [l.material_id]: e.target.value })} />] : []),
            ] }))} />
        </Section>)}
        {skipped.length > 0 && <p className="text-sm text-muted-foreground" data-testid="eam-pick-skipped">
          {t("skipped", { orders: skipped.map((o) => `${o.number} (${ORDER_STATUS_LABEL[o.status].toLowerCase()})`).join(", ") })}</p>}
      </div>}
      <DialogError />
      <DialogFooter>
        <GuardedCancel>{tr("maintenance:transactions.fermer")}</GuardedCancel>
        {canIssue && <Button disabled={bulk.isPending || query.isFetching || !issues || issues.length === 0} onClick={() => { void issue(); }}>
          {t("issue", { n: issues?.reduce((n, o) => n + o.lines.length, 0) ?? 0 })}</Button>}
      </DialogFooter>
    </DialogContent>
  </GuardedDialog>;
}
