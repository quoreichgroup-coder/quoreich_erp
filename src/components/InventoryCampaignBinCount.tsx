import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, isApiEnabled } from "@/api/client";
import { useWarehouseBins } from "@/hooks/use-warehouse-bins";
import { invRpc } from "@/lib/inventory-api";
import { parseInventoryCount } from "@/lib/inventory-campaign";

/*
 * Comptage d'un article emplacement par emplacement (V347, STK-LOT étape 4). Comptage à l'aveugle : seuls les codes
 * des emplacements s'affichent, jamais leur stock ; le total devient la quantité comptée de la ligne.
 */
const db = supabase as any;

export function InventoryCampaignBinCount({ campaignId, warehouseId, item, disabled, onSaved }: {
  campaignId: string; warehouseId: string; item: { item_id: string; code: string; name: string; unit: string };
  disabled?: boolean; onSaved: () => void;
}) {
  const { t } = useTranslation("common", { keyPrefix: "inventoryBinCount" });
  const [open, setOpen] = useState(false);
  return <>
    <Button size="sm" variant="outline" disabled={disabled} onClick={() => setOpen(true)}>{t("open")}</Button>
    {open && <BinCountDialog campaignId={campaignId} warehouseId={warehouseId} item={item}
      onClose={() => setOpen(false)} onSaved={() => { setOpen(false); onSaved(); }} />}
  </>;
}

function BinCountDialog({ campaignId, warehouseId, item, onClose, onSaved }: {
  campaignId: string; warehouseId: string; item: { item_id: string; code: string; name: string; unit: string };
  onClose: () => void; onSaved: () => void;
}) {
  const { t } = useTranslation("common", { keyPrefix: "inventoryBinCount" });
  const bins = useWarehouseBins(warehouseId);
  const qc = useQueryClient();
  const mine = useQuery({
    queryKey: ["campaign-bin-counts", campaignId, item.item_id],
    queryFn: async (): Promise<{ bin_id: string; quantity: string }[]> => {
      if (isApiEnabled()) return apiGet(`/api/v1/inventory/campaign-bin-counts?campaignId=${campaignId}&itemId=${item.item_id}`);
      const { data, error } = await db.from("inventory_campaign_bin_counts").select("bin_id, quantity")
        .eq("campaign_id", campaignId).eq("item_id", item.item_id);
      if (error) throw error;
      return data ?? [];
    },
  });
  const [values, setValues] = useState<Record<string, string>>({});
  useEffect(() => {
    if (mine.data) setValues(Object.fromEntries(mine.data.map((r) => [r.bin_id, String(Number(r.quantity))])));
  }, [mine.data]);
  const activeBins = (bins.data ?? []).filter((b) => b.active);
  const entries = Object.entries(values).filter(([, v]) => v.trim() !== "").map(([bin_id, v]) => ({ bin_id, quantity: parseInventoryCount(v) }));
  const invalid = entries.some((e) => e.quantity === null || Number.isNaN(e.quantity));
  const total = entries.reduce((sum, e) => sum + (Number(e.quantity) || 0), 0);
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await invRpc("inventory_campaign_save_bin_counts", { _campaign: campaignId, _item: item.item_id, _bins: entries });
      if (error) throw new Error(error.message);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["campaign-bin-counts", campaignId] }); toast.success(t("saved")); onSaved(); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{t("title", { item: `${item.code} — ${item.name}` })}</DialogTitle></DialogHeader>
        <p className="text-sm text-muted-foreground">{t("intro")}</p>
        {bins.isPending ? <p className="text-sm text-muted-foreground">{t("loading")}</p>
          : <ul className="divide-y">{activeBins.map((b) => (
            <li key={b.id} className="flex items-center justify-between gap-2 py-1.5">
              <Label htmlFor={`bin-count-${b.id}`} className="font-mono">{b.code}</Label>
              <Input id={`bin-count-${b.id}`} className="w-28" inputMode="decimal" value={values[b.id] ?? ""}
                onChange={(e) => setValues({ ...values, [b.id]: e.target.value })} />
            </li>))}</ul>}
        <p className="text-sm font-medium" data-testid="bin-count-total">{t("total", { total, unit: item.unit })}</p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
          <Button disabled={!entries.length || invalid || save.isPending} onClick={() => save.mutate()}>{t("save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
