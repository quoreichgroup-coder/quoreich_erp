import { tr } from "@/i18n";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LedgerList, quantity, text } from "@/components/ledger-grid";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StockTrackingChoice } from "@/components/StockTrackingChoice";
import { NO_TRACKING, trackingIssue } from "@/lib/stock-tracking";
import { useTrackedStock } from "@/hooks/use-stock-batches";
import { useInventoryItemCatalog } from "@/hooks/use-inventory-data";
import { useMyAccess } from "@/hooks/use-my-access";
import { useChangeStockType, useStockTypePostings, useStockTypes, type StockType, type StockTypeRow } from "@/hooks/use-stock-types";

/*
 * Stocks → Transactions → Types de stock (V346, STK-LOT étape 3 ; SAP types de stock) : libre, contrôle qualité,
 * bloqué par article et dépôt ; libérer, bloquer, remettre en contrôle ou mettre au rebut, avec motif.
 */
const selectClass = "flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm";
const TYPES: StockType[] = ["unrestricted", "quality", "blocked"];

export function StockTypesPanel() {
  const { t } = useTranslation("common", { keyPrefix: "inventoryStockTypes" });
  const rows = useStockTypes();
  const postings = useStockTypePostings();
  const { data: access } = useMyAccess();
  const canChange = access?.permissions.includes("inventory.stock_status") ?? false;
  const [target, setTarget] = useState<StockTypeRow | null>(null);

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">{t("intro")}</p>
      {rows.isError ? <p className="text-sm text-destructive" role="alert">{(rows.error as Error).message}</p>
        : rows.isPending ? <p className="text-sm text-muted-foreground">{t("loading")}</p>
        : <LedgerList<StockTypeRow> id="stock-types" rows={rows.data ?? []} rowKey={(r) => `${r.item_id}|${r.warehouse_id}`} rowTestId="stock-type-row" label={t("title")} empty={t("empty")} columns={[
          text("item", t("item"), (r) => (r.item ? `${r.item.code} — ${r.item.name}` : r.item_id), { kind: "primary", wide: true }),
          text("warehouse", t("warehouse"), (r) => (r.warehouse ? `${r.warehouse.code} — ${r.warehouse.name}` : r.warehouse_id), { filter: "values" }),
          quantity("unrestricted", t("type.unrestricted"), (r) => r.unrestricted_qty), quantity("quality", t("type.quality"), (r) => r.quality_qty),
          quantity("blocked", t("type.blocked"), (r) => r.blocked_qty),
          ...(canChange ? [{ key: "actions", label: t("actions"), kind: "actions" as const, pin: "end" as const, headClassName: "text-right", cellClassName: "text-right",
            cell: (r: StockTypeRow) => <Button size="sm" variant="outline" onClick={() => setTarget(r)}>{t("change")}</Button> }] : []),
        ]} />}

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t("journal")}</h3>
        <LedgerList<NonNullable<typeof postings.data>[number]> id="stock-type-postings" rows={postings.data ?? []} rowKey={(p) => p.id} rowTestId="stock-type-posting" label={t("journal")} empty={t("journalEmpty")} columns={[
          text("number", t("number"), (p) => p.document_number, { cellClassName: "font-mono" }),
          text("item", t("item"), (p) => (p.item ? `${p.item.code} — ${p.item.name}` : p.item_id), { kind: "primary", wide: true }),
          text("warehouse", t("warehouse"), (p) => p.warehouse?.code, { filter: "values" }),
          quantity("quantity", t("quantity"), (p) => p.quantity),
          text("from", t("from"), (p) => t(`type.${p.from_type}`), { filter: "values" }), text("to", t("to"), (p) => t(`type.${p.to_type}`), { filter: "values" }),
          text("reason", t("reason"), (p) => p.reason, { wide: true }),
        ]} />
      </div>
      {target && <ChangeDialog row={target} canScrap={access?.permissions.includes("inventory.adjust") ?? false} onClose={() => setTarget(null)} />}
    </div>
  );
}

function ChangeDialog({ row, canScrap, onClose }: { row: StockTypeRow; canScrap: boolean; onClose: () => void }) {
  const { t } = useTranslation("common", { keyPrefix: "inventoryStockTypes" });
  const change = useChangeStockType();
  const [from, setFrom] = useState<StockType>(Number(row.quality_qty) > 0 ? "quality" : Number(row.blocked_qty) > 0 ? "blocked" : "unrestricted");
  const [to, setTo] = useState<StockType | "scrapped">(from === "unrestricted" ? "blocked" : "unrestricted");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const available = Number(from === "quality" ? row.quality_qty : from === "blocked" ? row.blocked_qty : row.unrestricted_qty);
  const qty = Number(quantity.replace(",", "."));
  const targets: (StockType | "scrapped")[] = [...TYPES.filter((x) => x !== from), ...(from === "unrestricted" ? [] : ["scrapped" as const])];
  // V811 : le rebut peut nommer le lot ou les numéros de série sortis.
  const items = useInventoryItemCatalog();
  const [tracking, setTracking] = useState(NO_TRACKING);
  const tracked = useTrackedStock(to === "scrapped" ? items.data?.find((i) => i.id === row.item_id)?.tracking_mode : null, row.item_id, row.warehouse_id);
  const chosen = tracked.tracked ? tracking : NO_TRACKING;
  const issue = trackingIssue(chosen, qty, tracked.batches);
  const valid = !issue && (to !== "scrapped" || canScrap) && qty > 0 && qty <= available && reason.trim() !== "" && to !== from;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{t("dialogTitle")}</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">{row.item ? `${row.item.code} — ${row.item.name}` : row.item_id} · {row.warehouse?.name ?? ""}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="stock-type-from">{t("from")}</Label>
            <select id="stock-type-from" className={selectClass} value={from}
              onChange={(e) => { const f = e.target.value as StockType; setFrom(f); setTo(f === "unrestricted" ? "blocked" : "unrestricted"); }}>
              {TYPES.map((x) => <option key={x} value={x}>{t(`type.${x}`)}</option>)}
            </select>
            <p className="text-xs text-muted-foreground">{t("available", { quantity: available })}</p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="stock-type-to">{t("to")}</Label>
            <select id="stock-type-to" className={selectClass} value={to} onChange={(e) => setTo(e.target.value as StockType | "scrapped")}>
              {targets.map((x) => <option key={x} value={x} disabled={x === "scrapped" && !canScrap}>{t(`type.${x}`)}</option>)}
            </select>
            {from !== "unrestricted" && !canScrap && <p className="text-xs text-muted-foreground">{t("scrapRight")}</p>}
          </div>
          <div className="space-y-1">
            <Label htmlFor="stock-type-quantity">{t("quantity")}</Label>
            <Input id="stock-type-quantity" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="stock-type-reason">{t("reason")}</Label>
            <Input id="stock-type-reason" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
          </div>
        </div>
        <StockTrackingChoice id="stock-type" stock={tracked} value={tracking} onChange={setTracking} />
        {issue && <p className="text-xs text-destructive" role="alert">{tr(`inventory:tracking.${issue.key}`, issue.values)}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
          <Button disabled={!valid || change.isPending} onClick={() => change.mutate(
            { item_id: row.item_id, warehouse_id: row.warehouse_id, quantity: qty, from_type: from, to_type: to, reason: reason.trim(),
              ...(to === "scrapped" ? { batch_id: chosen.batchId || undefined, serial_numbers: chosen.serials } : {}) },
            { onSuccess: onClose })}>{t("confirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
