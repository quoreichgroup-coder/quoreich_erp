import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { productionKeys, productionStructureRequest, productionErrorCode, ProductionRequestError } from "@/api/production";
import { formatDate, formatDecimalText } from "@/lib/locale-format";
import { formatProductionFraction, normalizeProductionQuantity, productionSiteToday,
  type ProductionBom, type ProductionBomLine, type ProductionBomSummary, type ProductionCalculation, type ProductionContext } from "@/lib/production";

interface Props {
  tenant: string; bom: ProductionBom; context: ProductionContext; hasUnsavedChanges: boolean;
  onChange: (bom: ProductionBom) => void | Promise<void>; onRefresh: () => void;
  onBusyChange?: (busy: boolean) => void;
}

export function ProductionBomStructure({ tenant, bom, context, hasUnsavedChanges, onChange, onRefresh, onBusyChange }: Props) {
  const { t } = useTranslation("production");
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const site = context.sites.find(value => value.id === bom.site_id);
  const [date, setDate] = useState(bom.valid_from || productionSiteToday(site?.timezone || "UTC"));
  const [quantity, setQuantity] = useState("1");
  const [result, setResult] = useState<ProductionCalculation | null>(null);
  const [traceOpen, setTraceOpen] = useState(false);
  const [visiblePaths, setVisiblePaths] = useState(100);
  const unsaved = useRef(hasUnsavedChanges);
  unsaved.current = hasUnsavedChanges;
  const working = (value: boolean) => { setBusy(value); onBusyChange?.(value); };
  useEffect(() => () => onBusyChange?.(false), [onBusyChange]);
  useEffect(() => {
    if (hasUnsavedChanges) { setResult(null); setTraceOpen(false); setVisiblePaths(100); }
  }, [hasUnsavedChanges]);
  const options = useQuery({
    queryKey: [...productionKeys.scope(tenant), "children", bom.site_id, bom.id, bom.row_version], retry: false,
    queryFn: () => productionStructureRequest<{ tenant_id: string; rows: ProductionBomSummary[] }>(tenant, "options", { site_id: bom.site_id }),
  });
  const clearResult = () => { setResult(null); setTraceOpen(false); setVisiblePaths(100); };
  async function link(line: ProductionBomLine, child: string) {
    if (busy || hasUnsavedChanges) return;
    working(true); setError(null); clearResult();
    try {
      await onChange(await productionStructureRequest<ProductionBom>(tenant, "link", {
        id: bom.id, row_version: bom.row_version, line_id: line.id, child_bom_id: child || null, request_id: crypto.randomUUID(),
      }));
    } catch (failure) { setError(failure instanceof Error ? failure : new Error(String(failure))); }
    finally { working(false); }
  }
  const product = context.items.find(value => value.id === bom.item_id);
  return <section className="min-w-0 space-y-3 rounded border p-4">
    <h2 className="font-semibold">{t("composition")}</h2>
    {(error || options.error) && <div role="alert" className="space-y-2 text-sm text-destructive">
      <p>{error?.message || options.error?.message}</p>
      {productionErrorCode(error) === "40001" && <Button variant="outline" disabled={busy} onClick={onRefresh}>{t("reloadBom")}</Button>}
      {options.error && <Button variant="outline" disabled={options.isFetching} onClick={() => void options.refetch()}>{t("retry")}</Button>}
    </div>}
    {hasUnsavedChanges && <p role="note" className="text-sm text-muted-foreground">{t("saveBeforeCalculation")}</p>}
    {bom.lines.map((line, index) => <label key={line.id ?? index} className="block text-sm">
      {context.items.find(value => value.id === line.item_id)?.name || t("unknownItem")}
      <select className="block w-full min-w-0 rounded border bg-background p-2"
        disabled={busy || hasUnsavedChanges || bom.state !== "draft" || bom.is_latest === false || !context.can_manage || !options.data}
        value={line.child_bom_id || ""} onChange={event => void link(line, event.target.value)}>
        <option value="">{t("terminalComponent")}</option>
        {options.data?.rows.filter(child => child.item_id === line.item_id && child.site_id === bom.site_id)
          .map(child => <option key={child.id} value={child.id}>{child.code} · {t("revision", { number: child.revision })}</option>)}
      </select>
    </label>)}
    <form className="flex flex-wrap items-end gap-3" onSubmit={async event => {
      event.preventDefault();
      const normalized = normalizeProductionQuantity(quantity);
      if (busy || hasUnsavedChanges || !date || !normalized) return;
      working(true); setError(null); clearResult();
      try {
        const calculated = await productionStructureRequest<ProductionCalculation>(tenant, "explode", {
          id: bom.id, row_version: bom.row_version, date, quantity: normalized,
        });
        if (calculated.bom_id !== bom.id || calculated.row_version !== bom.row_version) {
          throw new ProductionRequestError(t("calculationVersionMismatch"), "40001");
        }
        if (!unsaved.current) setResult(calculated);
      } catch (failure) { setError(failure instanceof Error ? failure : new Error(String(failure))); }
      finally { working(false); }
    }}>
      <label>{t("needDate")}<Input type="date" value={date} disabled={busy}
        onChange={event => { setDate(event.target.value); clearResult(); }} /></label>
      <label>{t("produceQuantity")}<Input inputMode="decimal" value={quantity} disabled={busy}
        aria-invalid={!normalizeProductionQuantity(quantity)} onChange={event => { setQuantity(event.target.value); clearResult(); }} /></label>
      <Button disabled={busy || hasUnsavedChanges || !date || !normalizeProductionQuantity(quantity)}>{busy ? t("calculating") : t("calculate")}</Button>
    </form>
    <p className="text-sm text-muted-foreground">{t("aggregationHint")}</p>
    {result && <section aria-label={t("totalNeeds")} className="space-y-2">
      <h3 className="font-medium">{t("totalNeeds")}</h3>
      <p role="status" className="text-sm text-muted-foreground">{t("calculationScope", {
        quantity: formatDecimalText(result.quantity), unit: product?.unit || t("noUnit"),
        product: product?.name || bom.code, date: formatDate(result.date), revision: bom.revision,
      })}</p>
      <Table aria-label={t("totalNeeds")}><TableHeader><TableRow>
        <TableHead>{t("item")}</TableHead><TableHead>{t("quantity")}</TableHead><TableHead>{t("unit")}</TableHead>
      </TableRow></TableHeader><TableBody>{result.totals.map(total => {
        const component = context.items.find(value => value.id === total.item_id);
        return <TableRow key={`${total.item_id}:${total.unit_id}`}>
          <TableCell>{component ? `${component.code} · ${component.name}` : t("unknownItem")}</TableCell>
          <TableCell className="tabular-nums">{formatProductionFraction(total.numerator, total.denominator)}</TableCell>
          <TableCell>{component?.unit || t("noUnit")}</TableCell>
        </TableRow>;
      })}</TableBody></Table>
      {result.totals.length === 0 && <p>{t("noContributions")}</p>}
      <Button type="button" variant="link" aria-expanded={traceOpen} onClick={() => setTraceOpen(!traceOpen)}>
        {t("pathDetails", { count: result.contributions.length })}
      </Button>
      {traceOpen && <div className="space-y-2"><ol className="space-y-1 text-sm">
        {result.contributions.slice(0, visiblePaths).map((row, index) => <li key={index}>
          {row.path.map(id => context.items.find(value => value.id === id)?.code || t("unknownItem")).join(" → ")}
          {" : "}{formatProductionFraction(row.numerator, row.denominator)} {context.items.find(value => value.id === row.item_id)?.unit || t("noUnit")}
        </li>)}
      </ol>{visiblePaths < result.contributions.length && <Button type="button" variant="outline" onClick={() => setVisiblePaths(visiblePaths + 100)}>
        {t("morePaths", { count: Math.min(100, result.contributions.length - visiblePaths) })}
      </Button>}</div>}
    </section>}
  </section>;
}
