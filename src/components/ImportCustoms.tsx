import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { apiPatch, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { check, useImportData, useImportMutation } from "@/hooks/use-import-data";
import { supabase } from "@/integrations/supabase/client";
import { TEC } from "@/lib/customs-tec";
import { dutyTotals, type FileCustoms } from "@/lib/import-customs";
import { formatNumber } from "@/lib/locale-format";

const db = supabase as any;
const P = "/api/v1/procurement/import-files";
const fmt = (n: number | string) => formatNumber(Number(n || 0));
const fieldClass = "h-11 w-full rounded-md border border-input bg-background px-2 text-base sm:h-8 sm:text-xs";
const choices = (current: number | null) => [...new Set([...TEC, ...(current == null ? [] : [Number(current)])])].sort((a, b) => a - b);

export const useImportFileCustoms = (id: string) =>
  useImportData<FileCustoms | null>(["import-file-customs", id], `${P}/${id}/customs`, () => db.rpc("import_file_customs", { _file: id }));

/** Douane du dossier : pays, catégorie de chaque article, droits estimés, et le nom de chaque donnée qui manque. */
export function ImportCustoms({ file, editable, base, onEnterActual }: { file: any; editable: boolean; base: string; onEnterActual: (code: string) => void }) {
  const { t } = useTranslation("procurement");
  const id = file.id as string;
  const query = useImportFileCustoms(id);
  const customs = query.data;
  const saved = t("import_files.customs_classification_file_saved");
  const setFile = useImportMutation(async (v: { tec_category?: number | null; destination_country?: string | null }) => isApiEnabled() ? apiPatch(`${P}/${id}`, v)
    : check(db.from("import_files").update(v).eq("id", id).select("id")), saved);
  const setLine = useImportMutation(async (v: { line: string; tec: number | null }) => isApiEnabled() ? apiPut(`${P}/${id}/customs/${v.line}`, { tec: v.tec })
    : check(db.rpc("set_import_line_customs", { _file: id, _po_line: v.line, _tec: v.tec })), saved);
  const estimate = useImportMutation(async (_: void) => isApiEnabled() ? apiPost(`${P}/${id}/customs/estimate`, {})
    : check(db.rpc("estimate_import_duties", { _file: id })), t("import_customs.duties_estimated"));
  const lines = customs?.lines ?? [];
  const duties = dutyTotals(customs?.duties ?? []);
  const busy = setFile.isPending || setLine.isPending;

  return (
    <>
      <section className="space-y-3" data-testid="import-customs">
        <h4 className="text-sm font-semibold">{t("import_files.customs_classification")}</h4>
        <div className="grid grid-cols-1 gap-3 sm:flex sm:flex-wrap sm:items-end">
          <div className="space-y-1"><Label className="block text-xs" htmlFor="imp-file-dest">{t("import_files.customs_clearance_country")}</Label>
            <Input key={file.destination_country ?? ""} id="imp-file-dest" maxLength={2} className="h-11 w-full text-base uppercase sm:h-8 sm:w-24 sm:text-xs" disabled={!editable} defaultValue={file.destination_country ?? ""}
              onBlur={(e) => { const v = e.target.value.trim().toUpperCase(); if (v !== (file.destination_country ?? "") && (v === "" || /^[A-Z]{2}$/.test(v))) setFile.mutate({ destination_country: v || null }); }} /></div>
          <div className="space-y-1"><Label className="block text-xs" htmlFor="imp-file-tec">{t("import_customs.category_unclassified_items")}</Label>
            <select id="imp-file-tec" className={fieldClass} disabled={!editable || busy} value={file.tec_category == null ? "" : String(Number(file.tec_category))}
              onChange={(e) => setFile.mutate({ tec_category: e.target.value === "" ? null : Number(e.target.value) })}>
              <option value="">{t("import_customs.none")}</option>{choices(file.tec_category).map((tec) => <option key={tec} value={tec}>{tec} %</option>)}
            </select></div>
        </div>
        {query.isError && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
          <span>{t("import_customs.unreadable", { message: (query.error as Error).message })}</span>
          <Button size="sm" variant="outline" onClick={() => void query.refetch()}>{t("common:actions.retry")}</Button></div>}
        {customs && lines.length === 0 && <p className="text-sm text-muted-foreground">{t("import_customs.no_lines")}</p>}
        {lines.length > 0 && <>
          <p className="text-xs text-muted-foreground">{t(customs!.basis === "received" ? "import_customs.basis_received" : "import_customs.basis_ordered")}</p>
          <Table aria-label={t("import_customs.lines")} data-testid="import-customs-lines" mobileColumns={[
            { label: t("shared.item"), kind: "primary" }, { label: t("shared.quantity") }, { label: t("import_customs.customs_value", { base }) }, { label: t("import_files.cet_category") }, { label: t("import_customs.duty_rate") }]}>
            <TableHeader><TableRow><TableHead>{t("shared.item")}</TableHead><TableHead className="text-right">{t("shared.quantity")}</TableHead>
              <TableHead className="text-right">{t("import_customs.customs_value", { base })}</TableHead><TableHead>{t("import_files.cet_category")}</TableHead><TableHead className="text-right">{t("import_customs.duty_rate")}</TableHead></TableRow></TableHeader>
            <TableBody>{lines.map((l) => {
              const inherited = l.item_tec ?? file.tec_category;
              return <TableRow key={l.po_line_id}><TableCell>{l.label}<span className="block text-xs text-muted-foreground">{l.po_number}</span></TableCell>
                <TableCell className="tabular-nums md:text-right">{fmt(l.quantity)}</TableCell><TableCell className="tabular-nums md:text-right">{fmt(l.customs_value)}</TableCell>
                <TableCell><select className={fieldClass} aria-label={t("import_customs.category_of", { item: l.label })} disabled={!editable || busy}
                  value={l.tec_source === "line" ? String(Number(l.tec_category)) : ""} onChange={(e) => setLine.mutate({ line: l.po_line_id, tec: e.target.value === "" ? null : Number(e.target.value) })}>
                  <option value="">{inherited == null ? t("import_customs.to_classify") : t(l.item_tec == null ? "import_customs.as_file" : "import_customs.as_item", { rate: Number(inherited) })}</option>
                  {choices(l.tec_category).map((tec) => <option key={tec} value={tec}>{tec} %</option>)}</select></TableCell>
                <TableCell className="tabular-nums md:text-right">{l.duty_rate == null ? "—" : `${formatNumber(Number(l.duty_rate))} %`}</TableCell></TableRow>;
            })}</TableBody>
          </Table></>}
        {!!customs?.gaps.length && lines.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm" data-testid="import-customs-gaps">
          {customs.gaps.map((g) => <li key={g.code}>{t(`import_customs.gap.${g.code}`, { detail: g.detail })}</li>)}</ul>}
      </section>

      {duties.length > 0 && (
        <section className="space-y-2" data-testid="customs-estimate">
          <h4 className="text-sm font-semibold">{t("import_customs.estimated_duties", { country: customs!.country, value: fmt(customs!.customs_value), base })}</h4>
          <Table aria-label={t("import_files.cost_breakdown")} mobileColumns={[
            { label: t("import_customs.duty"), kind: "primary" }, { label: t("import_customs.rate") }, { label: t("shared.amount_2", { base }) }, { label: t("import_customs.treatment") }, { label: "", kind: "actions" }]}>
            <TableHeader><TableRow><TableHead>{t("import_customs.duty")}</TableHead><TableHead className="text-right">{t("import_customs.rate")}</TableHead><TableHead className="text-right">{t("shared.amount_2", { base })}</TableHead>
              <TableHead>{t("import_customs.treatment")}</TableHead><TableHead><span className="sr-only">{t("import_customs.enter_actual")}</span></TableHead></TableRow></TableHeader>
            <TableBody>{duties.map((d) => <TableRow key={d.code}><TableCell>{d.label}</TableCell>
              <TableCell className="tabular-nums md:text-right">{d.rates.map((r) => `${formatNumber(r)} %`).join(", ")}</TableCell><TableCell className="tabular-nums md:text-right">{fmt(d.amount)}</TableCell>
              <TableCell className="text-muted-foreground">{d.capitalize ? t("import_files.stock_cost_2") : t("import_files.recoverable_vat_4452")}{d.is_validated ? "" : t("import_files.rate_to_be_confirmed")}</TableCell>
              <TableCell className="text-right">{editable && d.capitalize && <Button size="sm" variant="ghost" className="h-11 sm:h-8" onClick={() => onEnterActual(d.code)}
                aria-label={t("import_customs.enter_actual_of", { duty: d.label })}>{t("import_customs.enter_actual")}</Button>}</TableCell></TableRow>)}</TableBody>
          </Table>
          {editable && <Button size="sm" variant="outline" className="h-11 sm:h-8" onClick={() => estimate.mutate()} disabled={estimate.isPending}>{t("import_files.add_estimated_duties_file")}</Button>}
          <p className="text-xs text-muted-foreground">{t("import_customs.estimate_note")}</p>
        </section>
      )}
    </>
  );
}
