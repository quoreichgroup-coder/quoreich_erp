import { useMemo, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useMyAccess } from "@/hooks/use-my-access";
import { useInventoryItemCatalog, useUpdateWarehouse, useWarehouses } from "@/hooks/use-inventory-data";
import { useBinStock, useBinTransfer, useCreateBins, useFixedBins, useSetFixedBin, useWarehouseBins } from "@/hooks/use-warehouse-bins";
import { BIN_TYPES, generateBinCodes, generationIssue, type BinGeneration, type BinType } from "@/lib/warehouse-bins";
import { useCodeStructures } from "@/hooks/use-code-structures";
import { maskExample, maskLevel } from "@/lib/code-structures";

/*
 * Stocks → Données de base → Emplacements (V342, STK-EMP ; SAP EWM comme référence) : un dépôt peut être géré par
 * emplacement ; la base place les entrées (emplacement fixe, sinon réception) et prélève les sorties (fixe puis FIFO).
 */
const selectClass = "flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return <div className="space-y-1"><Label htmlFor={id}>{label}</Label>{children}</div>;
}

export function WarehouseBinsPanel() {
  const { t } = useTranslation("common", { keyPrefix: "inventoryBins" });
  const warehouses = useWarehouses();
  const items = useInventoryItemCatalog();
  const { data: access } = useMyAccess();
  const canEdit = access?.permissions.includes("inventory.move") ?? false;
  const canTransfer = access?.permissions.includes("inventory.transfer") ?? false;
  const [warehouseId, setWarehouseId] = useState("");
  const warehouse = (warehouses.data ?? []).find((w) => w.id === warehouseId);
  const bins = useWarehouseBins(warehouseId || undefined);
  const stock = useBinStock(warehouseId || undefined);
  const fixed = useFixedBins(warehouseId || undefined);
  const updateWarehouse = useUpdateWarehouse();
  const qc = useQueryClient();
  // Le passage R3 place le stock du dépôt en réception côté base : relire le stock et les emplacements.
  const refreshBins = () => { for (const k of ["bin-stock", "warehouse-bins", "fixed-bins"]) qc.invalidateQueries({ queryKey: [k] }); };
  const createBins = useCreateBins();
  const setFixed = useSetFixedBin();
  const transfer = useBinTransfer();

  const [gen, setGen] = useState<BinGeneration>({ prefix: "A", aisleFrom: 1, aisleTo: 5, aisleDigits: 2, levelFrom: 1, levelTo: 3, levelDigits: 1, separator: "-" });
  const [genType, setGenType] = useState<BinType>("storage");
  // Structure de codification des emplacements (V341 / V342) : facultative ; choisie, chaque code doit la respecter
  // (la base le vérifie aussi) et la structure se fige dès le premier emplacement créé (V373).
  const structures = useCodeStructures();
  const binStructures = (structures.data ?? []).filter((s) => s.object_kind === "warehouse_bin" && s.active);
  const [structureChoice, setStructureChoice] = useState<string | null>(null);
  const structureId = structureChoice ?? binStructures.find((s) => s.is_default)?.id ?? "";
  const structure = binStructures.find((s) => s.id === structureId);
  const baseIssue = generationIssue(gen);
  const preview = useMemo(() => (baseIssue ? [] : generateBinCodes(gen)), [gen, baseIssue]);
  const offMask = structure ? preview.find((c) => maskLevel(structure.edit_mask, structure.level_ends, c) === null) : undefined;
  const genIssue = baseIssue ?? (offMask ? "structure" : null);
  const [receiving, setReceiving] = useState("");
  const [fixedItem, setFixedItem] = useState("");
  const [fixedBin, setFixedBin] = useState("");
  const [tr, setTr] = useState({ item: "", from: "", to: "", quantity: "", reason: "" });

  const activeBins = (bins.data ?? []).filter((b) => b.active);
  const itemLabel = (id: string) => { const i = (items.data ?? []).find((x) => x.id === id); return i ? `${i.code} — ${i.name}` : id; };
  const binCode = (id: string | null | undefined) => (bins.data ?? []).find((b) => b.id === id)?.code ?? "—";
  const num = (v: string) => Number(v.replace(",", "."));
  const receivingChoice = receiving || warehouse?.receiving_bin_id || "";

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("intro")}</p>
      <Field id="bins-warehouse" label={t("warehouse")}>
        <select id="bins-warehouse" className={selectClass} value={warehouseId} onChange={(e) => { setWarehouseId(e.target.value); setReceiving(""); }}>
          <option value="">{t("chooseWarehouse")}</option>
          {(warehouses.data ?? []).map((w) => <option key={w.id} value={w.id}>{`${w.code} — ${w.name}`}</option>)}
        </select>
      </Field>

      {warehouse && <>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">{t("management")}</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <p className="text-sm text-muted-foreground">{warehouse.bin_managed ? t("managedYes") : t("managedNo")}</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field id="bins-receiving" label={t("receivingBin")}>
                <select id="bins-receiving" className={selectClass} value={receivingChoice} disabled={!canEdit || updateWarehouse.isPending}
                  onChange={(e) => setReceiving(e.target.value)}>
                  <option value="">{t("chooseBin")}</option>
                  {activeBins.map((b) => <option key={b.id} value={b.id}>{b.code}</option>)}
                </select>
              </Field>
              <div className="flex items-end gap-2 pb-1">
                <Switch id="bins-managed" checked={Boolean(warehouse.bin_managed)} disabled={!canEdit || updateWarehouse.isPending || (!warehouse.bin_managed && !receivingChoice)}
                  onCheckedChange={(on) => updateWarehouse.mutate({ id: warehouse.id, bin_managed: on, receiving_bin_id: receivingChoice || null },
                    { onSuccess: refreshBins })} />
                <Label htmlFor="bins-managed">{t("managedSwitch")}</Label>
              </div>
            </div>
            {warehouse.bin_managed && receiving && receiving !== warehouse.receiving_bin_id && canEdit &&
              <Button size="sm" variant="outline" onClick={() => updateWarehouse.mutate({ id: warehouse.id, receiving_bin_id: receiving }, { onSuccess: refreshBins })}>{t("saveReceiving")}</Button>}
            {!warehouse.bin_managed && <p className="text-xs text-muted-foreground">{t("r3")}</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">{t("bins")}</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {canEdit && <div className="space-y-2 rounded-md border border-border p-3">
              <p className="text-sm font-medium">{t("generate")}</p>
              <div className="grid gap-2 sm:grid-cols-4">
                <Field id="gen-prefix" label={t("prefix")}><Input id="gen-prefix" value={gen.prefix} maxLength={10} onChange={(e) => setGen({ ...gen, prefix: e.target.value })} /></Field>
                <Field id="gen-aisle-from" label={t("aisleFrom")}><Input id="gen-aisle-from" inputMode="numeric" value={gen.aisleFrom} onChange={(e) => setGen({ ...gen, aisleFrom: Number(e.target.value) })} /></Field>
                <Field id="gen-aisle-to" label={t("aisleTo")}><Input id="gen-aisle-to" inputMode="numeric" value={gen.aisleTo} onChange={(e) => setGen({ ...gen, aisleTo: Number(e.target.value) })} /></Field>
                <Field id="gen-type" label={t("type")}>
                  <select id="gen-type" className={selectClass} value={genType} onChange={(e) => setGenType(e.target.value as BinType)}>
                    {BIN_TYPES.map((b) => <option key={b} value={b}>{t(`types.${b}`)}</option>)}
                  </select>
                </Field>
                <Field id="gen-level-from" label={t("levelFrom")}><Input id="gen-level-from" inputMode="numeric" value={gen.levelFrom} onChange={(e) => setGen({ ...gen, levelFrom: Number(e.target.value) })} /></Field>
                <Field id="gen-level-to" label={t("levelTo")}><Input id="gen-level-to" inputMode="numeric" value={gen.levelTo} onChange={(e) => setGen({ ...gen, levelTo: Number(e.target.value) })} /></Field>
                {binStructures.length > 0 && <Field id="gen-structure" label={t("structure")}>
                  <select id="gen-structure" className={selectClass} value={structureId} onChange={(e) => setStructureChoice(e.target.value)}>
                    <option value="">{t("noStructure")}</option>
                    {binStructures.map((s) => <option key={s.id} value={s.id}>{s.code} — {s.label} ({maskExample(s.edit_mask)})</option>)}
                  </select>
                </Field>}
              </div>
              {genIssue ? <p role="alert" className="text-xs text-destructive">{t(`issues.${genIssue}`, { code: offMask, example: structure ? maskExample(structure.edit_mask) : "" })}</p>
                : <p className="text-xs text-muted-foreground" data-testid="bins-preview">{t("preview", { count: preview.length, first: preview[0], last: preview[preview.length - 1] })}</p>}
              <Button size="sm" disabled={Boolean(genIssue) || createBins.isPending}
                onClick={() => createBins.mutate(preview.map((code) => ({ warehouse_id: warehouse.id, code, bin_type: genType,
                  ...(structureId ? { structure_id: structureId } : {}) })))}>{t("create", { count: preview.length })}</Button>
            </div>}
            {(bins.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">{t("noBins")}</p> :
              <div className="flex flex-wrap gap-2">
                {(bins.data ?? []).map((b) => <Badge key={b.id} variant="outline" data-testid="bin-chip" className="font-mono">
                  {b.code} · {t(`types.${b.bin_type}`)}{Number(b.quantity ?? 0) !== 0 ? ` · ${b.quantity}` : ""}{b.active ? "" : ` · ${t("inactive")}`}
                </Badge>)}
              </div>}
          </CardContent>
        </Card>

        {warehouse.bin_managed && <Card>
          <CardHeader className="pb-2"><CardTitle className="text-sm">{t("stock")}</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {(stock.data ?? []).length === 0 ? <p className="text-sm text-muted-foreground">{t("noStock")}</p> :
              <div className="overflow-x-auto"><table className="w-full text-sm" aria-label={t("stock")}>
                <thead className="text-left text-xs text-muted-foreground"><tr><th className="px-3 py-2">{t("bin")}</th><th className="px-3 py-2">{t("item")}</th>
                  <th className="px-3 py-2 text-right">{t("quantity")}</th><th className="px-3 py-2">{t("fixedBin")}</th></tr></thead>
                <tbody>{(stock.data ?? []).map((s) => <tr key={`${s.bin_id}-${s.item_id}`} className="border-t border-border/60" data-testid="bin-stock-row">
                  <td className="px-3 py-2 font-mono">{s.bin?.code ?? binCode(s.bin_id)}</td>
                  <td className="px-3 py-2">{s.item ? `${s.item.code} — ${s.item.name}` : itemLabel(s.item_id)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{s.quantity}</td>
                  <td className="px-3 py-2 font-mono">{binCode((fixed.data ?? []).find((f) => f.item_id === s.item_id)?.bin_id)}</td>
                </tr>)}</tbody>
              </table></div>}

            {canEdit && <div className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-3">
              <p className="text-sm font-medium sm:col-span-3">{t("fixedTitle")}</p>
              <Field id="fixed-item" label={t("item")}>
                <select id="fixed-item" className={selectClass} value={fixedItem} onChange={(e) => setFixedItem(e.target.value)}>
                  <option value="">{t("chooseItem")}</option>
                  {(items.data ?? []).map((i) => <option key={i.id} value={i.id}>{`${i.code} — ${i.name}`}</option>)}
                </select>
              </Field>
              <Field id="fixed-bin" label={t("fixedBin")}>
                <select id="fixed-bin" className={selectClass} value={fixedBin} onChange={(e) => setFixedBin(e.target.value)}>
                  <option value="">{t("noFixedBin")}</option>
                  {activeBins.map((b) => <option key={b.id} value={b.id}>{b.code}</option>)}
                </select>
              </Field>
              <div className="flex items-end"><Button size="sm" disabled={!fixedItem || setFixed.isPending}
                onClick={() => setFixed.mutate({ item_id: fixedItem, warehouse_id: warehouse.id, bin_id: fixedBin || null })}>{t("saveFixed")}</Button></div>
            </div>}

            {canTransfer && <div className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-5">
              <p className="text-sm font-medium sm:col-span-5">{t("transferTitle")}</p>
              <Field id="tr-item" label={t("item")}>
                <select id="tr-item" className={selectClass} value={tr.item} onChange={(e) => setTr({ ...tr, item: e.target.value })}>
                  <option value="">{t("chooseItem")}</option>
                  {[...new Set((stock.data ?? []).map((s) => s.item_id))].map((id) => <option key={id} value={id}>{itemLabel(id)}</option>)}
                </select>
              </Field>
              <Field id="tr-from" label={t("from")}>
                <select id="tr-from" className={selectClass} value={tr.from} onChange={(e) => setTr({ ...tr, from: e.target.value })}>
                  <option value="">{t("chooseBin")}</option>
                  {(stock.data ?? []).filter((s) => s.item_id === tr.item && Number(s.quantity) > 0)
                    .map((s) => <option key={s.bin_id} value={s.bin_id}>{`${s.bin?.code ?? binCode(s.bin_id)} (${s.quantity})`}</option>)}
                </select>
              </Field>
              <Field id="tr-to" label={t("to")}>
                <select id="tr-to" className={selectClass} value={tr.to} onChange={(e) => setTr({ ...tr, to: e.target.value })}>
                  <option value="">{t("chooseBin")}</option>
                  {activeBins.filter((b) => b.id !== tr.from).map((b) => <option key={b.id} value={b.id}>{b.code}</option>)}
                </select>
              </Field>
              <Field id="tr-quantity" label={t("quantity")}><Input id="tr-quantity" inputMode="decimal" value={tr.quantity} onChange={(e) => setTr({ ...tr, quantity: e.target.value })} /></Field>
              <Field id="tr-reason" label={t("reason")}><Input id="tr-reason" value={tr.reason} onChange={(e) => setTr({ ...tr, reason: e.target.value })} /></Field>
              <div className="sm:col-span-5"><Button size="sm" disabled={!tr.item || !tr.from || !tr.to || !(num(tr.quantity) > 0) || transfer.isPending}
                onClick={() => transfer.mutate({ item_id: tr.item, from_bin_id: tr.from, to_bin_id: tr.to, quantity: num(tr.quantity), reason: tr.reason },
                  { onSuccess: () => setTr({ item: "", from: "", to: "", quantity: "", reason: "" }) })}>{t("transfer")}</Button></div>
            </div>}
          </CardContent>
        </Card>}
      </>}
    </div>
  );
}
