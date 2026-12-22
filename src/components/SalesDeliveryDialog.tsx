import { localIsoDate } from "@/lib/locale-format";
import { useState, type RefObject } from "react";
import { usePostDelivery, useSalesDeliveryWarehouses, useSoLines } from "@/hooks/use-sales-data";
import { useTenantId } from "@/hooks/use-tenant";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatInventoryNumber as fmt } from "@/lib/inventory-print";
import { useWarehouses } from "@/hooks/use-inventory-data";
import { useBinStock } from "@/hooks/use-warehouse-bins";

type Props = { soId: string | null; onClose: () => void; returnFocusRef?: RefObject<HTMLButtonElement | null> };
export function SalesDeliveryDialog(props: Props) {
  const { data: tenantId } = useTenantId();
  return <DeliveryContent key={`${tenantId}:${props.soId}`} {...props} />;
}

function DeliveryContent({ soId, onClose, returnFocusRef }: Props) {
  const linesQuery = useSoLines(soId || undefined);
  const { data: lines = [] } = linesQuery;
  const warehouses = useSalesDeliveryWarehouses();
  const post = usePostDelivery();
  const [qtys, setQtys] = useState<Record<string, string>>({});
  const [depots, setDepots] = useState<Record<string, string>>({});
  const [bins, setBins] = useState<Record<string, string>>({});
  const today = localIsoDate();
  const [date, setDate] = useState(today);
  const { data: allWarehouses = [] } = useWarehouses();
  const binManaged = (id?: string) => !!id && !!allWarehouses.find((w) => w.id === id)?.bin_managed;
  const payload = lines.map((line) => ({ so_line_id: line.id,
    quantity: Number((qtys[line.id] ?? String(Number(line.quantity) - Number(line.quantity_delivered || 0))).replace(",", ".")),
    warehouse_id: depots[line.id] || null,
    ...(binManaged(depots[line.id]) && bins[line.id] ? { bin_id: bins[line.id] } : {}) }));
  const invalid = payload.some((line, index) => !Number.isFinite(line.quantity) || line.quantity < 0 ||
    line.quantity > Number(lines[index].quantity) - Number(lines[index].quantity_delivered || 0));
  const submit = async () => {
    if (!soId || invalid || post.isPending) return;
    const selected = payload.filter((line) => line.quantity > 0);
    if (!selected.length) return;
    try { await post.mutateAsync({ so_id: soId, lines: selected, ...(date && date !== today ? { delivery_date: date } : {}) }); onClose(); }
    catch { /* Mutation exposes the refusal; retain the chosen quantities and depots. */ }
  };
  return <Dialog open={!!soId} onOpenChange={(open) => { if (!open) onClose(); }}>
    <DialogContent returnFocusRef={returnFocusRef} className="max-w-xl">
      <DialogHeader><DialogTitle>Enregistrer la livraison</DialogTitle><DialogDescription>
        Indiquez les quantités à livrer et leur dépôt. Le choix automatique utilise le dépôt configuré ou le seul dépôt disponible ; plusieurs dépôts possibles nécessitent un choix.
      </DialogDescription></DialogHeader>
      {linesQuery.isError || warehouses.isError ? <Alert variant="destructive"><AlertDescription>
        Impossible de charger la préparation de la livraison.
        <Button variant="outline" onClick={() => { void linesQuery.refetch(); void warehouses.refetch(); }}>Réessayer</Button>
      </AlertDescription></Alert> : <div className="space-y-3">
        <div className="space-y-1"><Label htmlFor="deliver-date">Date de livraison</Label>
          <Input id="deliver-date" type="date" max={today} className="h-11 w-full text-base sm:h-9 sm:w-48 sm:text-sm" value={date}
            onChange={(event) => setDate(event.target.value)} />
          <p className="text-xs text-muted-foreground">Le coût sort du stock à cette date. Une date d'une période close est refusée.</p></div>
        {!lines.length && <p>Cette commande ne contient aucune ligne à livrer.</p>}
        {lines.map((line) => <section key={line.id} className="min-w-0 space-y-2 rounded-md border p-3">
          <p className="break-words text-sm font-medium">{line.description || "Ligne de commande"}</p>
          <p className="text-xs text-muted-foreground">Commandé {fmt(Number(line.quantity))} · Livré {fmt(Number(line.quantity_delivered || 0))} · Reste {fmt(Number(line.quantity) - Number(line.quantity_delivered || 0))}</p>
          <div className="grid min-w-0 gap-3 sm:grid-cols-2">
            <div className="space-y-1"><Label htmlFor={`deliver-qty-${line.id}`}>Quantité à livrer — {line.description || "ligne"}</Label>
              <Input id={`deliver-qty-${line.id}`} inputMode="decimal" className="h-11 text-base sm:h-9 sm:text-sm"
                value={qtys[line.id] ?? String(Number(line.quantity) - Number(line.quantity_delivered || 0))}
                onChange={(event) => setQtys((current) => ({ ...current, [line.id]: event.target.value }))} /></div>
            <div className="min-w-0 space-y-1"><Label htmlFor={`deliver-depot-${line.id}`}>Dépôt de sortie — {line.description || "ligne"}</Label>
              <select id={`deliver-depot-${line.id}`} className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base sm:h-9 sm:text-sm"
                value={depots[line.id] ?? ""} onChange={(event) => { const value = event.target.value;
                  setDepots((current) => ({ ...current, [line.id]: value })); setBins((current) => ({ ...current, [line.id]: "" })); }}>
                <option value="">Choix automatique</option>{(warehouses.data ?? []).map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.code} — {warehouse.name}</option>)}
              </select></div>
          </div>
          {line.item_id && binManaged(depots[line.id]) && <BinPicker lineId={line.id} label={line.description || "ligne"}
            warehouseId={depots[line.id]} itemId={line.item_id} value={bins[line.id] ?? ""}
            onChange={(value) => setBins((current) => ({ ...current, [line.id]: value }))} />}
        </section>)}
      </div>}
      {invalid && <p role="alert" className="text-sm text-destructive">Les quantités doivent être comprises entre zéro et le reste à livrer.</p>}
      {post.isError && <p role="alert" className="text-sm text-destructive">{post.error?.message}</p>}
      <DialogFooter><Button variant="outline" onClick={onClose}>Annuler</Button><Button onClick={() => void submit()}
        disabled={post.isPending || invalid || !date || date > today || linesQuery.isLoading || warehouses.isError || !payload.some((line) => line.quantity > 0)}>Livrer</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

/**
 * ST-26 (V371) : emplacement de prélèvement d'une ligne, parmi ceux qui contiennent l'article ;
 * « Automatique » = emplacement fixe de l'article puis ordre d'entrée (règle R2 de V342).
 */
function BinPicker({ lineId, label, warehouseId, itemId, value, onChange }: {
  lineId: string; label: string; warehouseId: string; itemId: string; value: string; onChange: (value: string) => void;
}) {
  const { data: stock = [] } = useBinStock(warehouseId);
  const rows = stock.filter((row) => row.item_id === itemId && Number(row.quantity) > 0);
  return <div className="min-w-0 space-y-1"><Label htmlFor={`deliver-bin-${lineId}`}>Emplacement de prélèvement — {label}</Label>
    <select id={`deliver-bin-${lineId}`} className="h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-base sm:h-9 sm:text-sm"
      value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">Automatique (emplacement fixe, puis premier entré)</option>
      {rows.map((row) => <option key={row.bin_id} value={row.bin_id}>{row.bin?.code ?? row.bin_id} — {fmt(Number(row.quantity))}</option>)}
    </select></div>;
}
