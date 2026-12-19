import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useMyAccess } from "@/hooks/use-my-access";
import { useInventoryItemCatalog } from "@/hooks/use-inventory-data";
import { useSaveBatch, useStockBatches } from "@/hooks/use-stock-batches";

/*
 * Stocks → Données de base → Lots (V343, STK-LOT ; SAP gestion des lots) : lots par article avec leur stock et leur
 * péremption ; création à l'avance (numéro du fournisseur) et correction de la péremption.
 */
const selectClass = "flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

export function StockBatchesPanel() {
  const { t } = useTranslation("common", { keyPrefix: "inventoryBatches" });
  const batches = useStockBatches();
  const items = useInventoryItemCatalog();
  const save = useSaveBatch();
  const { data: access } = useMyAccess();
  const canEdit = access?.permissions.includes("inventory.move") ?? false;
  const tracked = useMemo(() => (items.data ?? []).filter((i) => i.tracking_mode === "batch"), [items.data]);
  const [filter, setFilter] = useState("");
  const [draft, setDraft] = useState({ item_id: "", batch_number: "", expiry_date: "" });
  const [editing, setEditing] = useState<{ id: string; expiry_date: string } | null>(null);
  const today = new Date().toISOString().slice(0, 10);
  const rows = (batches.data ?? []).filter((b) => !filter || b.item_id === filter);

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("intro")}</p>
      <div className="grid gap-2 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="batches-filter">{t("item")}</Label>
          <select id="batches-filter" className={selectClass} value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="">{t("allItems")}</option>
            {tracked.map((i) => <option key={i.id} value={i.id}>{`${i.code} — ${i.name}`}</option>)}
          </select>
        </div>
      </div>

      {canEdit && <div className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-4">
        <p className="text-sm font-medium sm:col-span-4">{t("newTitle")}</p>
        <div className="space-y-1">
          <Label htmlFor="batch-item">{t("item")}</Label>
          <select id="batch-item" className={selectClass} value={draft.item_id} onChange={(e) => setDraft({ ...draft, item_id: e.target.value })}>
            <option value="">{t("chooseItem")}</option>
            {tracked.map((i) => <option key={i.id} value={i.id}>{`${i.code} — ${i.name}`}</option>)}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="batch-number">{t("number")}</Label>
          <Input id="batch-number" value={draft.batch_number} maxLength={40} onChange={(e) => setDraft({ ...draft, batch_number: e.target.value })} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="batch-expiry">{t("expiry")}</Label>
          <Input id="batch-expiry" type="date" value={draft.expiry_date} onChange={(e) => setDraft({ ...draft, expiry_date: e.target.value })} />
        </div>
        <div className="flex items-end">
          <Button size="sm" disabled={!draft.item_id || !draft.batch_number.trim() || save.isPending}
            onClick={() => save.mutate({ item_id: draft.item_id, batch_number: draft.batch_number.trim(), expiry_date: draft.expiry_date || null },
              { onSuccess: () => setDraft({ item_id: "", batch_number: "", expiry_date: "" }) })}>{t("create")}</Button>
        </div>
      </div>}

      {batches.isError ? <p className="text-sm text-destructive" role="alert">{(batches.error as Error).message}</p>
        : batches.isPending ? <p className="text-sm text-muted-foreground">{t("loading")}</p>
        : rows.length === 0 ? <p className="text-sm text-muted-foreground">{t("empty")}</p>
        : <div className="overflow-x-auto"><table className="w-full text-sm" aria-label={t("title")}>
          <thead className="text-left text-xs text-muted-foreground"><tr>
            <th className="px-3 py-2">{t("number")}</th><th className="px-3 py-2">{t("item")}</th>
            <th className="px-3 py-2">{t("expiry")}</th><th className="px-3 py-2 text-right">{t("quantity")}</th><th className="px-3 py-2" />
          </tr></thead>
          <tbody>{rows.map((b) => {
            const expired = Boolean(b.expiry_date && b.expiry_date < today);
            return <tr key={b.id} className="border-t border-border/60" data-testid="batch-row">
              <td className="px-3 py-2 font-mono">{b.batch_number}</td>
              <td className="px-3 py-2">{b.item ? `${b.item.code} — ${b.item.name}` : b.item_id}</td>
              <td className="px-3 py-2">
                {editing?.id === b.id
                  ? <Input aria-label={t("expiry")} type="date" value={editing.expiry_date} onChange={(e) => setEditing({ id: b.id, expiry_date: e.target.value })} />
                  : <span className={expired ? "text-destructive" : undefined}>{b.expiry_date ?? t("noExpiry")}{expired ? ` · ${t("expired")}` : ""}</span>}
              </td>
              <td className="px-3 py-2 text-right tabular-nums">{b.quantity}</td>
              <td className="px-3 py-2 text-right">
                {canEdit && (editing?.id === b.id
                  ? <Button size="sm" disabled={save.isPending} onClick={() => save.mutate({ id: b.id, expiry_date: editing.expiry_date || null },
                      { onSuccess: () => setEditing(null) })}>{t("save")}</Button>
                  : <Button size="sm" variant="outline" onClick={() => setEditing({ id: b.id, expiry_date: b.expiry_date ?? "" })}>{t("editExpiry")}</Button>)}
              </td>
            </tr>;
          })}</tbody>
        </table></div>}
    </div>
  );
}
