import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useItemUnits, useSaveItemUnits } from "@/hooks/use-item-units";
import type { InventoryCatalogue } from "@/hooks/use-inventory-catalog";
import type { InventoryCatalogueItem } from "@/hooks/use-inventory-data";
import { factorLabel, unitFactor, type ItemUnitRow } from "@/lib/item-units";
import { CatalogueReadState } from "./CatalogueControls";

/*
 * Unités alternatives de l'article (V348, STK-UOM) : facteur vers l'unité de base, unité d'achat et de vente proposées.
 * Le stock reste tenu dans l'unité de base ; un nouveau facteur ne modifie aucune pièce déjà saisie.
 */
export function ItemUnitsPanel({ item, catalogue }: { item: InventoryCatalogueItem; catalogue?: InventoryCatalogue }) {
  const { t } = useTranslation("common", { keyPrefix: "inventoryItemUnits" });
  const units = useItemUnits(item.id);
  const save = useSaveItemUnits(item.id);
  const [editing, setEditing] = useState(false);
  const [rows, setRows] = useState<ItemUnitRow[]>([]);
  useEffect(() => { if (units.data && !editing) setRows(units.data); }, [units.data, editing]);
  const base = catalogue?.units.find((u) => u.id === item.unit_id);
  const baseCode = base?.code ?? item.unit ?? "";
  const canEdit = Boolean(catalogue?.permissions["inventory.manage_catalog"] && item.unit_id);
  const choices = (catalogue?.units ?? []).filter((u) => u.active && u.id !== item.unit_id);
  const set = (index: number, patch: Partial<ItemUnitRow>) => setRows(rows.map((r, i) => i === index ? { ...r, ...patch } : r));
  const invalid = rows.some((r) => !r.unit_id || !(Number(r.numerator) > 0) || !(Number(r.denominator || 1) > 0))
    || new Set(rows.map((r) => r.unit_id)).size !== rows.length;
  return <section className="flex min-w-0 flex-col gap-3" aria-label={t("title")}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <CardTitle>{t("title")}</CardTitle>
      {canEdit && !editing && <Button size="sm" variant="outline" onClick={() => setEditing(true)}>{t("edit")}</Button>}
    </div>
    <p className="text-sm text-muted-foreground">{item.unit_id ? t("intro", { base: baseCode }) : t("noBase")}</p>
    <CatalogueReadState pending={units.isPending} error={units.error} onRetry={() => void units.refetch()} />
    {units.isSuccess && !editing && (units.data.length === 0 ? <p className="text-sm text-muted-foreground">{t("none")}</p> :
      <Table aria-label={t("title")}>
        <TableHeader><TableRow><TableHead>{t("unit")}</TableHead><TableHead>{t("factor")}</TableHead><TableHead>{t("uses")}</TableHead></TableRow></TableHeader>
        <TableBody>{units.data.map((r) => <TableRow key={r.unit_id} data-testid="item-unit-row">
          <TableCell>{r.unit?.code} · {r.unit?.name}{!r.active && ` (${t("inactive")})`}</TableCell>
          <TableCell>{factorLabel(r, baseCode)}</TableCell>
          <TableCell>{[r.purchase_default && t("purchaseDefault"), r.sales_default && t("salesDefault")].filter(Boolean).join(", ") || "—"}</TableCell>
        </TableRow>)}</TableBody>
      </Table>)}
    {editing && <div className="flex flex-col gap-3">
      {rows.map((r, i) => <div key={i} className="grid grid-cols-2 gap-2 rounded-md border p-2 sm:grid-cols-6" data-testid="item-unit-edit">
        <div className="col-span-2 space-y-1"><Label htmlFor={`iu-unit-${i}`}>{t("unit")}</Label>
          <select id={`iu-unit-${i}`} className="h-9 w-full rounded-md border border-input bg-background px-2" value={r.unit_id}
            onChange={(e) => set(i, { unit_id: e.target.value })}>
            <option value="">{t("choose")}</option>
            {choices.map((u) => <option key={u.id} value={u.id}>{u.code} · {u.name}</option>)}
          </select></div>
        <div className="space-y-1"><Label htmlFor={`iu-num-${i}`}>{t("numerator", { base: baseCode })}</Label>
          <Input id={`iu-num-${i}`} inputMode="decimal" value={String(r.numerator)} onChange={(e) => set(i, { numerator: e.target.value.replace(",", ".") })} /></div>
        <div className="space-y-1"><Label htmlFor={`iu-den-${i}`}>{t("denominator")}</Label>
          <Input id={`iu-den-${i}`} inputMode="decimal" value={String(r.denominator)} onChange={(e) => set(i, { denominator: e.target.value.replace(",", ".") })} /></div>
        <div className="flex flex-col justify-end gap-1 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={r.purchase_default}
            onChange={(e) => setRows(rows.map((x, j) => ({ ...x, purchase_default: j === i ? e.target.checked : e.target.checked ? false : x.purchase_default })))} />{t("purchaseDefault")}</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={r.sales_default}
            onChange={(e) => setRows(rows.map((x, j) => ({ ...x, sales_default: j === i ? e.target.checked : e.target.checked ? false : x.sales_default })))} />{t("salesDefault")}</label>
        </div>
        <div className="flex flex-col justify-end gap-1 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" checked={r.active} onChange={(e) => set(i, { active: e.target.checked })} />{t("active")}</label>
          <Button size="sm" variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))}>{t("remove")}</Button>
        </div>
        {r.unit_id && Number(r.numerator) > 0 && <p className="col-span-2 text-xs text-muted-foreground sm:col-span-6">
          {factorLabel({ ...r, unit: choices.find((u) => u.id === r.unit_id) ?? null }, baseCode)} ({t("perUnit", { value: unitFactor(r), base: baseCode })})</p>}
      </div>)}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => setRows([...rows, { unit_id: "", numerator: "", denominator: "1", purchase_default: false, sales_default: false, active: true }])}>{t("add")}</Button>
        <Button size="sm" variant="outline" onClick={() => { setEditing(false); setRows(units.data ?? []); }}>{t("cancel")}</Button>
        <Button size="sm" disabled={invalid || save.isPending} onClick={() => save.mutate(rows, { onSuccess: () => setEditing(false) })}>{t("save")}</Button>
      </div>
    </div>}
  </section>;
}
