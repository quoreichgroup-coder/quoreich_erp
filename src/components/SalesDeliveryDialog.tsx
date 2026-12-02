import { useState, type RefObject } from "react";
import { usePostDelivery, useSalesDeliveryWarehouses, useSoLines } from "@/hooks/use-sales-data";
import { useTenantId } from "@/hooks/use-tenant";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatInventoryNumber as fmt } from "@/lib/inventory-print";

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
  const payload = lines.map((line) => ({ so_line_id: line.id,
    quantity: Number((qtys[line.id] ?? String(Number(line.quantity) - Number(line.quantity_delivered || 0))).replace(",", ".")),
    warehouse_id: depots[line.id] || null }));
  const invalid = payload.some((line, index) => !Number.isFinite(line.quantity) || line.quantity < 0 ||
    line.quantity > Number(lines[index].quantity) - Number(lines[index].quantity_delivered || 0));
  const submit = async () => {
    if (!soId || invalid || post.isPending) return;
    const selected = payload.filter((line) => line.quantity > 0);
    if (!selected.length) return;
    try { await post.mutateAsync({ so_id: soId, lines: selected }); onClose(); }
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
                value={depots[line.id] ?? ""} onChange={(event) => setDepots((current) => ({ ...current, [line.id]: event.target.value }))}>
                <option value="">Choix automatique</option>{(warehouses.data ?? []).map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.code} — {warehouse.name}</option>)}
              </select></div>
          </div>
        </section>)}
      </div>}
      {invalid && <p role="alert" className="text-sm text-destructive">Les quantités doivent être comprises entre zéro et le reste à livrer.</p>}
      {post.isError && <p role="alert" className="text-sm text-destructive">{post.error?.message}</p>}
      <DialogFooter><Button variant="outline" onClick={onClose}>Annuler</Button><Button onClick={() => void submit()}
        disabled={post.isPending || invalid || linesQuery.isLoading || warehouses.isError || !payload.some((line) => line.quantity > 0)}>Livrer</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
