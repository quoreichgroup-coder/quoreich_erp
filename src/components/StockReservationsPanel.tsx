import { localIsoDate } from "@/lib/locale-format";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { day, LedgerList, quantity, text } from "@/components/ledger-grid";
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
const today = () => localIsoDate();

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
        : <LedgerList<StockReservation> id="stock-reservations" rows={reservations.data ?? []} rowKey={(r) => r.id} rowTestId="reservation-row" label={t("title")} empty={t("empty")} columns={[
          text("number", t("number"), (r) => r.document_number, { kind: "primary", cellClassName: "font-mono" }),
          text("item", t("item"), (r) => itemLabel(r.item_id), { wide: true }),
          text("warehouse", t("warehouse"), (r) => whLabel(r.warehouse_id), { filter: "values" }),
          quantity("quantity", t("quantity"), (r) => r.quantity), quantity("issued", t("issued"), (r) => r.issued_quantity),
          day("needed", t("neededDate"), (r) => r.needed_date),
          text("reason", t("reason"), (r) => r.reason, { wide: true }),
          text("status", t("status"), (r) => t(`statusValue.${r.status}`), { filter: "values" }),
          ...(canIssue || canReserve ? [{ key: "actions", label: t("actions"), kind: "actions" as const, pin: "end" as const, headClassName: "text-right", cellClassName: "text-right md:whitespace-nowrap",
            cell: (r: StockReservation) => r.status === "open" && <>
              {canIssue && <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "issue", row: r })}>{t("issue")}</Button>}{" "}
              {canReserve && <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: "cancel", row: r })}>{t("cancel")}</Button>}
            </> }] : []),
        ]} />}

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">{t("warnings")}</h3>
        <p className="text-xs text-muted-foreground">{t("warningsIntro")}</p>
        <LedgerList<NonNullable<typeof warnings.data>[number]> id="stock-availability-warnings" rows={warnings.data ?? []} rowKey={(w) => w.id} rowTestId="availability-warning" label={t("warnings")} empty={t("warningsEmpty")} columns={[
          day("date", t("date"), (w) => w.created_at.slice(0, 10)),
          text("source", t("source"), (w) => `${t(`sourceValue.${w.source_kind}`)} ${w.source_number ?? ""}`.trim()),
          text("item", t("item"), (w) => itemLabel(w.item_id), { kind: "primary", wide: true }),
          text("warehouse", t("warehouse"), (w) => whLabel(w.warehouse_id), { filter: "values" }),
          quantity("free", t("free"), (w) => w.free_quantity), quantity("reserved", t("reserved"), (w) => w.reserved_quantity),
          quantity("shortfall", t("shortfall"), (w) => w.shortfall, { cellClassName: "text-right tabular-nums text-destructive" }),
        ]} />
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
