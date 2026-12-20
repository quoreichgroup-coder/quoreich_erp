import { useRef, useState, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { AccountSetSelect } from "@/components/AccountSets";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useCatalogueMutation, useInventoryCatalogue, type CatalogueCategory, type CatalogueReference, type CatalogueSeries, type CatalogueUnit, type InventoryCatalogue } from "@/hooks/use-inventory-catalog";
import { formatByCategory, seriesCode, seriesFormatIssue } from "@/lib/item-series";
import { useWarehouses, type InventoryWarehouse } from "@/hooks/use-inventory-data";
import { CatalogueFormDialog, CatalogueInput, CatalogueReadState, CatalogueSelect, changedFields, choices } from "./CatalogueControls";

type Group = "unit" | "category" | "series";
type Reference = CatalogueUnit | CatalogueCategory | CatalogueSeries;

export function ReferenceForm({ group, row, catalogue, warehouses, trigger, close, onSaved }: {
  group: Group; row?: Reference; catalogue: InventoryCatalogue; warehouses: InventoryWarehouse[];
  trigger: RefObject<HTMLElement | null>; close: () => void; onSaved?: (id: string) => void;
}) {
  const { t } = useTranslation("common", { keyPrefix: "inventoryCatalogue" });
  const mutation = useCatalogueMutation();
  const category = row && "default_unit_id" in row ? row : undefined;
  const series = row && "prefix" in row ? row : undefined;
  const unit = row && "precision" in row ? row : undefined;
  const [initial] = useState(() => ({
    code: row?.code ?? "", name: row?.name ?? "", active: row?.active ?? true,
    precision: String(unit?.precision ?? 2), prefix: series?.prefix ?? "", width: String(series?.width ?? 6),
    next_number: String(series?.next_number ?? 1), is_default: series?.is_default ?? false, format: series?.format ?? "",
    default_unit_id: category?.default_unit_id ?? "", default_item_type: category?.default_item_type ?? "",
    default_warehouse_id: category?.default_warehouse_id ?? "", account_set_id: category?.account_set_id ?? "", series_id: category?.series_id ?? "",
  }));
  const [form, setForm] = useState(initial);
  const fields = group === "unit" ? ["precision"] : group === "series" ? ["prefix", "width", "next_number", "is_default", "format"]
    : ["default_unit_id", "default_item_type", "default_warehouse_id", "account_set_id", "series_id"];
  const keys = ["code", "name", "active", ...fields] as (keyof typeof form)[];
  const nullable = ["default_unit_id", "default_item_type", "default_warehouse_id", "account_set_id", "series_id", "format"];
  const formatIssue = group === "series" ? seriesFormatIssue(form.format) : null;
  const width = Number(form.width) || 1;
  const set = <K extends keyof typeof form>(key: K, value: typeof form[K]) => setForm((current) => ({ ...current, [key]: value }));
  function save() {
    const dirty = row ? changedFields(form, initial) : keys;
    const data: Record<string, unknown> = row ? { id: row.id } : {};
    for (const key of keys) {
      if (!dirty.includes(key)) continue;
      const value = form[key];
      data[key] = typeof value === "string" ? (value.trim() || (nullable.includes(key) ? null : "")) : value;
    }
    if (row && Object.keys(data).length === 1) { close(); return; }
    mutation.mutate({ action: `save_${group}`, data }, { onSuccess: result => { if (result.id) onSaved?.(result.id); close(); } });
  }
  const referenceOptions = (data: CatalogueReference[], value: string) => choices(data, value);
  const select = (key: "default_unit_id" | "default_item_type" | "default_warehouse_id" | "series_id", label: string, options: { value: string; label: string }[]) =>
    <CatalogueSelect id={`catalogue-ref-${key}`} label={label} value={form[key]} options={options} blank={t("none")} onChange={(value) => set(key, value)} />;
  const checkbox = (key: "active" | "is_default", label: string, disabled?: boolean) =>
    <div className="flex min-h-11 items-center gap-2">
      <Checkbox id={`catalogue-ref-${key}`} checked={form[key]} disabled={disabled} onCheckedChange={(state) => {
        set(key, state === true);
        if (key === "is_default" && state === true) set("active", true);
      }} />
      <Label htmlFor={`catalogue-ref-${key}`} className="flex min-h-11 items-center">{label}</Label>
    </div>;
  const numeric = (key: "precision" | "width" | "next_number", min: number, max: number) =>
    <CatalogueInput id={`catalogue-ref-${key}`} label={t(key)} type="number" min={min} max={max} required
      value={form[key]} onChange={(event) => set(key, event.target.value)} />;
  return <CatalogueFormDialog title={t(row ? "editReference" : "newReference", { name: t(group) })}
    description={t(`referenceHint.${group}`)} pending={mutation.isPending} error={mutation.error} blocked={!form.name.trim() || !form.code.trim() || Boolean(formatIssue)}
    trigger={trigger} onClose={close} onSubmit={save}>
    <CatalogueInput id="catalogue-ref-code" label={t("code")} value={form.code} required onChange={(event) => set("code", event.target.value)} />
    <CatalogueInput id="catalogue-ref-name" label={t("name")} value={form.name} required onChange={(event) => set("name", event.target.value)} />
    {group === "unit" && numeric("precision", 0, 9)}
    {group === "series" && <>
      <CatalogueInput id="catalogue-ref-prefix" label={t("prefix")} value={form.prefix} required maxLength={32} onChange={(event) => set("prefix", event.target.value)} />
      {numeric("width", 1, 15)}
      {numeric("next_number", 1, 1000000000000000)}
      <CatalogueInput id="catalogue-ref-format" label={t("format")} value={form.format} maxLength={60}
        onChange={(event) => set("format", event.target.value)} />
      <p className="text-xs text-muted-foreground">{t("formatHint")}</p>
      {formatIssue ? <p role="alert" className="text-xs text-destructive">{t(`formatIssues.${formatIssue}`)}</p>
        : <p className="text-xs text-muted-foreground" data-testid="series-format-example">{t(formatByCategory(form.format) ? "formatExampleByCategory" : "formatExample",
          { example: seriesCode({ prefix: form.prefix, width, format: form.format }, formatByCategory(form.format) ? 1 : Number(form.next_number) || 1, "QUI") })}</p>}
      {checkbox("is_default", t("default"), series?.is_default)}
    </>}
    {group === "category" && <>
      {select("default_unit_id", t("unit"), referenceOptions(catalogue.units, form.default_unit_id))}
      {select("default_item_type", t("type"), ["stock", "non_stock", "service"].map((value) => ({ value, label: t(`typeValue.${value}`) })))}
      {select("series_id", t("series"), referenceOptions(catalogue.series, form.series_id))}
      {select("default_warehouse_id", t("defaultDepot"), warehouses.filter((row) => row.status === "active" || row.id === form.default_warehouse_id)
        .map((row) => ({ value: row.id, label: `${row.code} · ${row.name}` })))}
      <AccountSetSelect kind="item" value={form.account_set_id || null} onChange={(value) => set("account_set_id", value ?? "")} />
    </>}
    {checkbox("active", t("active"), form.is_default)}
  </CatalogueFormDialog>;
}

