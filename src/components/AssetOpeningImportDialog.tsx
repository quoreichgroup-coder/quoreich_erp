import { useMemo, useState } from "react";
import Papa from "papaparse";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table } from "@/components/ui/table";
import { useImportAssetOpeningBalances } from "@/hooks/use-asset-data";

type Category = { id: string; name: string };
type ParsedRow = { line: number; row: Record<string, string>; errors: string[] };
const HEADERS = ["asset_code", "name", "category_name", "acquisition_date", "acquisition_cost", "salvage_value", "useful_life_months", "depreciation_method", "in_service_date", "opening_accumulated", "opening_date", "location"];

function csvDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function AssetOpeningImportDialog({ open, onOpenChange, categories, existingCodes, canCreate }: {
  open: boolean; onOpenChange: (open: boolean) => void; categories: Category[]; existingCodes: string[]; canCreate: boolean;
}) {
  const { t } = useTranslation("assets");
  const [rows, setRows] = useState<ParsedRow[]>([]);
  // Des codes, traduits à l'affichage : les messages suivent la langue courante. `raw` = message du lecteur CSV.
  const [error, setError] = useState<{ key?: string; raw?: string } | null>(null);
  const [filename, setFilename] = useState("");
  const importing = useImportAssetOpeningBalances();
  const categoryByName = useMemo(() => new Map(categories.map(c => [c.name.trim().toLowerCase(), c.id])), [categories]);
  const valid = rows.filter(row => row.errors.length === 0);
  const invalidCount = rows.length - valid.length;
  const reset = () => { setRows([]); setError(null); setFilename(""); };

  const parse = (file: File) => {
    setFilename(file.name); setError(null); setRows([]);
    Papa.parse<Record<string, string>>(file, { header: true, skipEmptyLines: true,
      complete: result => {
        if (result.errors.length) setError({ raw: result.errors.map(item => item.message).join(" · ") });
        const fields = result.meta.fields ?? [];
        if (!fields.length) { setError({ key: "opening.headers_required" }); return; }
        const codes = new Set(existingCodes.map(code => code.trim().toLowerCase()));
        const batchCodes = new Set<string>();
        const parsed = result.data.map((source, index): ParsedRow => {
          const values = Object.fromEntries(Object.entries(source).map(([key, value]) => [key.trim().toLowerCase(), String(value ?? "").trim()]));
          const errors: string[] = [];
          const categoryId = categoryByName.get((values.category_name ?? "").toLowerCase());
          const code = (values.asset_code ?? "").toLowerCase();
          if (!values.name) errors.push("name_required");
          if (!categoryId) errors.push("category_unknown");
          if (!csvDate(values.acquisition_date ?? "")) errors.push("acquisition_date_invalid");
          if (!(Number(values.acquisition_cost) > 0)) errors.push("cost_required");
          if (values.salvage_value && Number(values.salvage_value) < 0) errors.push("salvage_negative");
          if (values.useful_life_months && !(Number(values.useful_life_months) > 0)) errors.push("life_invalid");
          if (values.depreciation_method && !["straight_line", "declining_balance"].includes(values.depreciation_method)) errors.push("method_invalid");
          if (values.in_service_date && !csvDate(values.in_service_date)) errors.push("in_service_invalid");
          if (values.opening_accumulated && Number(values.opening_accumulated) < 0) errors.push("accumulated_negative");
          if (Number(values.opening_accumulated) > 0 && !csvDate(values.opening_date ?? "")) errors.push("opening_date_required");
          if (values.opening_date && !csvDate(values.opening_date)) errors.push("opening_date_invalid");
          if (code && (codes.has(code) || batchCodes.has(code))) errors.push("code_duplicate");
          if (code) batchCodes.add(code);
          const row: Record<string, string> = { ...values, category_id: categoryId ?? "" };
          delete row.category_name;
          return { line: index + 2, row, errors };
        });
        if (result.data.length > 500) setError({ key: "opening.too_many" });
        setRows(parsed);
      },
    });
  };

  const downloadTemplate = () => {
    const csv = Papa.unparse({ fields: HEADERS, data: [] });
    const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = t("opening.template_filename"); anchor.click(); URL.revokeObjectURL(url);
  };

  return <Dialog open={open} onOpenChange={value => { if (!value) reset(); onOpenChange(value); }}><DialogContent className="max-w-4xl max-h-[90dvh] overflow-y-auto">
    <DialogHeader><DialogTitle>{t("opening.title")}</DialogTitle></DialogHeader>
    <div className="space-y-3 text-sm">
      <p className="text-muted-foreground">{t("opening.instructions")}</p>
      <div className="flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" onClick={downloadTemplate}>{t("opening.download_template")}</Button><Button asChild size="sm" variant="outline"><label className="cursor-pointer">{t("opening.choose_csv")}<input className="sr-only" type="file" accept=".csv,text/csv" onChange={event => { const file = event.target.files?.[0]; if (file) parse(file); event.currentTarget.value = ""; }} /></label></Button></div>
      {error && <p role="alert" className="text-destructive">{error.key ? t(error.key) : error.raw}</p>}
      {filename && <p className="text-xs text-muted-foreground">{t("opening.summary", { file: filename, ready: valid.length, invalid: invalidCount })}</p>}
      {rows.length > 0 && <div className="max-h-72 overflow-auto rounded border"><Table aria-label={t("opening.preview_table")} className="min-w-[34rem] text-xs"><thead><tr className="bg-muted text-left"><th className="p-2">{t("opening.col_line")}</th><th className="p-2">{t("opening.col_code")}</th><th className="p-2">{t("opening.col_name")}</th><th className="p-2">{t("opening.col_acquisition")}</th><th className="p-2">{t("opening.col_result")}</th></tr></thead><tbody>{rows.map(item => <tr key={item.line} className="border-t"><td className="p-2">{item.line}</td><td className="p-2 font-mono">{item.row.asset_code || t("opening.generated")}</td><td className="p-2">{item.row.name}</td><td className="p-2">{item.row.acquisition_date} · {item.row.acquisition_cost}</td><td className="p-2">{item.errors.length ? item.errors.map(code => t(`opening.errors.${code}`)).join(" · ") : t("opening.ready")}</td></tr>)}</tbody></Table></div>}
    </div>
    <DialogFooter><Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t("opening.close")}</Button><Button type="button" disabled={!canCreate || Boolean(error) || valid.length === 0 || invalidCount > 0 || rows.length > 500 || importing.isPending} onClick={() => importing.mutate(valid.map(item => item.row), { onSuccess: () => { reset(); onOpenChange(false); } })}>{importing.isPending ? t("opening.importing") : t("opening.import_assets", { total: valid.length })}</Button></DialogFooter>
  </DialogContent></Dialog>;
}
