import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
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
        : (rows.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">{t("empty")}</p>
        : <div className="overflow-x-auto"><table className="w-full text-sm" aria-label={t("title")}>
          <thead className="text-left text-xs text-muted-foreground"><tr>
            <th className="px-3 py-2">{t("item")}</th><th className="px-3 py-2">{t("warehouse")}</th>
            <th className="px-3 py-2 text-right">{t("type.unrestricted")}</th><th className="px-3 py-2 text-right">{t("type.quality")}</th>
            <th className="px-3 py-2 text-right">{t("type.blocked")}</th><th className="px-3 py-2" />
          </tr></thead>
          <tbody>{(rows.data ?? []).map((r) => (
            <tr key={`${r.item_id}|${r.warehouse_id}`} className="border-t border-border/60" data-testid="stock-type-row">
              <td className="px-3 py-2">{r.item ? `${r.item.code} — ${r.item.name}` : r.item_id}</td>
              <td className="px-3 py-2">{r.warehouse ? `${r.warehouse.code} — ${r.warehouse.name}` : r.warehouse_id}</td>
              <td className="px-3 py-2 text-right tabular-nums">{Number(r.unrestricted_qty)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{Number(r.quality_qty)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{Number(r.blocked_qty)}</td>
              <td className="px-3 py-2 text-right">{canChange && <Button size="sm" variant="outline" onClick={() => setTarget(r)}>{t("change")}</Button>}</td>
            </tr>))}</tbody>
        </table></div>}

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t("journal")}</h3>
        {(postings.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">{t("journalEmpty")}</p>
          : <div className="overflow-x-auto"><table className="w-full text-sm" aria-label={t("journal")}>
            <thead className="text-left text-xs text-muted-foreground"><tr>
              <th className="px-3 py-2">{t("number")}</th><th className="px-3 py-2">{t("item")}</th><th className="px-3 py-2">{t("warehouse")}</th>
              <th className="px-3 py-2 text-right">{t("quantity")}</th><th className="px-3 py-2">{t("from")}</th><th className="px-3 py-2">{t("to")}</th>
              <th className="px-3 py-2">{t("reason")}</th>
            </tr></thead>
            <tbody>{(postings.data ?? []).map((p) => (
              <tr key={p.id} className="border-t border-border/60" data-testid="stock-type-posting">
                <td className="px-3 py-2 font-mono">{p.document_number}</td>
                <td className="px-3 py-2">{p.item ? `${p.item.code} — ${p.item.name}` : p.item_id}</td>
                <td className="px-3 py-2">{p.warehouse?.code ?? ""}</td>
                <td className="px-3 py-2 text-right tabular-nums">{Number(p.quantity)}</td>
                <td className="px-3 py-2">{t(`type.${p.from_type}`)}</td><td className="px-3 py-2">{t(`type.${p.to_type}`)}</td>
                <td className="px-3 py-2">{p.reason}</td>
              </tr>))}</tbody>
          </table></div>}
      </div>
      {target && <ChangeDialog row={target} onClose={() => setTarget(null)} />}
    </div>
  );
}

function ChangeDialog({ row, onClose }: { row: StockTypeRow; onClose: () => void }) {
  const { t } = useTranslation("common", { keyPrefix: "inventoryStockTypes" });
  const change = useChangeStockType();
  const [from, setFrom] = useState<StockType>(Number(row.quality_qty) > 0 ? "quality" : Number(row.blocked_qty) > 0 ? "blocked" : "unrestricted");
  const [to, setTo] = useState<StockType | "scrapped">(from === "unrestricted" ? "blocked" : "unrestricted");
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const available = Number(from === "quality" ? row.quality_qty : from === "blocked" ? row.blocked_qty : row.unrestricted_qty);
  const qty = Number(quantity.replace(",", "."));
  const targets: (StockType | "scrapped")[] = [...TYPES.filter((x) => x !== from), ...(from === "unrestricted" ? [] : ["scrapped" as const])];
  const valid = qty > 0 && qty <= available && reason.trim() !== "" && to !== from;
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
              {targets.map((x) => <option key={x} value={x}>{t(`type.${x}`)}</option>)}
            </select>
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
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
          <Button disabled={!valid || change.isPending} onClick={() => change.mutate(
            { item_id: row.item_id, warehouse_id: row.warehouse_id, quantity: qty, from_type: from, to_type: to, reason: reason.trim() },
            { onSuccess: onClose })}>{t("confirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