export function InventoryCatalogueSettings() {
  const { t } = useTranslation("common", { keyPrefix: "inventoryCatalogue" });
  const query = useInventoryCatalogue();
  const warehouses = useWarehouses();
  const catalogue = query.isSuccess ? query.data : undefined;
  const canEdit = catalogue?.permissions["inventory.settings"];
  const [form, setForm] = useState<{ group: Group; row?: Reference } | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  function open(button: HTMLButtonElement, group: Group, row?: Reference) {
    trigger.current = button;
    setForm({ group, row });
  }
  if (!catalogue) return <CatalogueReadState pending={query.isPending} error={query.error} onRetry={() => void query.refetch()} />;
  const groups = [
    { group: "series", title: t("seriesList"), rows: catalogue.series },
    { group: "unit", title: t("units"), rows: catalogue.units },
    { group: "category", title: t("categories"), rows: catalogue.categories },
  ] as const;
  return <div className="flex min-w-0 flex-col gap-4">
    <CatalogueReadState error={warehouses.error} onRetry={() => void warehouses.refetch()} />
    {groups.map(({ group, title, rows }) => {
      const columns = [{ label: t("code"), kind: "primary" as const }, { label: t("name") }, { label: t("configuration"), wide: true },
        { label: t("status") }, ...(canEdit ? [{ label: t("actions"), kind: "actions" as const }] : [])];
      return <Card key={group}>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
          <CardTitle>{title}</CardTitle>
          {canEdit && <Button variant="outline" size="sm" disabled={group === "category" && !warehouses.isSuccess} onClick={(event) => open(event.currentTarget, group)}>
            {t("newReference", { name: t(group) })}
          </Button>}
        </CardHeader>
        <CardContent>
          <Table aria-label={title} mobileColumns={columns}>
            <TableHeader><TableRow>{columns.map((column) => <TableHead key={column.label}>{column.label}</TableHead>)}</TableRow></TableHeader>
            <TableBody>{rows.length === 0 ? <TableRow><TableCell colSpan={columns.length}>{t("noReferences")}</TableCell></TableRow> :
              rows.map((row) => <TableRow key={row.id}>
                <TableCell className="[overflow-wrap:anywhere]">{row.code}</TableCell>
                <TableCell className="[overflow-wrap:anywhere]">{row.name}</TableCell>
                <TableCell className="[overflow-wrap:anywhere]">{"prefix" in row
                  ? (row.format ? [row.format, formatByCategory(row.format) ? t("byCategory") : t("next", { count: row.next_number }), row.is_default && t("default")]
                    : [row.prefix, t("digits", { count: row.width }), t("next", { count: row.next_number }), row.is_default && t("default")]).filter(Boolean).join(" · ")
                  : "precision" in row ? t("digits", { count: row.precision })
                    : [catalogue.units.find((unit) => unit.id === row.default_unit_id)?.name,
                      row.default_item_type && t(`typeValue.${row.default_item_type}`),
                      catalogue.series.find((series) => series.id === row.series_id)?.code,
                      warehouses.data?.find((warehouse) => warehouse.id === row.default_warehouse_id)?.code].filter(Boolean).join(" · ") || "—"}</TableCell>
                <TableCell>{t(row.active ? "active" : "inactive")}</TableCell>
                {canEdit && <TableCell><Button type="button" variant="outline" size="sm" aria-label={t("editCode", { code: row.code })}
                  disabled={group === "category" && !warehouses.isSuccess} onClick={(event) => open(event.currentTarget, group, row)}>{t("edit")}</Button></TableCell>}
              </TableRow>)}</TableBody>
          </Table>
        </CardContent>
      </Card>;
    })}
    {form && canEdit && <ReferenceForm {...form} catalogue={catalogue} warehouses={warehouses.data ?? []}
      trigger={trigger} close={() => setForm(null)} />}
  </div>;
}
