import { localIsoDate } from "@/lib/locale-format";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FormDialog, TextField } from "@/components/maintenance/MaintenanceForms";
import { LedgerList, quantity, text } from "@/components/ledger-grid";
import { dateFr } from "@/lib/document-pdf";
import { useMyAccess } from "@/hooks/use-my-access";
import { useInventoryItemCatalog } from "@/hooks/use-inventory-data";
import { useSaveBatch, useStockBatches } from "@/hooks/use-stock-batches";

/*
 * Stocks → Données de base → Lots (V343, STK-LOT ; SAP gestion des lots) : lots par article avec leur stock et leur
 * péremption ; création à l'avance (numéro du fournisseur) et correction des dates, avec un motif gardé en historique.
 */
const selectClass = "flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

export function StockBatchesPanel() {
  const { t } = useTranslation("common", { keyPrefix: "inventoryBatches" });
  const batches = useStockBatches();
  const items = useInventoryItemCatalog();
  const save = useSaveBatch();
  const { data: access } = useMyAccess();
  const canEdit = access?.permissions.includes("inventory.move") ?? false;
  const canCorrect = access?.permissions.includes("inventory.stock_status") ?? false;
  const tracked = useMemo(() => (items.data ?? []).filter((i) => i.tracking_mode === "batch"), [items.data]);
  const [filter, setFilter] = useState("");
  const [draft, setDraft] = useState({ item_id: "", batch_number: "", expiry_date: "" });
  const [editing, setEditing] = useState<{ id: string; batch_number: string; production_date: string; expiry_date: string; reason: string } | null>(null);
  const today = localIsoDate();
  const rows = (batches.data ?? []).filter((b) => !filter || b.item_id === filter);

  const expired = (b: { expiry_date?: string | null }) => Boolean(b.expiry_date && b.expiry_date < today);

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
        : <LedgerList<(typeof rows)[number]> id="stock-batches" rows={rows} scope={filter} rowKey={(b) => b.id} rowTestId="batch-row" label={t("title")} empty={t("empty")} columns={[
          text("number", t("number"), (b) => b.batch_number, { kind: "primary", cellClassName: "font-mono" }),
          text("item", t("item"), (b) => (b.item ? `${b.item.code} — ${b.item.name}` : b.item_id), { wide: true }),
          { key: "expiry", label: t("expiry"), text: (b) => `${b.expiry_date ? dateFr(b.expiry_date) : t("noExpiry")}${expired(b) ? ` · ${t("expired")}` : ""}`, sort: (b) => b.expiry_date,
            cell: (b) => <><span className={expired(b) ? "text-destructive" : undefined}>{b.expiry_date ? dateFr(b.expiry_date) : t("noExpiry")}{expired(b) ? ` · ${t("expired")}` : ""}</span>
              {b.correction && <div className="text-xs text-muted-foreground">{t("corrected", { name: b.correction.created_by_name ?? "—", date: dateFr(b.correction.created_at.slice(0, 10)), reason: b.correction.reason })}</div>}</> },
          quantity("quantity", t("quantity"), (b) => b.quantity ?? 0),
          ...(canCorrect ? [{ key: "actions", label: t("actions"), kind: "actions" as const, pin: "end" as const, headClassName: "text-right", cellClassName: "text-right",
            cell: (b: (typeof rows)[number]) => <Button size="sm" variant="outline" aria-label={t("correctOf", { number: b.batch_number })}
              onClick={() => setEditing({ id: b.id, batch_number: b.batch_number, production_date: b.production_date ?? "", expiry_date: b.expiry_date ?? "", reason: "" })}>{t("correct")}</Button> }] : []),
        ]} />}
      {editing && <FormDialog title={t("correctOf", { number: editing.batch_number })} busy={save.isPending} canSubmit={editing.reason.trim() !== "" && (!editing.production_date || !editing.expiry_date || editing.expiry_date >= editing.production_date)}
        onClose={() => setEditing(null)} onSubmit={() => save.mutate({ id: editing.id, production_date: editing.production_date || null, expiry_date: editing.expiry_date || null, reason: editing.reason.trim() }, { onSuccess: () => setEditing(null) })}>
        <p className="text-sm text-muted-foreground">{t("correctHelp")}</p>
        <TextField id="batch-edit-production" type="date" label={t("production")} value={editing.production_date} onChange={(v) => setEditing({ ...editing, production_date: v })} />
        <TextField id="batch-edit-expiry" type="date" label={t("expiry")} value={editing.expiry_date} onChange={(v) => setEditing({ ...editing, expiry_date: v })} />
        <TextField id="batch-edit-reason" label={t("reason")} value={editing.reason} onChange={(v) => setEditing({ ...editing, reason: v.slice(0, 500) })} required />
      </FormDialog>}
    </div>
  );
}
