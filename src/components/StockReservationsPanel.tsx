import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useMyAccess } from "@/hooks/use-my-access";
import { useItems, useWarehouses } from "@/hooks/use-inventory-data";
import { useAvailabilityWarnings, useStockReservationAction, useStockReservations, type StockReservation } from "@/hooks/use-stock-reservations";

/*
 * Stocks → Transactions → Réservations (V349, ST-30 ; SAP réservations et contrôle de disponibilité) : réservations
 * manuelles par article et dépôt (le lot et l'emplacement restent choisis à la sortie), sortie sur réservation,
 * annulation motivée, alertes du contrôle de disponibilité en mode « avertir ».
 */
const selectClass = "flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm";
const today = () => new Date().toISOString().slice(0, 10);

export function StockReservationsPanel() {
  const { t } = useTranslation("common", { keyPrefix: "inventoryReservations" });
  const reservations = useStockReservations();
  const warnings = useAvailabilityWarnings();
  const { data: items = [] } = useItems();
  const { data: warehouses = [] } = useWarehouses();
  const { data: access } = useMyAccess();
  const canReserve = access?.permissions.includes("inventory.reserve") ?? false;
  const canIssue = access?.permissions.includes("inventory.adjust") ?? false;
  const [dialog, setDialog] = useState<{ kind: "create" } | { kind: "cancel" | "issue"; row: StockReservation } | null>(null);
  const itemLabel = (id: string) => { const i: any = items.find((x: any) => x.id === id); return i ? `${i.code} — ${i.name}` : id; };
  const whLabel = (id: string | null) => { if (!id) return t("allWarehouses"); const w = warehouses.find((x) => x.id === id); return w ? `${w.code} — ${w.name}` : id; };
  const rest = (r: StockReservation) => Number(r.quantity) - Number(r.issued_quantity);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{t("intro")}</p>
        {canReserve && <Button size="sm" onClick={() => setDialog({ kind: "create" })}>{t("new")}</Button>}
      </div>
      {reservations.isError ? <p className="text-sm text-destructive" role="alert">{(reservations.error as Error).message}</p>
        : reservations.isPending ? <p className="text-sm text-muted-foreground">{t("loading")}</p>
        : (reservations.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">{t("empty")}</p>
        : <div className="overflow-x-auto"><table className="w-full text-sm" aria-label={t("title")}>
          <thead className="text-left text-xs text-muted-foreground"><tr>
            <th className="px-3 py-2">{t("number")}</th><th className="px-3 py-2">{t("item")}</th><th className="px-3 py-2">{t("warehouse")}</th>
            <th className="px-3 py-2 text-right">{t("quantity")}</th><th className="px-3 py-2 text-right">{t("issued")}</th>
            <th className="px-3 py-2">{t("neededDate")}</th><th className="px-3 py-2">{t("reason")}</th><th className="px-3 py-2">{t("status")}</th><th className="px-3 py-2" />
          </tr></thead>
          <tbody>{(reservations.data ?? []).map((r) => (
            <tr key={r.id} className="border-t border-border/60" data-testid="reservation-row">
              <td className="px-3 py-2 font-mono">{r.document_number}</td>
              <td className="px-3 py-2">{itemLabel(r.item_id)}</td><td className="px-3 py-2">{whLabel(r.warehouse_id)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{Number(r.quantity)}</td>
              <td className="px-3 py-2 text-right tabular-nums">{Number(r.issued_quantity)}</td>
              <td className="px-3 py-2">{r.needed_date}</td><td className="px-3 py-2">{r.reason}</td>
              <td className="px-3 py-2">{t(`statusValue.${r.status}`)}</td>
              <td className="px-3 py-2 text-right whitespace-nowrap">{r.status === "open" && <>
                {canIssue && <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "issue", row: r })}>{t("issue")}</Button>}{" "}
                {canReserve && <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: "cancel", row: r })}>{t("cancel")}</Button>}
              </>}</td>
            </tr>))}</tbody>
        </table></div>}

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t("warnings")}</h3>
        <p className="text-xs text-muted-foreground">{t("warningsIntro")}</p>
        {(warnings.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">{t("warningsEmpty")}</p>
          : <div className="overflow-x-auto"><table className="w-full text-sm" aria-label={t("warnings")}>
            <thead className="text-left text-xs text-muted-foreground"><tr>
              <th className="px-3 py-2">{t("date")}</th><th className="px-3 py-2">{t("source")}</th><th className="px-3 py-2">{t("item")}</th>
              <th className="px-3 py-2">{t("warehouse")}</th><th className="px-3 py-2 text-right">{t("free")}</th>
              <th className="px-3 py-2 text-right">{t("reserved")}</th><th className="px-3 py-2 text-right">{t("shortfall")}</th>
            </tr></thead>
            <tbody>{(warnings.data ?? []).map((w) => (
              <tr key={w.id} className="border-t border-border/60" data-testid="availability-warning">
                <td className="px-3 py-2">{w.created_at.slice(0, 10)}</td>
                <td className="px-3 py-2">{t(`sourceValue.${w.source_kind}`)} {w.source_number ?? ""}</td>
                <td className="px-3 py-2">{itemLabel(w.item_id)}</td><td className="px-3 py-2">{whLabel(w.warehouse_id)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{Number(w.free_quantity)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{Number(w.reserved_quantity)}</td>
                <td className="px-3 py-2 text-right tabular-nums text-destructive">{Number(w.shortfall)}</td>
              </tr>))}</tbody>
          </table></div>}
      </div>

      {dialog?.kind === "create" && <CreateDialog onClose={() => setDialog(null)} items={items} warehouses={warehouses} />}
      {dialog && dialog.kind !== "create" && <ActionDialog kind={dialog.kind} row={dialog.row} rest={rest(dialog.row)} onClose={() => setDialog(null)} />}
    </div>
  );
}

function CreateDialog({ onClose, items, warehouses }: { onClose: () => void; items: any[]; warehouses: { id: string; code: string; name: string; status?: string }[] }) {
  const { t } = useTranslation("common", { keyPrefix: "inventoryReservations" });
  const act = useStockReservationAction();
  const [form, setForm] = useState({ item_id: "", warehouse_id: "", quantity: "", needed_date: today(), reason: "" });
  const qty = Number(form.quantity.replace(",", "."));
  const invalid = !form.item_id || !form.warehouse_id || !(qty > 0) || !form.needed_date || !form.reason.trim();
  return <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
    <DialogContent>
      <DialogHeader><DialogTitle>{t("new")}</DialogTitle></DialogHeader>
      <div className="grid gap-3">
        <div className="space-y-1"><Label htmlFor="res-item">{t("item")}</Label>
          <select id="res-item" className={selectClass} value={form.item_id} onChange={(e) => setForm({ ...form, item_id: e.target.value })}>
            <option value="">{t("choose")}</option>
            {items.filter((i) => (i.item_type ?? "stock") === "stock" && i.status === "active").map((i) => <option key={i.id} value={i.id}>{i.code} — {i.name}</option>)}
          </select></div>
        <div className="space-y-1"><Label htmlFor="res-warehouse">{t("warehouse")}</Label>
          <select id="res-warehouse" className={selectClass} value={form.warehouse_id} onChange={(e) => setForm({ ...form, warehouse_id: e.target.value })}>
            <option value="">{t("choose")}</option>
            {warehouses.filter((w) => w.status !== "inactive").map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
          </select></div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1"><Label htmlFor="res-qty">{t("quantity")}</Label>
            <Input id="res-qty" inputMode="decimal" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} /></div>
          <div className="space-y-1"><Label htmlFor="res-date">{t("neededDate")}</Label>
            <Input id="res-date" type="date" value={form.needed_date} onChange={(e) => setForm({ ...form, needed_date: e.target.value })} /></div>
        </div>
        <div className="space-y-1"><Label htmlFor="res-reason">{t("reason")}</Label>
          <Input id="res-reason" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></div>
      </div>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{t("close")}</Button>
        <Button disabled={invalid || act.isPending} onClick={() => act.mutate({ action: "create", data: { ...form, quantity: qty, reason: form.reason.trim() } },
          { onSuccess: onClose })}>{t("save")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

function ActionDialog({ kind, row, rest, onClose }: { kind: "cancel" | "issue"; row: StockReservation; rest: number; onClose: () => void }) {
  const { t } = useTranslation("common", { keyPrefix: "inventoryReservations" });
  const act = useStockReservationAction();
  const [quantity, setQuantity] = useState(String(rest));
  const [reason, setReason] = useState("");
  const qty = Number(quantity.replace(",", "."));
  const invalid = kind === "issue" ? !(qty > 0 && qty <= rest) : !reason.trim();
  return <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
    <DialogContent>
      <DialogHeader><DialogTitle>{t(kind === "issue" ? "issueTitle" : "cancelTitle", { number: row.document_number })}</DialogTitle></DialogHeader>
      {kind === "issue"
        ? <div className="space-y-1"><Label htmlFor="res-issue-qty">{t("issueQuantity", { rest })}</Label>
          <Input id="res-issue-qty" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} /></div>
        : <div className="space-y-1"><Label htmlFor="res-cancel-reason">{t("cancelReason")}</Label>
          <Input id="res-cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></div>}
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>{t("close")}</Button>
        <Button disabled={invalid || act.isPending} onClick={() => act.mutate(kind === "issue"
          ? { action: "issue", data: { id: row.id, quantity: qty } } : { action: "cancel", data: { id: row.id, reason: reason.trim() } },
          { onSuccess: onClose })}>{t(kind === "issue" ? "confirmIssue" : "confirmCancel")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
