import { CurrencySelect } from "@/components/ReferenceSelects";
import { lazyValue } from "@/i18n/lazy-value";
import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
import { useRef, useState, type RefObject } from "react";
import { useTenantInfo } from "@/hooks/use-tenant-currency";
import { useQueryClient } from "@tanstack/react-query";
import { useTenantId } from "@/hooks/use-tenant";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable } from "@/lib/table-export";
import { Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from "@/components/ui/alert-dialog";
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell, type MobileTableColumn } from "@/components/ui/table";
import { StatusBadge } from "@/components/StatusBadge";
import { DENSE } from "@/components/ledger-grid";
import { useItems, useWarehouses } from "@/hooks/use-inventory-data";
import { useSuppliers } from "@/hooks/use-ap-data";
import { useMyAccess } from "@/hooks/use-my-access";
import {
  useConvertReplenishment, useDeleteReplenishmentRule, useDeleteSupplierItem, useDismissReplenishment, useGenerateReplenishment,
  useReplenishmentProposals, useReplenishmentRules, useResolveReplenishmentPrice, useSaveReplenishmentRule, useSaveSupplierItem, useStockProjection, useSupplierItems,
} from "@/hooks/use-replenishment";
import { useDocumentItems } from "@/hooks/use-document-item-price";
import { factorLabel } from "@/lib/item-units";
import { decimalPrice } from "@/lib/document-item-price";
import { formatDate, formatDecimalText, formatNumber } from "@/lib/locale-format";

/** Décimal exact stocké (texte ou nombre) affiché à la française, sans passer par un flottant ; « — » si absent. */
const exactFr = (value: unknown) => value == null || value === "" ? "—"
  : /^-?\d+(\.\d+)?$/.test(String(value)) ? formatDecimalText(String(value)) : String(value);
import { METHOD_LABELS, validateRule, type RuleMethod } from "@/lib/replenishment";
import { exportToCSV } from "@/lib/csv-export";

/*
 * Réapprovisionnement (V54 ; SAP fiches d'achat + point de commande, Sage X3 plan de
 * réapprovisionnement, Odoo règles min / max). Trois écrans : catalogue fournisseur (Achats → Données
 * de base), règles par article et dépôt (Stocks → Données de base), propositions converties en
 * demandes d'achat (Achats → Transactions). Tout est contrôlé par le droit procurement.replenish.
 */
const fmt = (n: number) => formatNumber(Number(n ?? 0), { maximumFractionDigits: 12 });
const num = (s: string) => Number(String(s ?? "").replace(",", ".")) || 0;
const field = "h-11 min-w-0 w-full text-base sm:h-9 sm:text-sm";
const sel = field + " rounded-md border border-input bg-background px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const catalogColumns: MobileTableColumn[] = lazyValue(() => [{ label: tr("inventory:replenishment.supplier"), wide: true }, { label: tr("inventory:replenishment.item"), kind: "primary" }, { label: tr("inventory:replenishment.supplier_reference"), wide: true }, { label: tr("inventory:replenishment.price") }, { label: tr("inventory:replenishment.lead_time") }, { label: tr("inventory:replenishment.minimum") }, { label: tr("inventory:replenishment.multiple") }, { label: tr("inventory:replenishment.preferred") }]);
const ruleColumns: MobileTableColumn[] = lazyValue(() => [{ label: tr("inventory:replenishment.item"), kind: "primary" }, { label: tr("inventory:replenishment.warehouse"), wide: true }, { label: tr("inventory:replenishment.method"), wide: true }, { label: tr("inventory:replenishment.reorder_point") }, { label: tr("inventory:replenishment.safety") }, { label: tr("inventory:replenishment.qty_max") }, { label: tr("inventory:replenishment.available") }, { label: tr("inventory:replenishment.on_order") }, { label: tr("inventory:replenishment.reserved") }, { label: tr("inventory:replenishment.projected") }, { label: tr("inventory:replenishment.status"), wide: true }]);
const proposalColumns: MobileTableColumn[] = lazyValue(() => [{ label: tr("inventory:replenishment.item"), kind: "primary" }, { label: tr("inventory:replenishment.warehouse"), wide: true }, { label: tr("inventory:replenishment.supplier"), wide: true }, { label: tr("inventory:replenishment.projected") }, { label: tr("inventory:replenishment.reorder_point") }, { label: tr("inventory:replenishment.to_order") }, { label: tr("inventory:replenishment.price") }, { label: tr("inventory:replenishment.need_and_arrival"), wide: true }, { label: tr("inventory:replenishment.status"), wide: true }]);
const actionColumn: MobileTableColumn = lazyValue(() => ({ label: tr("inventory:replenishment.actions"), kind: "actions" }));
function ReadError({ error, retry }: { error: unknown; retry: () => void }) {
  useTranslation("inventory");
  return <Alert variant="destructive"><AlertDescription className="flex flex-col gap-2 break-words flex-wrap"><p>{String((error as { message?: string })?.message ?? tr("inventory:replenishment.data_unavailable"))}</p><Button size="sm" variant="outline" className="h-auto min-h-11 max-w-full whitespace-normal" onClick={retry}>{tr("inventory:replenishment.retry_loading")}</Button></AlertDescription></Alert>;
}
function RemoveConfirmation({ title, name, pending, onClose, onConfirm, returnFocusRef }: { title: string; name: string; pending: boolean; onClose: () => void; onConfirm: () => void; returnFocusRef: RefObject<HTMLElement | null> }) {
  useTranslation("inventory");
  return <AlertDialog open onOpenChange={open => { if (!open && !pending) onClose(); }}><AlertDialogContent onCloseAutoFocus={event => { if (returnFocusRef.current?.isConnected) { event.preventDefault(); returnFocusRef.current.focus({ preventScroll: true }); } }}>
    <AlertDialogHeader><AlertDialogTitle>{title}</AlertDialogTitle><AlertDialogDescription className="break-words">{tr("inventory:replenishment.confirm_delete", { name })}</AlertDialogDescription></AlertDialogHeader>
    <AlertDialogFooter><AlertDialogCancel disabled={pending}>{tr("inventory:replenishment.cancel")}</AlertDialogCancel><AlertDialogAction disabled={pending} onClick={event => { event.preventDefault(); onConfirm(); }}>{tr("inventory:replenishment.delete")}</AlertDialogAction></AlertDialogFooter>
  </AlertDialogContent></AlertDialog>;
}

