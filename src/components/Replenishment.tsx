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
import { useItems, useWarehouses } from "@/hooks/use-inventory-data";
import { useSuppliers } from "@/hooks/use-ap-data";
import { useMyAccess } from "@/hooks/use-my-access";
import {
  useConvertReplenishment, useDeleteReplenishmentRule, useDeleteSupplierItem, useDismissReplenishment, useGenerateReplenishment,
  useReplenishmentProposals, useReplenishmentRules, useResolveReplenishmentPrice, useSaveReplenishmentRule, useSaveSupplierItem, useStockProjection, useSupplierItems,
} from "@/hooks/use-replenishment";
import { decimalPrice } from "@/lib/document-item-price";
import { formatDecimalText } from "@/lib/locale-format";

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
const fmt = (n: number) => Number(n ?? 0).toLocaleString("fr-FR", { maximumFractionDigits: 12 });
const num = (s: string) => Number(String(s ?? "").replace(",", ".")) || 0;
const field = "h-11 min-w-0 w-full text-base sm:h-9 sm:text-sm";
const sel = field + " rounded-md border border-input bg-background px-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const catalogColumns: MobileTableColumn[] = [{ label: "Fournisseur", wide: true }, { label: "Article", kind: "primary" }, { label: "Référence fournisseur", wide: true }, { label: "Prix" }, { label: "Délai" }, { label: "Minimum" }, { label: "Multiple" }, { label: "Préféré" }];
const ruleColumns: MobileTableColumn[] = [{ label: "Article", kind: "primary" }, { label: "Dépôt", wide: true }, { label: "Méthode", wide: true }, { label: "Point de commande" }, { label: "Sécurité" }, { label: "Qté / max" }, { label: "Disponible" }, { label: "Commandé" }, { label: "Réservé" }, { label: "Prévisionnel" }, { label: "État", wide: true }];
const proposalColumns: MobileTableColumn[] = [{ label: "Article", kind: "primary" }, { label: "Dépôt", wide: true }, { label: "Fournisseur", wide: true }, { label: "Prévisionnel" }, { label: "Point de commande" }, { label: "À commander" }, { label: "Prix" }, { label: "Besoin et arrivée", wide: true }, { label: "État", wide: true }];
const actionColumn: MobileTableColumn = { label: "Actions", kind: "actions" };
function ReadError({ error, retry }: { error: unknown; retry: () => void }) {
  return <Alert variant="destructive"><AlertDescription className="flex flex-col gap-2 break-words flex-wrap"><p>{String((error as { message?: string })?.message ?? "Lecture indisponible.")}</p><Button size="sm" variant="outline" className="h-auto min-h-11 max-w-full whitespace-normal" onClick={retry}>Réessayer le chargement</Button></AlertDescription></Alert>;
}
function RemoveConfirmation({ title, name, pending, onClose, onConfirm, returnFocusRef }: { title: string; name: string; pending: boolean; onClose: () => void; onConfirm: () => void; returnFocusRef: RefObject<HTMLElement | null> }) {
  return <AlertDialog open onOpenChange={open => { if (!open && !pending) onClose(); }}><AlertDialogContent onCloseAutoFocus={event => { if (returnFocusRef.current?.isConnected) { event.preventDefault(); returnFocusRef.current.focus({ preventScroll: true }); } }}>
    <AlertDialogHeader><AlertDialogTitle>{title}</AlertDialogTitle><AlertDialogDescription className="break-words">Confirmez la suppression de {name}.</AlertDialogDescription></AlertDialogHeader>
    <AlertDialogFooter><AlertDialogCancel disabled={pending}>Annuler</AlertDialogCancel><AlertDialogAction disabled={pending} onClick={event => { event.preventDefault(); onConfirm(); }}>Supprimer</AlertDialogAction></AlertDialogFooter>
  </AlertDialogContent></AlertDialog>;
}

function useCanReplenish() {
  const { data: access } = useMyAccess();
  return (access?.permissions ?? []).includes("procurement.replenish");
}

