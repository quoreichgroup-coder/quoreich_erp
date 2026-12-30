import { useState } from "react";
import { useTranslation } from "react-i18next";
import { apiPost, isApiEnabled } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table } from "@/components/ui/table";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { check, useImportData, useImportMutation } from "@/hooks/use-import-data";
import { supabase } from "@/integrations/supabase/client";
import { appConfirm } from "@/lib/app-dialogs";
import { formatDate, formatNumber } from "@/lib/locale-format";

const db = supabase as any;
const P = "/api/v1/procurement";
const fmt = (n: unknown) => formatNumber(Number(n || 0));

export interface ImportAdjustment { id: string; type_label?: string; type?: { label: string }; description: string; amount: number; status: "pending" | "allocated"; allocation_date: string | null }

/** Factures et avoirs arrivés après la répartition (V638). */
export const useImportAdjustments = (fileId: string) => useImportData<ImportAdjustment[]>(["import-file-adjustments", fileId], `${P}/import-files/${fileId}/cost-adjustments`,
  () => db.from("import_file_adjustments").select("*, type:landed_cost_types(label)").eq("import_file_id", fileId).order("created_at"));

/** Frais saisi à la main et facturé : l'utilisateur dit s'il s'agit du même. */
export function ImportCostDuplicates({ fileId, canEdit }: { fileId: string; canEdit: boolean }) {
  const { t } = useTranslation("procurement");
  const base = useBaseCurrency();
  const { data } = useImportData<{ id: string; type_label: string; manual_amount: number; invoiced_amount: number }[]>(["import-cost-duplicates", fileId],
    `${P}/import-files/${fileId}/cost-duplicates`, () => db.rpc("import_cost_duplicates", { _file: fileId }));
  const resolve = useImportMutation(async (v: { id: string; replace: boolean }) => isApiEnabled() ? apiPost(`${P}/import-costs/${v.id}/resolve`, { replace: v.replace })
    : check(db.rpc("resolve_import_cost_duplicate", { _id: v.id, _replace: v.replace })), t("import_costs.choice_saved"));
  if (!data?.length) return null;
  return (
    <section className="space-y-2" data-testid="import-cost-duplicates">
      {data.map((d) => (
        <div key={d.id} role="status" className="flex flex-wrap items-center gap-2 rounded-md border border-warning/50 bg-warning/10 p-3 text-xs">
          <p className="min-w-0 flex-1 basis-60">{t("import_costs.duplicate", { type: d.type_label, manual: fmt(d.manual_amount), invoiced: fmt(d.invoiced_amount), base })}</p>
          {canEdit && <>
            <Button size="sm" className="h-8 text-xs" disabled={resolve.isPending} onClick={() => resolve.mutate({ id: d.id, replace: true })}>{t("import_costs.replace")}</Button>
            <Button size="sm" variant="outline" className="h-8 text-xs" disabled={resolve.isPending} onClick={() => resolve.mutate({ id: d.id, replace: false })}>{t("import_costs.keep_both")}</Button>
          </>}
        </div>
      ))}
    </section>
  );
}

/** Compléments d'un dossier réparti : la part encore en stock va au coût, le reste demeure en charge. */
export function ImportCostAdjustments({ fileId, canEdit }: { fileId: string; canEdit: boolean }) {
  const { t } = useTranslation("procurement");
  const { data } = useImportAdjustments(fileId);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const allocate = useImportMutation(async (d: string) => isApiEnabled() ? apiPost(`${P}/import-files/${fileId}/cost-adjustments/allocate`, { date: d })
    : check(db.rpc("allocate_import_adjustments", { _file: fileId, _date: d })), t("import_costs.adjustments_allocated"));
  if (!data?.length) return null;
  const pending = data.filter((a) => a.status === "pending");
  return (
    <section className="space-y-2" data-testid="import-cost-adjustments">
      <p className="text-xs font-medium">{t("import_costs.adjustments")}</p>
      <p className="text-xs text-muted-foreground">{t("import_costs.adjustments_help")}</p>
      <Table aria-label={t("import_costs.adjustments")} className="w-full text-xs">
        <thead className="text-muted-foreground"><tr><th className="text-left">{t("shared.type")}</th><th className="text-left">{t("shared.description")}</th>
          <th className="text-left">{t("shared.status_2")}</th><th className="text-right">{t("import_files.amount_excl_vat")}</th></tr></thead>
        <tbody>{data.map((a) => <tr key={a.id} className="border-t border-border/50" data-testid="import-adjustment-row"><td>{a.type_label ?? a.type?.label ?? "—"}</td><td>{a.description}</td>
          <td>{a.status === "pending" ? t("import_costs.to_allocate") : t("import_costs.allocated_on", { date: formatDate(a.allocation_date ?? "") })}</td>
          <td className="text-right tabular-nums">{fmt(a.amount)}</td></tr>)}</tbody>
      </Table>
      {canEdit && pending.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:flex sm:flex-wrap sm:items-end">
          <div className="space-y-1"><Label className="block text-xs" htmlFor="imp-adj-date">{t("import_files.allocation_date")}</Label>
            <Input id="imp-adj-date" type="date" className="h-8 w-full text-xs sm:w-40" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <Button size="sm" className="h-8 text-xs" data-testid="import-adjust-allocate" disabled={allocate.isPending || !date}
            onClick={async () => { if (await appConfirm(t("import_costs.confirm_allocate"))) allocate.mutate(date); }}>{t("import_costs.allocate_adjustments")}</Button>
        </div>
      )}
    </section>
  );
}