function useCanReplenish() {
  const { data: access } = useMyAccess();
  return (access?.permissions ?? []).includes("procurement.replenish");
}

/* ─── Catalogue fournisseur ─── */
function SupplierItemDialog({ row, onClose, returnFocusRef }: { row: any | null | undefined; onClose: () => void; returnFocusRef: RefObject<HTMLElement | null> }) {
  useTranslation("inventory");
  const company = useTenantInfo();
  const { data: items = [] } = useItems();
  const { data: suppliers = [] } = useSuppliers();
  const save = useSaveSupplierItem();
  const unconfirmedPrice = row?.price_needs_confirmation === true;
  const [f, setF] = useState<Record<string, string | boolean>>({});
  const [loaded, setLoaded] = useState<string | null>(null);
  const key = row === undefined ? null : row?.id ?? "new";
  if (key && loaded !== key) {
    setLoaded(key);
    setF({
      supplier_id: row?.supplier_id ?? "", item_id: row?.item_id ?? "", supplier_ref: row?.supplier_ref ?? "",
      unit_price: unconfirmedPrice ? "" : String(row?.unit_price_text ?? row?.unit_price ?? "").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, ""), currency: row?.currency ?? "", lead_time_days: String(row?.lead_time_days ?? ""),
      min_order_qty: String(row?.min_order_qty_text ?? row?.min_order_qty ?? ""), order_multiple: String(row?.order_multiple_text ?? row?.order_multiple ?? ""), is_preferred: row?.is_preferred ?? false, unit_id: row?.unit_id ?? "",
    });
  }
  const { query: catalogue } = useDocumentItems("procurement");
  if (row === undefined) return null;
  const units = catalogue.data?.find((x) => x.id === f.item_id)?.units ?? [];
  const baseCode = items.find((x: any) => x.id === f.item_id)?.unit ?? "";
  const unitCode = units.find((u) => u.id === f.unit_id)?.code ?? (f.unit_id ? row?.purchase_unit?.code : baseCode);
  const close = () => { setLoaded(null); onClose(); };
  const s = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const currency = String(f.currency || suppliers.find((x: any) => x.id === f.supplier_id)?.currency || company.data?.currency || "").toUpperCase();
  const price = decimalPrice(String(f.unit_price ?? ""));
  const quantityText = (key: string) => String(f[key] ?? "").trim().replace(",", ".") || "0";
  const minimum = quantityText("min_order_qty");
  const multiple = quantityText("order_multiple");
  const lead = String(f.lead_time_days ?? "").trim() || "0";
  const positiveDecimal = /^\d+(?:\.\d+)?$/;
  const priceFields = unconfirmedPrice
    ? (price ? { unit_price: price, price_needs_confirmation: false } : {})
    : { unit_price: price || null };
  const error = !f.supplier_id ? tr("inventory:replenishment.choose_the_supplier") : !f.item_id ? tr("inventory:replenishment.choose_the_item")
    : !/^[A-Z]{3}$/.test(currency) ? tr("inventory:replenishment.enter_a_three_letter_currency")
    : !positiveDecimal.test(minimum) ? tr("inventory:replenishment.minimum_order_enter_a_number_of")
    : !positiveDecimal.test(multiple) ? tr("inventory:replenishment.order_multiple_enter_a_number_of")
    : !/^\d+$/.test(lead) || Number(lead) > 2147483647 ? tr("inventory:replenishment.lead_time_enter_a_whole_number")
    : f.unit_price && !/^[0-9]{1,14}([.][0-9]{1,4})?$/.test(price) ? tr("inventory:replenishment.the_price_must_be_zero_or") : null;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent className="max-w-xl" returnFocusRef={returnFocusRef}>
        <DialogHeader>
          <DialogTitle>{row ? tr("inventory:replenishment.supplier_catalogue_line") : tr("inventory:replenishment.new_catalogue_line")}</DialogTitle>
          <DialogDescription className="text-xs">{tr("inventory:replenishment.price_lead_time_minimum_and_order")}</DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="si-supplier">{tr("inventory:replenishment.supplier")}</Label>
            <select id="si-supplier" className={sel} value={String(f.supplier_id)} onChange={s("supplier_id")} disabled={!!row}>
              <option value="">{tr("inventory:replenishment.choose")}</option>{suppliers.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="si-item">{tr("inventory:replenishment.item")}</Label>
            <select id="si-item" className={sel} value={String(f.item_id)} disabled={!!row} onChange={(e) => setF({ ...f, item_id: e.target.value,
              unit_id: catalogue.data?.find((x) => x.id === e.target.value)?.units?.find((u) => u.purchase_default)?.id ?? "" })}>
              <option value="">{tr("inventory:replenishment.choose")}</option>{items.map((x: any) => <option key={x.id} value={x.id}>{x.code} — {x.name}</option>)}
            </select></div>
          {(units.length > 0 || !!f.unit_id) && <div className="space-y-1.5 sm:col-span-2"><Label className="text-xs" htmlFor="si-unit">{tr("inventory:replenishment.supplier_unit")}</Label>
            <select id="si-unit" className={sel} value={String(f.unit_id ?? "")} onChange={s("unit_id")}>
              <option value="">{baseCode}</option>{f.unit_id && !units.some((u) => u.id === f.unit_id) && <option value={String(f.unit_id)}>{row?.purchase_unit?.code}</option>}
              {units.map((u) => <option key={u.id} value={u.id}>{factorLabel({ ...u, unit: { code: u.code } }, baseCode)}</option>)}
            </select>
            <p className="text-xs text-muted-foreground">{tr("inventory:replenishment.supplier_unit_help", { unit: unitCode })}</p></div>}
          {([["supplier_ref", tr("inventory:replenishment.supplier_reference")], ["unit_price", tr("inventory:replenishment.unit_price")], ["currency", tr("inventory:replenishment.currency")], ["lead_time_days", tr("inventory:replenishment.lead_time_days")],
            ["min_order_qty", tr("inventory:replenishment.minimum_order")], ["order_multiple", tr("inventory:replenishment.order_multiple")]] as const).map(([k, l]) => (
            <div key={k} className="space-y-1.5"><Label className="text-xs" htmlFor={`si-${k}`}>{l}</Label>
              {k === "currency" ? <CurrencySelect id="si-currency" className={sel} value={currency} onChange={(v) => setF({ ...f, currency: v })} />
                : <Input id={`si-${k}`} className={field} value={String(f[k] ?? "")} onChange={s(k)} />}</div>
          ))}
          <label className="col-span-1 flex min-h-11 items-center gap-3 text-sm sm:col-span-2">
            <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={!!f.is_preferred} onChange={(e) => setF({ ...f, is_preferred: e.target.checked })} />{tr("inventory:replenishment.preferred_supplier_for_this_item")}
          </label>
        </div>
        {unconfirmedPrice && <p className="text-sm text-muted-foreground">{tr("inventory:replenishment.old_price", { price: exactFr(row.unit_price_text ?? row.unit_price), currency: row.currency })}</p>}
        {error && (f.supplier_id || f.item_id) && <p className="text-xs text-destructive" role="alert">{error}</p>}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={close}>{tr("inventory:replenishment.cancel")}</Button>
          <Button size="sm" disabled={!!error || save.isPending} onClick={() => save.mutate({
            ...(row ? { id: row.id } : { supplier_id: f.supplier_id, item_id: f.item_id }),
            supplier_ref: String(f.supplier_ref || "") || null, ...priceFields, currency,
            lead_time_days: Number(lead), min_order_qty: minimum,
            order_multiple: multiple, is_preferred: !!f.is_preferred, unit_id: f.unit_id || null,
          }, { onSuccess: close })}>{tr("inventory:replenishment.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SupplierCatalogPanel() {
  useTranslation("inventory");
  const query = useSupplierItems();
  const { data: rows = [], isLoading } = query;
  const canEdit = useCanReplenish();
  const remove = useDeleteSupplierItem();
  const [edit, setEdit] = useState<any | null | undefined>(undefined);
  const editTrigger = useRef<HTMLElement | null>(null);
  const deleteTrigger = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [deleting, setDeleting] = useState<any | null>(null);
  return (
    <section aria-label={tr("inventory:replenishment.supplier_catalogue")} className="min-w-0 space-y-3">
      <h3 ref={heading} tabIndex={-1} className="text-base font-semibold">{tr("inventory:replenishment.supplier_catalogue")}</h3>
      {query.isError && <ReadError error={query.error} retry={() => void query.refetch()} />}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-xs text-muted-foreground">{tr("inventory:replenishment.purchasing_records_which_supplier_delivers_which")}</p>
        <div className="flex min-w-0 max-w-full flex-wrap gap-2">
          {canEdit && <Button size="sm" className="h-auto min-h-11 max-w-full whitespace-normal gap-1.5" onClick={event => { editTrigger.current = event.currentTarget; setEdit(null); }}><Plus className="w-3.5 h-3.5" />{tr("inventory:replenishment.new_catalogue_line")}</Button>}
          <ExportMenu size="sm" variant="outline" aria-label={tr("inventory:replenishment.export_the_supplier_catalogue")} data-testid="btn-export-csv" disabled={query.isPending || query.isError || !rows.length} className="px-2 text-xs" onPick={(f) => exportTable(f, rows.map((r) => ({
            fournisseur: r.supplier?.name, article: `${r.item?.code} ${r.item?.name}`, reference: r.supplier_ref ?? "", prix: r.price_needs_confirmation || (r.unit_price_text ?? r.unit_price) == null ? "" : Number(r.unit_price_text ?? r.unit_price),
            devise: r.currency, unite: r.purchase_unit?.code ?? r.item?.unit ?? "", delai: r.lead_time_days, minimum: Number(r.min_order_qty), multiple: Number(r.order_multiple), prefere: r.is_preferred ? tr("inventory:replenishment.yes") : "",
          })), [{ key: "fournisseur", header: tr("inventory:replenishment.supplier") }, { key: "article", header: tr("inventory:replenishment.item") }, { key: "reference", header: tr("inventory:replenishment.supplier_ref") },
            { key: "prix", header: tr("inventory:replenishment.price") }, { key: "devise", header: tr("inventory:replenishment.currency") }, { key: "unite", header: tr("inventory:replenishment.supplier_unit") }, { key: "delai", header: tr("inventory:replenishment.lead_time_d") }, { key: "minimum", header: tr("inventory:replenishment.minimum") },
            { key: "multiple", header: tr("inventory:replenishment.multiple") }, { key: "prefere", header: tr("inventory:replenishment.preferred") }], tr("inventory:replenishment.file_catalogue"))}>{tr("inventory:replenishment.export")}</ExportMenu>
        </div>
      </div>
      <div className="min-w-0 rounded-lg border border-border">
        <Table aria-label={tr("inventory:replenishment.supplier_catalogue")} mobileColumns={[...catalogColumns, ...(canEdit ? [actionColumn] : [])]} className={DENSE}>
          <TableHeader><TableRow className="bg-muted/30 text-muted-foreground">
            <TableHead className="text-left p-2">{tr("inventory:replenishment.supplier")}</TableHead><TableHead className="text-left">{tr("inventory:replenishment.item")}</TableHead><TableHead className="text-left">{tr("inventory:replenishment.ref")}</TableHead><TableHead className="text-right">{tr("inventory:replenishment.price")}</TableHead>
            <TableHead className="text-right">{tr("inventory:replenishment.lead_time")}</TableHead><TableHead className="text-right">{tr("inventory:replenishment.minimum")}</TableHead><TableHead className="text-right">{tr("inventory:replenishment.multiple")}</TableHead><TableHead className="text-left pl-3">{tr("inventory:replenishment.preferred")}</TableHead>{canEdit && <TableHead>{tr("inventory:replenishment.actions")}</TableHead>}
          </TableRow></TableHeader>
          <TableBody>
            {rows.length === 0 ? <TableRow><TableCell colSpan={canEdit ? 9 : 8} className="text-center text-muted-foreground py-6">{isLoading ? tr("inventory:replenishment.loading") : query.isError ? tr("inventory:replenishment.loading_failed") : tr("inventory:replenishment.no_catalogue_line")}</TableCell></TableRow>
              : rows.map((r) => (
                <TableRow key={r.id} data-testid="supplier-item-row" className="border-t border-border/50 cursor-pointer hover:bg-muted/40" onClick={event => { if (canEdit) { editTrigger.current = event.currentTarget.querySelector("button"); setEdit(r); } }}>
                  <TableCell>{r.supplier?.name}</TableCell><TableCell>{canEdit ? <Button variant="link" size="sm" className="h-auto min-h-11 max-w-full whitespace-normal p-0 text-left" aria-label={tr("inventory:replenishment.edit_item", { code: `${r.item?.code} — ${r.item?.name}` })} onClick={event => { event.stopPropagation(); editTrigger.current = event.currentTarget; setEdit(r); }}><span className="min-w-0 break-words"><span className="font-mono">{r.item?.code}</span> — {r.item?.name}</span></Button> : <span className="break-words"><span className="font-mono">{r.item?.code}</span> — {r.item?.name}</span>}</TableCell>
                  <TableCell>{r.supplier_ref || "—"}</TableCell><TableCell className="tabular-nums md:text-right">{r.unit_price_text != null ? exactFr(r.unit_price_text) : "—"} {r.unit_price_text != null && r.currency}{r.purchase_unit?.code ? ` / ${r.purchase_unit.code}` : ""}
                    {r.price_needs_confirmation && <p className="text-xs text-muted-foreground">{tr("inventory:replenishment.historical_price_to_confirm")}</p>}
                  </TableCell>
                  <TableCell className="tabular-nums md:text-right">{tr("inventory:replenishment.days", { n: r.lead_time_days })}</TableCell><TableCell className="tabular-nums md:text-right">{exactFr(r.min_order_qty_text ?? r.min_order_qty)}</TableCell>
                  <TableCell className="tabular-nums md:text-right">{exactFr(r.order_multiple_text ?? r.order_multiple)}</TableCell>
                  <TableCell className="pl-3">{r.is_preferred ? <StatusBadge status="success" label={tr("inventory:replenishment.preferred")} /> : ""}</TableCell>
                  {canEdit && <TableCell onClick={(e) => e.stopPropagation()}><Button size="icon" variant="ghost"  aria-label={tr("inventory:replenishment.delete_the_line")} onClick={event => { deleteTrigger.current = event.currentTarget; setDeleting(r); }}><Trash2 className="w-3 h-3" /></Button></TableCell>}
                </TableRow>
              ))}
          </TableBody>
        </Table>
      </div>
      <SupplierItemDialog row={edit} returnFocusRef={editTrigger} onClose={() => setEdit(undefined)} />
      {deleting && <RemoveConfirmation title={tr("inventory:replenishment.delete_the_catalogue_line")} name={deleting.item?.name ?? deleting.item?.code ?? tr("inventory:replenishment.this_line")} pending={remove.isPending} returnFocusRef={deleteTrigger} onClose={() => setDeleting(null)} onConfirm={() => remove.mutate(deleting.id, { onSuccess: () => { deleteTrigger.current = heading.current; setDeleting(null); } })} />}
    </section>
  );
}

/* ─── Règles par article × dépôt ─── */
function RuleDialog({ row, onClose, returnFocusRef }: { row: any | null | undefined; onClose: () => void; returnFocusRef: RefObject<HTMLElement | null> }) {
  useTranslation("inventory");
  const { data: items = [] } = useItems();
  const { data: warehouses = [] } = useWarehouses();
  const save = useSaveReplenishmentRule();
  const [f, setF] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState<string | null>(null);
  const key = row === undefined ? null : row?.id ?? "new";
  if (key && loaded !== key) {
    setLoaded(key);
    setF({ item_id: row?.item_id ?? "", warehouse_id: row?.warehouse_id ?? "", method: row?.method ?? "min_max",
      reorder_point: String(row?.reorder_point ?? ""), safety_stock: String(row?.safety_stock ?? ""),
      order_qty: String(row?.order_qty ?? ""), max_qty: String(row?.max_qty ?? ""), active: row?.active === false ? "false" : "true" });
  }
  if (row === undefined) return null;
  const close = () => { setLoaded(null); onClose(); };
  const s = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const method = (f.method || "min_max") as RuleMethod;
  const v = { itemId: f.item_id, method, reorderPoint: num(f.reorder_point), safetyStock: num(f.safety_stock), orderQty: num(f.order_qty), maxQty: num(f.max_qty) };
  const error = validateRule(v);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent className="max-w-xl" returnFocusRef={returnFocusRef}>
        <DialogHeader>
          <DialogTitle>{row ? tr("inventory:replenishment.replenishment_rule") : tr("inventory:replenishment.new_replenishment_rule")}</DialogTitle>
          <DialogDescription className="text-xs">
            {tr("inventory:replenishment.a_proposal_is_created_when_projected")}
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="rule-item">{tr("inventory:replenishment.item")}</Label>
            <select id="rule-item" className={sel} value={f.item_id} onChange={s("item_id")} disabled={!!row}>
              <option value="">{tr("inventory:replenishment.choose")}</option>{items.filter((i: any) => (i.item_type ?? "stock") === "stock").map((x: any) => <option key={x.id} value={x.id}>{x.code} — {x.name}</option>)}
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="rule-warehouse">{tr("inventory:replenishment.warehouse")}</Label>
            <select id="rule-warehouse" className={sel} value={f.warehouse_id} onChange={s("warehouse_id")} disabled={!!row}>
              <option value="">{tr("inventory:replenishment.all_warehouses_total_stock")}</option>{warehouses.filter(w => w.id === row?.warehouse_id || (w.status === "active" && w.purpose === "stock"))
                .map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
            </select></div>
          <div className="col-span-1 sm:col-span-2 space-y-1.5"><Label className="text-xs" htmlFor="rule-method">{tr("inventory:replenishment.method")}</Label>
            <select id="rule-method" className={sel} value={method} onChange={s("method")}>
              {Object.entries(METHOD_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select></div>
          {([["reorder_point", tr("inventory:replenishment.reorder_point")], ["safety_stock", tr("inventory:replenishment.safety_stock")],
            method === "min_max" ? ["max_qty", tr("inventory:replenishment.maximum_stock")] : ["order_qty", tr("inventory:replenishment.quantity_to_order")]] as const).map(([k, l]) => (
            <div key={k} className="space-y-1.5"><Label className="text-xs" htmlFor={`rule-${k}`}>{l}</Label>
              <Input id={`rule-${k}`} className={field + " text-right"} inputMode="decimal" value={f[k] ?? ""} onChange={s(k)} /></div>
          ))}
          {row && (
            <div className="space-y-1.5"><Label className="text-xs" htmlFor="rule-active">{tr("inventory:replenishment.status_2")}</Label>
              <select id="rule-active" className={sel} value={f.active} onChange={s("active")}><option value="true">{tr("inventory:replenishment.active")}</option><option value="false">{tr("inventory:replenishment.suspended")}</option></select></div>
          )}
        </div>
        {error && f.item_id && <p className="text-xs text-destructive" role="alert">{error}</p>}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={close}>{tr("inventory:replenishment.cancel")}</Button>
          <Button size="sm" disabled={!!error || save.isPending} onClick={() => save.mutate({
            ...(row ? { id: row.id, active: f.active === "true" } : { item_id: f.item_id, warehouse_id: f.warehouse_id || null }),
            method, reorder_point: v.reorderPoint, safety_stock: v.safetyStock,
            order_qty: method === "reorder_point" ? v.orderQty : 0, max_qty: method === "min_max" ? v.maxQty : 0,
          }, { onSuccess: close })}>{tr("inventory:replenishment.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ReplenishmentRulesPanel() {
  useTranslation("inventory");
  const query = useReplenishmentRules();
  const { data: rules = [], isLoading } = query;
  const stockProjection = useStockProjection();
  const { data: projection = [] } = stockProjection;
  const canEdit = useCanReplenish();
  const remove = useDeleteReplenishmentRule();
  const [edit, setEdit] = useState<any | null | undefined>(undefined);
  const editTrigger = useRef<HTMLElement | null>(null);
  const deleteTrigger = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [deleting, setDeleting] = useState<any | null>(null);
  const proj = new Map(projection.map((p) => [p.rule_id, p]));
  return (
    <section aria-label={tr("inventory:replenishment.replenishment_rules")} className="min-w-0 space-y-3">
      <h3 ref={heading} tabIndex={-1} className="text-base font-semibold">{tr("inventory:replenishment.replenishment_rules")}</h3>
      {stockProjection.isError && <ReadError error={stockProjection.error} retry={() => void stockProjection.refetch()} />}
      {query.isError && <ReadError error={query.error} retry={() => void query.refetch()} />}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-xs text-muted-foreground">{tr("inventory:replenishment.projected_available_stock_open_purchases_customer")}</p>
        {canEdit && <Button size="sm" className="h-auto min-h-11 max-w-full whitespace-normal gap-1.5" onClick={event => { editTrigger.current = event.currentTarget; setEdit(null); }}><Plus className="w-3.5 h-3.5" />{tr("inventory:replenishment.new_rule")}</Button>}
      </div>
      <div className="min-w-0 rounded-lg border border-border">
        <Table aria-label={tr("inventory:replenishment.replenishment_rules")} mobileColumns={[...ruleColumns, ...(canEdit ? [actionColumn] : [])]} className={DENSE}>
          <TableHeader><TableRow className="bg-muted/30 text-muted-foreground">
            <TableHead className="text-left p-2">{tr("inventory:replenishment.item")}</TableHead><TableHead className="text-left">{tr("inventory:replenishment.warehouse")}</TableHead><TableHead className="text-left">{tr("inventory:replenishment.method")}</TableHead>
            <TableHead className="text-right">{tr("inventory:replenishment.reorder_point")}</TableHead><TableHead className="text-right">{tr("inventory:replenishment.safety")}</TableHead><TableHead className="text-right">{tr("inventory:replenishment.qty_max")}</TableHead>
            <TableHead className="text-right">{tr("inventory:replenishment.available")}</TableHead><TableHead className="text-right">{tr("inventory:replenishment.on_order")}</TableHead><TableHead className="text-right">{tr("inventory:replenishment.reserved")}</TableHead><TableHead className="text-right">{tr("inventory:replenishment.projected")}</TableHead><TableHead className="pl-3 text-left">{tr("inventory:replenishment.status")}</TableHead>{canEdit && <TableHead>{tr("inventory:replenishment.actions")}</TableHead>}
          </TableRow></TableHeader>
          <TableBody>
            {rules.length === 0 ? <TableRow><TableCell colSpan={canEdit ? 12 : 11} className="text-center text-muted-foreground py-6">{isLoading ? tr("inventory:replenishment.loading") : query.isError ? tr("inventory:replenishment.loading_failed") : tr("inventory:replenishment.no_rule_no_item_is_monitored")}</TableCell></TableRow>
              : rules.map((r) => {
                const p = stockProjection.isSuccess ? proj.get(r.id) : undefined;
                const needed = p && Number(p.projected) <= Number(r.reorder_point);
                const status = !r.active ? ["neutral", tr("inventory:replenishment.suspended")]
                  : !p ? ["neutral", tr("inventory:replenishment.projection_unavailable")]
                  : p.scope_conflict ? ["error", tr("inventory:replenishment.scope_conflict")]
                  : !p.available_scope ? ["neutral", tr("inventory:replenishment.warehouse_unavailable")]
                  : p.item_status === "inactive" ? ["neutral", tr("inventory:replenishment.inactive_item")]
                  : needed && p.procurement_mode === "manufactured" ? ["warning", tr("inventory:replenishment.production_needed")]
                  : needed ? ["warning", tr("inventory:replenishment.to_order")] : ["success", tr("inventory:replenishment.covered")];
                return (
                  <TableRow key={r.id} data-testid="replenishment-rule-row" className="border-t border-border/50 cursor-pointer hover:bg-muted/40" onClick={event => { if (canEdit) { editTrigger.current = event.currentTarget.querySelector("button"); setEdit(r); } }}>
                    <TableCell>{canEdit ? <Button variant="link" size="sm" className="h-auto min-h-11 max-w-full whitespace-normal p-0 text-left" aria-label={tr("inventory:replenishment.edit_item", { code: `${r.item?.code} — ${r.item?.name}` })} onClick={event => { event.stopPropagation(); editTrigger.current = event.currentTarget; setEdit(r); }}><span className="min-w-0 break-words"><span className="font-mono">{r.item?.code}</span> — {r.item?.name}</span></Button> : <span className="break-words"><span className="font-mono">{r.item?.code}</span> — {r.item?.name}</span>}</TableCell>
                    <TableCell>{r.warehouse ? r.warehouse.code : tr("inventory:replenishment.all")}</TableCell><TableCell>{r.method === "min_max" ? tr("inventory:replenishment.min_max") : tr("inventory:replenishment.reorder_point")}</TableCell>
                    <TableCell className="tabular-nums md:text-right">{fmt(r.reorder_point)}</TableCell><TableCell className="tabular-nums md:text-right">{fmt(r.safety_stock)}</TableCell>
                    <TableCell className="tabular-nums md:text-right">{fmt(r.method === "min_max" ? r.max_qty : r.order_qty)}</TableCell>
                    <TableCell className="tabular-nums md:text-right">{p ? fmt(p.available_on_hand) : "—"}</TableCell><TableCell className="tabular-nums md:text-right">
                      {p ? fmt(p.on_order) : "—"}{p && Number(p.on_order_production) > 0 && <p className="text-xs text-muted-foreground">{tr("inventory:replenishment.in_production", { qty: fmt(p.on_order_production) })}</p>}{p && Number(p.overdue_on_order) > 0 && <p className="text-xs text-destructive">{tr("inventory:replenishment.overdue", { qty: fmt(p.overdue_on_order) })}</p>}
                    </TableCell>
                    <TableCell className="tabular-nums md:text-right">{p ? fmt(p.reserved) : "—"}</TableCell><TableCell className="tabular-nums md:text-right font-medium">{p ? fmt(p.projected) : "—"}</TableCell>
                    <TableCell className="pl-3"><StatusBadge status={status[0]} label={status[1]} />
                      {p?.scope_conflict && <p className="mt-1 text-xs text-muted-foreground">{tr("inventory:replenishment.suspend_the_global_rule_or_the")}</p>}
                      {needed && p?.procurement_mode === "manufactured" && !p.scope_conflict && <p className="mt-1 text-xs text-muted-foreground">{tr("inventory:replenishment.to_be_handled_in_production_or")}</p>}</TableCell>
                    {canEdit && <TableCell onClick={(e) => e.stopPropagation()}><Button size="icon" variant="ghost"  aria-label={tr("inventory:replenishment.delete_the_rule")} onClick={event => { deleteTrigger.current = event.currentTarget; setDeleting(r); }}><Trash2 className="w-3 h-3" /></Button></TableCell>}
                  </TableRow>
                );
              })}
          </TableBody>
        </Table>
      </div>
      <RuleDialog row={edit} returnFocusRef={editTrigger} onClose={() => setEdit(undefined)} />
      {deleting && <RemoveConfirmation title={tr("inventory:replenishment.delete_the_replenishment_rule")} name={deleting.item?.name ?? deleting.item?.code ?? tr("inventory:replenishment.this_line")} pending={remove.isPending} returnFocusRef={deleteTrigger} onClose={() => setDeleting(null)} onConfirm={() => remove.mutate(deleting.id, { onSuccess: () => { deleteTrigger.current = heading.current; setDeleting(null); } })} />}
    </section>
  );
}

/* ─── Propositions ─── */
const PROPOSAL_STATUS: Record<string, [string, string]> = lazyValue(() => ({
  proposed: ["warning", tr("inventory:replenishment.proposed")], converted: ["success", tr("inventory:replenishment.converted")], dismissed: ["neutral", tr("inventory:replenishment.dismissed")],
}));

export function ReplenishmentProposalsPanel() {
  useTranslation("inventory");
  const queryClient = useQueryClient();
  const { data: tenantId } = useTenantId();
  const query = useReplenishmentProposals();
  const { data: rows = [], isLoading } = query;
  const canRun = useCanReplenish();
  const generate = useGenerateReplenishment();
  const convert = useConvertReplenishment();
  const dismiss = useDismissReplenishment();
  const [pricing, setPricing] = useState<any | null>(null);
  const priceTrigger = useRef<HTMLButtonElement>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [ecarter, setEcarter] = useState<any | null>(null);
  const [motif, setMotif] = useState("");
  const open = rows.filter((r) => r.status === "proposed" && r.price_amount != null);
  const openIds = new Set(open.map(r => r.id));
  const selectedIds = [...picked].filter(id => openIds.has(id));
  const dismissTrigger = useRef<HTMLElement | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <section aria-label={tr("inventory:replenishment.replenishment_proposals")} className="min-w-0 space-y-3">
      <h3 ref={heading} tabIndex={-1} className="text-base font-semibold">{tr("inventory:replenishment.replenishment_proposals")}</h3>
      {query.isError && <ReadError error={query.error} retry={() => void query.refetch()} />}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-xs text-muted-foreground">
          {tr("inventory:replenishment.conversion_creates_purchase_requisitions_by_supplier")}
        </p>
        {canRun && (
          <div className="flex min-w-0 max-w-full flex-wrap gap-2">
            <Button size="sm" className="h-auto min-h-11 max-w-full whitespace-normal gap-1.5" disabled={generate.isPending} onClick={() => { setPicked(new Set()); generate.mutate(); }}>
              {generate.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}{tr("inventory:replenishment.compute_needs")}
            </Button>
            <Button size="sm" variant="outline" className="h-auto min-h-11 max-w-full whitespace-normal" disabled={selectedIds.length === 0 || convert.isPending}
              onClick={() => convert.mutate(selectedIds, { onSuccess: () => setPicked(new Set()) })}>
              {tr("inventory:replenishment.convert_n", { n: selectedIds.length })}
            </Button>
          </div>
        )}
      </div>
      <div className="min-w-0 rounded-lg border border-border">
        <Table aria-label={tr("inventory:replenishment.replenishment_proposals")} mobileColumns={[...(canRun ? [{ label: tr("inventory:replenishment.selection"), kind: "selection" as const }] : []), ...proposalColumns, ...(canRun ? [actionColumn] : [])]} className={DENSE}>
          <TableHeader><TableRow className="bg-muted/30 text-muted-foreground">
            {canRun && <TableHead className="p-2 w-8">
              {canRun && open.length > 0 && (
                <input type="checkbox" aria-label={tr("inventory:replenishment.select_all")} checked={open.every((r) => picked.has(r.id))}
                  onChange={(e) => setPicked(e.target.checked ? new Set(open.map((r) => r.id)) : new Set())} />)}
            </TableHead>}
            <TableHead className="text-left">{tr("inventory:replenishment.item")}</TableHead><TableHead className="text-left">{tr("inventory:replenishment.warehouse")}</TableHead><TableHead className="text-left">{tr("inventory:replenishment.supplier")}</TableHead>
            <TableHead className="text-right">{tr("inventory:replenishment.projected")}</TableHead><TableHead className="text-right">{tr("inventory:replenishment.reorder_point")}</TableHead><TableHead className="text-right">{tr("inventory:replenishment.to_order")}</TableHead>
            <TableHead className="text-right">{tr("inventory:replenishment.price")}</TableHead><TableHead className="text-left pl-3">{tr("inventory:replenishment.need_and_arrival")}</TableHead><TableHead className="text-left">{tr("inventory:replenishment.status")}</TableHead>{canRun && <TableHead>{tr("inventory:replenishment.actions")}</TableHead>}
          </TableRow></TableHeader>
          <TableBody>
            {rows.length === 0 ? <TableRow><TableCell colSpan={canRun ? 11 : 9} className="text-center text-muted-foreground py-6">{isLoading ? tr("inventory:replenishment.loading") : query.isError ? tr("inventory:replenishment.loading_failed") : tr("inventory:replenishment.no_proposal_run_compute_needs")}</TableCell></TableRow>
              : rows.map((r) => {
                const [st, lbl] = PROPOSAL_STATUS[r.status] ?? ["neutral", r.status];
                const historicalPrice = r.status !== "proposed" && r.price_amount == null ? r.unit_price_text ?? r.unit_price : null;
                return (
                  <TableRow key={r.id} data-testid="replenishment-proposal-row" className="border-t border-border/50">
                    {canRun && <TableCell className={r.status === "proposed" && r.price_amount != null ? "p-2" : "max-md:hidden"}>{r.status === "proposed" && r.price_amount != null && (
                      <input type="checkbox" aria-label={tr("inventory:replenishment.pick_item", { code: r.item?.code })} checked={picked.has(r.id)} onChange={() => toggle(r.id)} />)}</TableCell>}
                    <TableCell><span className="font-mono text-muted-foreground mr-1">{r.item?.code}</span>{r.item?.name}</TableCell>
                    <TableCell>{r.warehouse?.code ?? tr("inventory:replenishment.not_assigned")}</TableCell><TableCell>{r.supplier?.name ?? <span className="text-muted-foreground">{tr("inventory:replenishment.to_choose")}</span>}</TableCell>
                    <TableCell className="tabular-nums md:text-right">{fmt(r.projected)}</TableCell><TableCell className="tabular-nums md:text-right">{fmt(r.reorder_point)}</TableCell>
                    <TableCell className="tabular-nums md:text-right font-medium">{fmt(r.quantity)} {r.item?.unit ?? ""}{r.entry_unit_code && <p className="text-xs font-normal text-muted-foreground">{fmt(r.entry_quantity)} {r.entry_unit_code}</p>}</TableCell>
                    <TableCell className="tabular-nums md:text-right">
                      {r.price_amount != null && <span>{exactFr(r.price_amount)} {r.currency}</span>}
                      {historicalPrice != null && <><span>{exactFr(historicalPrice)} {r.currency}</span><p className="text-xs text-muted-foreground">{tr("inventory:replenishment.historical_price")}</p></>}
                      {r.price_amount == null && historicalPrice == null && (r.status === "proposed"
                        ? <span className="text-destructive">{tr("inventory:replenishment.price_to_confirm")}</span> : "—")}
                      {r.offered_price_amount != null && <p className="text-xs text-muted-foreground">{tr("inventory:replenishment.supplier_offer")} <span>{exactFr(r.offered_price_amount)} {r.offered_currency}</span></p>}
                      {r.price_source === "manual" && <p className="text-xs text-muted-foreground">{tr("inventory:replenishment.manual_estimate")}</p>}
                    </TableCell>
                    <TableCell className="pl-3 tabular-nums">
                      {formatDate(r.required_date ?? r.needed_by)}
                      {r.expected_date && <p className="text-xs">{tr("inventory:replenishment.arrival", { date: formatDate(r.expected_date) })}</p>}
                      {r.required_date && r.expected_date > r.required_date && <p className="text-xs text-destructive">{tr("inventory:replenishment.after_the_need_date")}</p>}
                    </TableCell>
                    <TableCell><StatusBadge status={st} label={r.requisition?.pr_number ? `${lbl} · ${r.requisition.pr_number}` : lbl} /></TableCell>
                    {canRun && <TableCell className={r.status === "proposed" ? undefined : "max-md:hidden"}>{r.status === "proposed" && (
                      <div className="flex flex-wrap gap-1">
                        <Button size="sm" variant="outline" onClick={event => { priceTrigger.current = event.currentTarget; setPricing(r); }}>
                          {r.price_amount == null ? tr("inventory:replenishment.confirm_a_price") : tr("inventory:replenishment.change_the_price")}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={event => { dismissTrigger.current = event.currentTarget; setEcarter(r); setMotif(""); }}>{tr("inventory:replenishment.dismiss")}</Button>
                      </div>)}</TableCell>}
                  </TableRow>
                );
              })}
          </TableBody>
        </Table>
      </div>
      {pricing && <ProposalPriceDialog row={pricing} onClose={() => setPricing(null)} returnFocusRef={priceTrigger} />}
      {ecarter && (
        <Dialog open onOpenChange={(o) => { if (!o) setEcarter(null); }}>
          <DialogContent className="max-w-md" returnFocusRef={dismissTrigger}>
            <DialogHeader><DialogTitle>{tr("inventory:replenishment.dismiss_title", { code: ecarter.item?.code })}</DialogTitle><DialogDescription>{tr("inventory:replenishment.the_reason_is_kept_with_the")}</DialogDescription></DialogHeader>
            <div className="space-y-1.5"><Label className="text-xs" htmlFor="dismiss-reason">{tr("inventory:replenishment.reason_required")}</Label>
              <Input id="dismiss-reason" className={field} value={motif} onChange={(e) => setMotif(e.target.value)} /></div>
            <DialogFooter>
              <Button variant="outline" size="sm" onClick={() => setEcarter(null)}>{tr("inventory:replenishment.cancel")}</Button>
              <Button size="sm" disabled={!motif.trim() || dismiss.isPending}
                onClick={() => dismiss.mutate({ id: ecarter.id, reason: motif.trim() }, { onSuccess: () => {
                  // Le rejet est confirmé : ne pas attendre un refetch pour retirer cette proposition des choix.
                  queryClient.setQueriesData<any[]>({ queryKey: ["replenishment-proposals", tenantId] }, cached => cached?.map(row => row.id === ecarter.id ? { ...row, status: "dismissed" } : row));
                  setPicked(current => { const next = new Set(current); next.delete(ecarter.id); return next; });
                  dismissTrigger.current = heading.current; setEcarter(null);
                } })}>{tr("inventory:replenishment.dismiss")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}

function ProposalPriceDialog({ row, onClose, returnFocusRef }: { row: any; onClose: () => void; returnFocusRef: RefObject<HTMLButtonElement | null> }) {
  useTranslation("inventory");
  const company = useTenantInfo();
  const currency = company.data?.currency;
  const [value, setValue] = useState(row.price_amount ?? "");
  const save = useResolveReplenishmentPrice();
  const amount = decimalPrice(value);
  const valid = /^[0-9]{1,14}([.][0-9]{1,4})?$/.test(amount);
  return (
    <Dialog open onOpenChange={open => { if (!open && !save.isPending) onClose(); }}>
      <DialogContent className="max-w-md" returnFocusRef={returnFocusRef}>
        <DialogHeader>
          <DialogTitle>{tr("inventory:replenishment.confirm_estimate", { code: row.item?.code })}</DialogTitle>
          <DialogDescription>{tr("inventory:replenishment.enter_the_estimated_unit_price_in")}</DialogDescription>
        </DialogHeader>
        {!currency && <p role="status">{company.isLoading ? tr("inventory:replenishment.loading_the_currency") : tr("inventory:replenishment.company_currency_unavailable")}</p>}
        <div className="space-y-1.5">
          <Label htmlFor="proposal-price">{currency ? tr("inventory:replenishment.unit_price_in", { currency }) : tr("inventory:replenishment.unit_price")}</Label>
          <Input id="proposal-price" className={field} value={value} inputMode="decimal" onChange={event => setValue(event.target.value)} />
          {value && !valid && <p role="alert" className="text-xs text-destructive">{tr("inventory:replenishment.enter_an_amount_of_zero_or")}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={save.isPending} onClick={onClose}>{tr("inventory:replenishment.cancel")}</Button>
          <Button disabled={!currency || !valid || save.isPending} onClick={() => {
            if (currency) save.mutate({ id: row.id, amount, currency }, { onSuccess: onClose });
          }}>{tr("inventory:replenishment.save_the_price")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