/* ─── Catalogue fournisseur ─── */
function SupplierItemDialog({ row, onClose, returnFocusRef }: { row: any | null | undefined; onClose: () => void; returnFocusRef: RefObject<HTMLElement | null> }) {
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
      unit_price: unconfirmedPrice ? "" : String(row?.unit_price_text ?? row?.unit_price ?? ""), currency: row?.currency ?? "", lead_time_days: String(row?.lead_time_days ?? ""),
      min_order_qty: String(row?.min_order_qty_text ?? row?.min_order_qty ?? ""), order_multiple: String(row?.order_multiple_text ?? row?.order_multiple ?? ""), is_preferred: row?.is_preferred ?? false,
    });
  }
  if (row === undefined) return null;
  const close = () => { setLoaded(null); onClose(); };
  const s = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const currency = String(f.currency || company.data?.currency || "").toUpperCase();
  const price = decimalPrice(String(f.unit_price ?? ""));
  const quantityText = (key: string) => String(f[key] ?? "").trim().replace(",", ".") || "0";
  const minimum = quantityText("min_order_qty");
  const multiple = quantityText("order_multiple");
  const lead = String(f.lead_time_days ?? "").trim() || "0";
  const positiveDecimal = /^\d+(?:\.\d+)?$/;
  const priceFields = unconfirmedPrice
    ? (price ? { unit_price: price, price_needs_confirmation: false } : {})
    : { unit_price: price || null };
  const error = !f.supplier_id ? "Choisissez le fournisseur." : !f.item_id ? "Choisissez l'article."
    : !/^[A-Z]{3}$/.test(currency) ? "Indiquez une devise sur trois lettres."
    : !positiveDecimal.test(minimum) ? "Minimum de commande : saisissez un nombre positif ou nul."
    : !positiveDecimal.test(multiple) ? "Multiple de commande : saisissez un nombre positif ou nul."
    : !/^\d+$/.test(lead) || Number(lead) > 2147483647 ? "Délai : saisissez un nombre entier de jours positif ou nul."
    : f.unit_price && !/^[0-9]{1,14}([.][0-9]{1,4})?$/.test(price) ? "Le prix doit être positif ou nul, avec au plus quatre décimales." : null;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) close(); }}>
      <DialogContent className="max-w-xl" returnFocusRef={returnFocusRef}>
        <DialogHeader>
          <DialogTitle>{row ? "Ligne de catalogue fournisseur" : "Nouvelle ligne de catalogue"}</DialogTitle>
          <DialogDescription className="text-xs">Prix, délai, minimum et multiple de commande servent au calcul des propositions ; un seul fournisseur préféré par article.</DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="si-supplier">Fournisseur</Label>
            <select id="si-supplier" className={sel} value={String(f.supplier_id)} onChange={s("supplier_id")} disabled={!!row}>
              <option value="">Choisir…</option>{suppliers.map((x: any) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="si-item">Article</Label>
            <select id="si-item" className={sel} value={String(f.item_id)} onChange={s("item_id")} disabled={!!row}>
              <option value="">Choisir…</option>{items.map((x: any) => <option key={x.id} value={x.id}>{x.code} — {x.name}</option>)}
            </select></div>
          {([["supplier_ref", "Référence fournisseur"], ["unit_price", "Prix unitaire"], ["currency", "Devise"], ["lead_time_days", "Délai (jours)"],
            ["min_order_qty", "Minimum de commande"], ["order_multiple", "Multiple de commande"]] as const).map(([k, l]) => (
            <div key={k} className="space-y-1.5"><Label className="text-xs" htmlFor={`si-${k}`}>{l}</Label>
              <Input id={`si-${k}`} className={field} value={k === "currency" ? currency : String(f[k] ?? "")} onChange={s(k)} /></div>
          ))}
          <label className="col-span-1 flex min-h-11 items-center gap-3 text-sm sm:col-span-2">
            <input type="checkbox" className="size-5 shrink-0 accent-primary" checked={!!f.is_preferred} onChange={(e) => setF({ ...f, is_preferred: e.target.checked })} />Fournisseur préféré pour cet article
          </label>
        </div>
        {unconfirmedPrice && <p className="text-sm text-muted-foreground">L’ancien prix de {exactFr(row.unit_price_text ?? row.unit_price)} {row.currency} reste à confirmer. Saisissez le prix convenu, y compris zéro si l’article est gratuit.</p>}
        {error && (f.supplier_id || f.item_id) && <p className="text-xs text-destructive" role="alert">{error}</p>}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={close}>Annuler</Button>
          <Button size="sm" disabled={!!error || save.isPending} onClick={() => save.mutate({
            ...(row ? { id: row.id } : { supplier_id: f.supplier_id, item_id: f.item_id }),
            supplier_ref: String(f.supplier_ref || "") || null, ...priceFields, currency,
            lead_time_days: Number(lead), min_order_qty: minimum,
            order_multiple: multiple, is_preferred: !!f.is_preferred,
          }, { onSuccess: close })}>Enregistrer</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SupplierCatalogPanel() {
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
    <section aria-label="Catalogue fournisseurs" className="min-w-0 space-y-3">
      <h3 ref={heading} tabIndex={-1} className="text-base font-semibold">Catalogue fournisseurs</h3>
      {query.isError && <ReadError error={query.error} retry={() => void query.refetch()} />}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-xs text-muted-foreground">Fiches d'achat : quel fournisseur livre quel article, à quel prix, en combien de jours.</p>
        <div className="flex min-w-0 max-w-full flex-wrap gap-2">
          {canEdit && <Button size="sm" className="h-auto min-h-11 max-w-full whitespace-normal gap-1.5" onClick={event => { editTrigger.current = event.currentTarget; setEdit(null); }}><Plus className="w-3.5 h-3.5" />Nouvelle ligne de catalogue</Button>}
          <ExportMenu size="sm" variant="outline" aria-label="Exporter le catalogue fournisseurs" data-testid="btn-export-csv" disabled={query.isPending || query.isError || !rows.length} className="px-2 text-xs" onPick={(f) => exportTable(f, rows.map((r) => ({
            fournisseur: r.supplier?.name, article: `${r.item?.code} ${r.item?.name}`, reference: r.supplier_ref ?? "", prix: r.price_needs_confirmation || (r.unit_price_text ?? r.unit_price) == null ? "" : Number(r.unit_price_text ?? r.unit_price),
            devise: r.currency, delai: r.lead_time_days, minimum: Number(r.min_order_qty), multiple: Number(r.order_multiple), prefere: r.is_preferred ? "oui" : "",
          })), [{ key: "fournisseur", header: "Fournisseur" }, { key: "article", header: "Article" }, { key: "reference", header: "Réf. fournisseur" },
            { key: "prix", header: "Prix" }, { key: "devise", header: "Devise" }, { key: "delai", header: "Délai (j)" }, { key: "minimum", header: "Minimum" },
            { key: "multiple", header: "Multiple" }, { key: "prefere", header: "Préféré" }], "catalogue-fournisseurs")}>Exporter</ExportMenu>
        </div>
      </div>
      <div className="min-w-0 rounded-lg border border-border">
        <Table aria-label="Catalogue fournisseurs" mobileColumns={[...catalogColumns, ...(canEdit ? [actionColumn] : [])]} className="text-sm">
          <TableHeader><TableRow className="bg-muted/30 text-muted-foreground">
            <TableHead className="text-left p-2">Fournisseur</TableHead><TableHead className="text-left">Article</TableHead><TableHead className="text-left">Réf.</TableHead><TableHead className="text-right">Prix</TableHead>
            <TableHead className="text-right">Délai</TableHead><TableHead className="text-right">Minimum</TableHead><TableHead className="text-right">Multiple</TableHead><TableHead className="text-left pl-3">Préféré</TableHead>{canEdit && <TableHead>Actions</TableHead>}
          </TableRow></TableHeader>
          <TableBody>
            {rows.length === 0 ? <TableRow><TableCell colSpan={canEdit ? 9 : 8} className="text-center text-muted-foreground py-6">{isLoading ? "Chargement…" : query.isError ? "Chargement indisponible." : "Aucune ligne de catalogue."}</TableCell></TableRow>
              : rows.map((r) => (
                <TableRow key={r.id} data-testid="supplier-item-row" className="border-t border-border/50 cursor-pointer hover:bg-muted/40" onClick={event => { if (canEdit) { editTrigger.current = event.currentTarget.querySelector("button"); setEdit(r); } }}>
                  <TableCell>{r.supplier?.name}</TableCell><TableCell>{canEdit ? <Button variant="link" size="sm" className="h-auto min-h-11 max-w-full whitespace-normal p-0 text-left" aria-label={`Modifier ${r.item?.code}`} onClick={event => { event.stopPropagation(); editTrigger.current = event.currentTarget; setEdit(r); }}><span className="min-w-0 break-words"><span className="font-mono">{r.item?.code}</span> — {r.item?.name}</span></Button> : <span className="break-words"><span className="font-mono">{r.item?.code}</span> — {r.item?.name}</span>}</TableCell>
                  <TableCell>{r.supplier_ref || "—"}</TableCell><TableCell className="tabular-nums md:text-right">{r.unit_price_text != null ? exactFr(r.unit_price_text) : "—"} {r.unit_price_text != null && r.currency}
                    {r.price_needs_confirmation && <p className="text-xs text-muted-foreground">Prix historique à confirmer</p>}
                  </TableCell>
                  <TableCell className="tabular-nums md:text-right">{r.lead_time_days} j</TableCell><TableCell className="tabular-nums md:text-right">{exactFr(r.min_order_qty_text ?? r.min_order_qty)}</TableCell>
                  <TableCell className="tabular-nums md:text-right">{exactFr(r.order_multiple_text ?? r.order_multiple)}</TableCell>
                  <TableCell className="pl-3">{r.is_preferred ? <StatusBadge status="success" label="Préféré" /> : ""}</TableCell>
                  {canEdit && <TableCell onClick={(e) => e.stopPropagation()}><Button size="icon" variant="ghost"  aria-label="Supprimer la ligne" onClick={event => { deleteTrigger.current = event.currentTarget; setDeleting(r); }}><Trash2 className="w-3 h-3" /></Button></TableCell>}
                </TableRow>
              ))}
          </TableBody>
        </Table>
      </div>
      <SupplierItemDialog row={edit} returnFocusRef={editTrigger} onClose={() => setEdit(undefined)} />
      {deleting && <RemoveConfirmation title="Supprimer la ligne de catalogue" name={deleting.item?.name ?? deleting.item?.code ?? "cette ligne"} pending={remove.isPending} returnFocusRef={deleteTrigger} onClose={() => setDeleting(null)} onConfirm={() => remove.mutate(deleting.id, { onSuccess: () => { deleteTrigger.current = heading.current; setDeleting(null); } })} />}
    </section>
  );
}

/* ─── Règles par article × dépôt ─── */
function RuleDialog({ row, onClose, returnFocusRef }: { row: any | null | undefined; onClose: () => void; returnFocusRef: RefObject<HTMLElement | null> }) {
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
          <DialogTitle>{row ? "Règle de réapprovisionnement" : "Nouvelle règle de réapprovisionnement"}</DialogTitle>
          <DialogDescription className="text-xs">
            Une proposition naît quand le stock prévisionnel (en stock + commandé − réservé client) atteint le point de commande.
            Le stock de sécurité reste sous le point de commande.
          </DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="rule-item">Article</Label>
            <select id="rule-item" className={sel} value={f.item_id} onChange={s("item_id")} disabled={!!row}>
              <option value="">Choisir…</option>{items.filter((i: any) => (i.item_type ?? "stock") === "stock").map((x: any) => <option key={x.id} value={x.id}>{x.code} — {x.name}</option>)}
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="rule-warehouse">Dépôt</Label>
            <select id="rule-warehouse" className={sel} value={f.warehouse_id} onChange={s("warehouse_id")} disabled={!!row}>
              <option value="">Tous les dépôts (stock total)</option>{warehouses.filter(w => w.id === row?.warehouse_id || (w.status === "active" && w.purpose === "stock"))
                .map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
            </select></div>
          <div className="col-span-1 sm:col-span-2 space-y-1.5"><Label className="text-xs" htmlFor="rule-method">Méthode</Label>
            <select id="rule-method" className={sel} value={method} onChange={s("method")}>
              {Object.entries(METHOD_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select></div>
          {([["reorder_point", "Point de commande"], ["safety_stock", "Stock de sécurité"],
            method === "min_max" ? ["max_qty", "Stock maximum"] : ["order_qty", "Quantité à commander"]] as const).map(([k, l]) => (
            <div key={k} className="space-y-1.5"><Label className="text-xs" htmlFor={`rule-${k}`}>{l}</Label>
              <Input id={`rule-${k}`} className={field + " text-right"} inputMode="decimal" value={f[k] ?? ""} onChange={s(k)} /></div>
          ))}
          {row && (
            <div className="space-y-1.5"><Label className="text-xs" htmlFor="rule-active">Statut</Label>
              <select id="rule-active" className={sel} value={f.active} onChange={s("active")}><option value="true">Actif</option><option value="false">Suspendue</option></select></div>
          )}
        </div>
        {error && f.item_id && <p className="text-xs text-destructive" role="alert">{error}</p>}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={close}>Annuler</Button>
          <Button size="sm" disabled={!!error || save.isPending} onClick={() => save.mutate({
            ...(row ? { id: row.id, active: f.active === "true" } : { item_id: f.item_id, warehouse_id: f.warehouse_id || null }),
            method, reorder_point: v.reorderPoint, safety_stock: v.safetyStock,
            order_qty: method === "reorder_point" ? v.orderQty : 0, max_qty: method === "min_max" ? v.maxQty : 0,
          }, { onSuccess: close })}>Enregistrer</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ReplenishmentRulesPanel() {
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
    <section aria-label="Règles de réapprovisionnement" className="min-w-0 space-y-3">
      <h3 ref={heading} tabIndex={-1} className="text-base font-semibold">Règles de réapprovisionnement</h3>
      {stockProjection.isError && <ReadError error={stockProjection.error} retry={() => void stockProjection.refetch()} />}
      {query.isError && <ReadError error={query.error} retry={() => void query.refetch()} />}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-xs text-muted-foreground">Prévisionnel = stock disponible + achats ouverts + fabrication lancée − réservations (ventes, maintenance, fabrication).</p>
        {canEdit && <Button size="sm" className="h-auto min-h-11 max-w-full whitespace-normal gap-1.5" onClick={event => { editTrigger.current = event.currentTarget; setEdit(null); }}><Plus className="w-3.5 h-3.5" />Nouvelle règle</Button>}
      </div>
      <div className="min-w-0 rounded-lg border border-border">
        <Table aria-label="Règles de réapprovisionnement" mobileColumns={[...ruleColumns, ...(canEdit ? [actionColumn] : [])]} className="text-sm">
          <TableHeader><TableRow className="bg-muted/30 text-muted-foreground">
            <TableHead className="text-left p-2">Article</TableHead><TableHead className="text-left">Dépôt</TableHead><TableHead className="text-left">Méthode</TableHead>
            <TableHead className="text-right">Point de commande</TableHead><TableHead className="text-right">Sécurité</TableHead><TableHead className="text-right">Qté / max</TableHead>
            <TableHead className="text-right">Disponible</TableHead><TableHead className="text-right">Commandé</TableHead><TableHead className="text-right">Réservé</TableHead><TableHead className="text-right">Prévisionnel</TableHead><TableHead className="pl-3 text-left">État</TableHead>{canEdit && <TableHead>Actions</TableHead>}
          </TableRow></TableHeader>
          <TableBody>
            {rules.length === 0 ? <TableRow><TableCell colSpan={canEdit ? 12 : 11} className="text-center text-muted-foreground py-6">{isLoading ? "Chargement…" : query.isError ? "Chargement indisponible." : "Aucune règle : aucun article n'est suivi."}</TableCell></TableRow>
              : rules.map((r) => {
                const p = stockProjection.isSuccess ? proj.get(r.id) : undefined;
                const needed = p && Number(p.projected) <= Number(r.reorder_point);
                const status = !r.active ? ["neutral", "Suspendue"]
                  : !p ? ["neutral", "Prévision indisponible"]
                  : p.scope_conflict ? ["error", "Conflit de portée"]
                  : !p.available_scope ? ["neutral", "Dépôt indisponible"]
                  : p.item_status === "inactive" ? ["neutral", "Article inactif"]
                  : needed && p.procurement_mode === "manufactured" ? ["warning", "Besoin de production"]
                  : needed ? ["warning", "À commander"] : ["success", "Couvert"];
                return (
                  <TableRow key={r.id} data-testid="replenishment-rule-row" className="border-t border-border/50 cursor-pointer hover:bg-muted/40" onClick={event => { if (canEdit) { editTrigger.current = event.currentTarget.querySelector("button"); setEdit(r); } }}>
                    <TableCell>{canEdit ? <Button variant="link" size="sm" className="h-auto min-h-11 max-w-full whitespace-normal p-0 text-left" aria-label={`Modifier ${r.item?.code}`} onClick={event => { event.stopPropagation(); editTrigger.current = event.currentTarget; setEdit(r); }}><span className="min-w-0 break-words"><span className="font-mono">{r.item?.code}</span> — {r.item?.name}</span></Button> : <span className="break-words"><span className="font-mono">{r.item?.code}</span> — {r.item?.name}</span>}</TableCell>
                    <TableCell>{r.warehouse ? r.warehouse.code : "Tous"}</TableCell><TableCell>{r.method === "min_max" ? "Min / max" : "Point de commande"}</TableCell>
                    <TableCell className="tabular-nums md:text-right">{fmt(r.reorder_point)}</TableCell><TableCell className="tabular-nums md:text-right">{fmt(r.safety_stock)}</TableCell>
                    <TableCell className="tabular-nums md:text-right">{fmt(r.method === "min_max" ? r.max_qty : r.order_qty)}</TableCell>
                    <TableCell className="tabular-nums md:text-right">{p ? fmt(p.available_on_hand) : "—"}</TableCell><TableCell className="tabular-nums md:text-right">
                      {p ? fmt(p.on_order) : "—"}{p && Number(p.on_order_production) > 0 && <p className="text-xs text-muted-foreground">dont {fmt(p.on_order_production)} en fabrication</p>}{p && Number(p.overdue_on_order) > 0 && <p className="text-xs text-destructive">{fmt(p.overdue_on_order)} en retard</p>}
                    </TableCell>
                    <TableCell className="tabular-nums md:text-right">{p ? fmt(p.reserved) : "—"}</TableCell><TableCell className="tabular-nums md:text-right font-medium">{p ? fmt(p.projected) : "—"}</TableCell>
                    <TableCell className="pl-3"><StatusBadge status={status[0]} label={status[1]} />
                      {p?.scope_conflict && <p className="mt-1 text-xs text-muted-foreground">Suspendez la règle globale ou les règles par dépôt.</p>}
                      {needed && p?.procurement_mode === "manufactured" && !p.scope_conflict && <p className="mt-1 text-xs text-muted-foreground">À traiter en production ou via un mode mixte explicite.</p>}</TableCell>
                    {canEdit && <TableCell onClick={(e) => e.stopPropagation()}><Button size="icon" variant="ghost"  aria-label="Supprimer la règle" onClick={event => { deleteTrigger.current = event.currentTarget; setDeleting(r); }}><Trash2 className="w-3 h-3" /></Button></TableCell>}
                  </TableRow>
                );
              })}
          </TableBody>
        </Table>
      </div>
      <RuleDialog row={edit} returnFocusRef={editTrigger} onClose={() => setEdit(undefined)} />
      {deleting && <RemoveConfirmation title="Supprimer la règle de réapprovisionnement" name={deleting.item?.name ?? deleting.item?.code ?? "cette ligne"} pending={remove.isPending} returnFocusRef={deleteTrigger} onClose={() => setDeleting(null)} onConfirm={() => remove.mutate(deleting.id, { onSuccess: () => { deleteTrigger.current = heading.current; setDeleting(null); } })} />}
    </section>
  );
}

/* ─── Propositions ─── */
const PROPOSAL_STATUS: Record<string, [string, string]> = {
  proposed: ["warning", "Proposée"], converted: ["success", "Convertie"], dismissed: ["neutral", "Écartée"],
};

export function ReplenishmentProposalsPanel() {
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
    <section aria-label="Propositions de réapprovisionnement" className="min-w-0 space-y-3">
      <h3 ref={heading} tabIndex={-1} className="text-base font-semibold">Propositions de réapprovisionnement</h3>
      {query.isError && <ReadError error={query.error} retry={() => void query.refetch()} />}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-xs text-muted-foreground">
          La conversion crée des demandes d’achat par fournisseur, dépôt et date de besoin. Si le besoin a changé, utilisez « Calculer les besoins » puis sélectionnez la nouvelle proposition.
        </p>
        {canRun && (
          <div className="flex min-w-0 max-w-full flex-wrap gap-2">
            <Button size="sm" className="h-auto min-h-11 max-w-full whitespace-normal gap-1.5" disabled={generate.isPending} onClick={() => { setPicked(new Set()); generate.mutate(); }}>
              {generate.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}Calculer les besoins
            </Button>
            <Button size="sm" variant="outline" className="h-auto min-h-11 max-w-full whitespace-normal" disabled={selectedIds.length === 0 || convert.isPending}
              onClick={() => convert.mutate(selectedIds, { onSuccess: () => setPicked(new Set()) })}>
              Convertir en demandes d'achat ({selectedIds.length})
            </Button>
          </div>
        )}
      </div>
      <div className="min-w-0 rounded-lg border border-border">
        <Table aria-label="Propositions de réapprovisionnement" mobileColumns={[...(canRun ? [{ label: "Sélection", kind: "selection" as const }] : []), ...proposalColumns, ...(canRun ? [actionColumn] : [])]} className="text-sm">
          <TableHeader><TableRow className="bg-muted/30 text-muted-foreground">
            {canRun && <TableHead className="p-2 w-8">
              {canRun && open.length > 0 && (
                <input type="checkbox" aria-label="Tout sélectionner" checked={open.every((r) => picked.has(r.id))}
                  onChange={(e) => setPicked(e.target.checked ? new Set(open.map((r) => r.id)) : new Set())} />)}
            </TableHead>}
            <TableHead className="text-left">Article</TableHead><TableHead className="text-left">Dépôt</TableHead><TableHead className="text-left">Fournisseur</TableHead>
            <TableHead className="text-right">Prévisionnel</TableHead><TableHead className="text-right">Point de commande</TableHead><TableHead className="text-right">À commander</TableHead>
            <TableHead className="text-right">Prix</TableHead><TableHead className="text-left pl-3">Besoin et arrivée</TableHead><TableHead className="text-left">État</TableHead>{canRun && <TableHead>Actions</TableHead>}
          </TableRow></TableHeader>
          <TableBody>
            {rows.length === 0 ? <TableRow><TableCell colSpan={canRun ? 11 : 9} className="text-center text-muted-foreground py-6">{isLoading ? "Chargement…" : query.isError ? "Chargement indisponible." : "Aucune proposition : lancer « Calculer les besoins »."}</TableCell></TableRow>
              : rows.map((r) => {
                const [st, lbl] = PROPOSAL_STATUS[r.status] ?? ["neutral", r.status];
                const historicalPrice = r.status !== "proposed" && r.price_amount == null ? r.unit_price_text ?? r.unit_price : null;
                return (
                  <TableRow key={r.id} data-testid="replenishment-proposal-row" className="border-t border-border/50">
                    {canRun && <TableCell className={r.status === "proposed" && r.price_amount != null ? "p-2" : "max-md:hidden"}>{r.status === "proposed" && r.price_amount != null && (
                      <input type="checkbox" aria-label={`Sélectionner ${r.item?.code}`} checked={picked.has(r.id)} onChange={() => toggle(r.id)} />)}</TableCell>}
                    <TableCell><span className="font-mono text-muted-foreground mr-1">{r.item?.code}</span>{r.item?.name}</TableCell>
                    <TableCell>{r.warehouse?.code ?? "Non affecté"}</TableCell><TableCell>{r.supplier?.name ?? <span className="text-muted-foreground">à choisir</span>}</TableCell>
                    <TableCell className="tabular-nums md:text-right">{fmt(r.projected)}</TableCell><TableCell className="tabular-nums md:text-right">{fmt(r.reorder_point)}</TableCell>
                    <TableCell className="tabular-nums md:text-right font-medium">{fmt(r.quantity)} {r.item?.unit ?? ""}</TableCell>
                    <TableCell className="tabular-nums md:text-right">
                      {r.price_amount != null && <span>{exactFr(r.price_amount)} {r.currency}</span>}
                      {historicalPrice != null && <><span>{exactFr(historicalPrice)} {r.currency}</span><p className="text-xs text-muted-foreground">Prix historique</p></>}
                      {r.price_amount == null && historicalPrice == null && (r.status === "proposed"
                        ? <span className="text-destructive">Prix à confirmer</span> : "—")}
                      {r.offered_price_amount != null && <p className="text-xs text-muted-foreground">Offre fournisseur <span>{exactFr(r.offered_price_amount)} {r.offered_currency}</span></p>}
                      {r.price_source === "manual" && <p className="text-xs text-muted-foreground">Estimation manuelle</p>}
                    </TableCell>
                    <TableCell className="pl-3 tabular-nums">
                      {r.required_date ?? r.needed_by ?? "—"}
                      {r.expected_date && <p className="text-xs">Arrivée prévue {r.expected_date}</p>}
                      {r.required_date && r.expected_date > r.required_date && <p className="text-xs text-destructive">Après le besoin</p>}
                    </TableCell>
                    <TableCell><StatusBadge status={st} label={r.requisition?.pr_number ? `${lbl} · ${r.requisition.pr_number}` : lbl} /></TableCell>
                    {canRun && <TableCell className={r.status === "proposed" ? undefined : "max-md:hidden"}>{r.status === "proposed" && (
                      <div className="flex flex-wrap gap-1">
                        <Button size="sm" variant="outline" onClick={event => { priceTrigger.current = event.currentTarget; setPricing(r); }}>
                          {r.price_amount == null ? "Confirmer un prix" : "Modifier le prix"}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={event => { dismissTrigger.current = event.currentTarget; setEcarter(r); setMotif(""); }}>Écarter</Button>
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
            <DialogHeader><DialogTitle>Écarter la proposition {ecarter.item?.code}</DialogTitle><DialogDescription>Le motif est conservé avec la proposition.</DialogDescription></DialogHeader>
            <div className="space-y-1.5"><Label className="text-xs" htmlFor="dismiss-reason">Motif (obligatoire)</Label>
              <Input id="dismiss-reason" className={field} value={motif} onChange={(e) => setMotif(e.target.value)} /></div>
            <DialogFooter>
              <Button variant="outline" size="sm" onClick={() => setEcarter(null)}>Annuler</Button>
              <Button size="sm" disabled={!motif.trim() || dismiss.isPending}
                onClick={() => dismiss.mutate({ id: ecarter.id, reason: motif.trim() }, { onSuccess: () => {
                  // Le rejet est confirmé : ne pas attendre un refetch pour retirer cette proposition des choix.
                  queryClient.setQueriesData<any[]>({ queryKey: ["replenishment-proposals", tenantId] }, cached => cached?.map(row => row.id === ecarter.id ? { ...row, status: "dismissed" } : row));
                  setPicked(current => { const next = new Set(current); next.delete(ecarter.id); return next; });
                  dismissTrigger.current = heading.current; setEcarter(null);
                } })}>Écarter</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}

function ProposalPriceDialog({ row, onClose, returnFocusRef }: { row: any; onClose: () => void; returnFocusRef: RefObject<HTMLButtonElement | null> }) {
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
          <DialogTitle>Confirmer l’estimation de {row.item?.code}</DialogTitle>
          <DialogDescription>Saisissez le prix unitaire estimé dans la devise de la société. Un montant de zéro peut être confirmé.</DialogDescription>
        </DialogHeader>
        {!currency && <p role="status">{company.isLoading ? "Chargement de la devise…" : "Devise de la société indisponible."}</p>}
        <div className="space-y-1.5">
          <Label htmlFor="proposal-price">Prix unitaire{currency ? " (" + currency + ")" : ""}</Label>
          <Input id="proposal-price" className={field} value={value} inputMode="decimal" onChange={event => setValue(event.target.value)} />
          {value && !valid && <p role="alert" className="text-xs text-destructive">Saisissez un montant positif ou nul avec au plus quatre décimales.</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={save.isPending} onClick={onClose}>Annuler</Button>
          <Button disabled={!currency || !valid || save.isPending} onClick={() => {
            if (currency) save.mutate({ id: row.id, amount, currency }, { onSuccess: onClose });
          }}>Enregistrer le prix</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
