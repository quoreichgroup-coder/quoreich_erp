import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Calculator, Loader2 } from "lucide-react";
import { useImportFiles } from "@/components/ImportFiles";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Table } from "@/components/ui/table";
import { useLandedCost, type LandedCostInput } from "@/hooks/use-landed-cost";
import { useMyAccess } from "@/hooks/use-my-access";
import { formatNumber } from "@/lib/locale-format";

const RIGHTS = ["procurement.order", "procurement.requisition", "procurement.import", "procurement.rfq"];
const MODES = ["sea", "air", "road", "rail"] as const;
const fmt = (n: number | null | undefined) => (n == null ? "—" : formatNumber(Number(n), { maximumFractionDigits: 2 }));

/*
 * Coût rendu estimé avant l'achat (V623) : marchandise + frais selon les règles de la société + droits du tarif. Un élément
 * qui manque est nommé : l'estimation incomplète ne passe pas pour un total fiable.
 */
export function LandedCostEstimate({ input, chosenType }: { input: Omit<LandedCostInput, "transport_mode">; chosenType: "" | "local" | "import" }) {
  const { t } = useTranslation("procurement");
  const id = useId();
  const access = useMyAccess();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState("");
  const lines = input.lines.filter((l) => l.description && l.quantity > 0);
  const ready = Boolean(input.supplier_id) && lines.length > 0;
  const estimate = useLandedCost({ ...input, lines, transport_mode: mode || null }, open && ready);
  if (chosenType === "local" || !RIGHTS.some((r) => access.data?.permissions.includes(r))) return null;
  const e = estimate.data;
  const local = e?.supply_type === "local" && chosenType !== "import";
  return <section className="rounded-md border border-border" data-testid="landed-cost">
    <div className="flex flex-wrap items-center justify-between gap-3 p-3">
      <Button type="button" size="sm" variant="outline" className="gap-1.5" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}><Calculator className="size-4" aria-hidden />{t(open ? "landed_cost.hide" : "landed_cost.show")}</Button>
      {open && <div className="flex items-center gap-2"><Label className="text-xs" htmlFor={`${id}-mode`}>{t("import_files.transport")}</Label>
        <select id={`${id}-mode`} className="h-11 min-w-0 rounded-md border border-input bg-background px-2 text-base md:h-8 md:text-xs" value={mode} onChange={(event) => setMode(event.target.value)}>
          <option value="">{t("landed_cost.supplier_mode")}</option>{MODES.map((m) => <option key={m} value={m}>{t(`shared.${m}`)}</option>)}</select></div>}
    </div>
    {open && <div id={id} className="space-y-3 border-t border-border p-3 text-sm" aria-busy={estimate.isFetching || estimate.stale}>
      {!ready ? <p className="text-muted-foreground">{t("landed_cost.not_ready")}</p>
        : estimate.isError ? <div role="alert" className="flex flex-wrap items-center gap-3 text-destructive">{estimate.error.message}<Button type="button" size="sm" variant="outline" onClick={() => void estimate.refetch()}>{t("common:actions.retry")}</Button></div>
        : !e ? <Loader2 className="mx-auto size-5 animate-spin text-muted-foreground" aria-label={t("shared.loading")} />
        : local ? <p className="text-muted-foreground">{t("landed_cost.local")}</p>
        : <div className={estimate.stale ? "space-y-3 opacity-60" : "space-y-3"}>
          {e.gaps.length > 0 && <div role="status" className="rounded-md border border-warning/40 bg-warning/10 p-3" data-testid="landed-cost-gaps">
            <p className="font-medium">{t("landed_cost.incomplete")}</p>
            <ul className="list-disc pl-5">{e.gaps.map((g, i) => <li key={i}>{t(`landed_cost.gap_${g.code}`, { detail: g.detail ?? "" })}</li>)}</ul></div>}
          {e.landed_value != null && <>
            <Table className="w-full text-sm" aria-label={t("landed_cost.costs")} data-testid="landed-cost-costs"><tbody>
              <tr><td className="py-1">{t("landed_cost.goods")}</td><td className="text-right tabular-nums">{fmt(e.goods_value)}</td></tr>
              {e.costs.filter((c) => c.capitalize || c.source === "rule").map((c, i) => <tr key={i} className="border-t border-border/50">
                <td className="py-1">{c.label}<span className="text-xs text-muted-foreground">{[
                  c.source === "tariff" && c.rate != null && ` ${fmt(c.rate)} %`, c.tec != null && t("landed_cost.tec", { tec: fmt(c.tec) }),
                  c.included && t("landed_cost.included", { incoterm: e.incoterm }), !c.capitalize && !c.included && t("landed_cost.expensed"),
                  c.source === "tariff" && !c.is_validated && t("landed_cost.to_confirm")].filter(Boolean).join(" · ")}</span></td>
                <td className="text-right tabular-nums">{fmt(c.amount)}</td></tr>)}
              <tr className="border-t border-border font-semibold"><td className="py-1">{t("landed_cost.total")} ({e.base_currency})</td><td className="text-right tabular-nums" data-testid="landed-cost-total">{fmt(e.landed_value)}</td></tr>
            </tbody></Table>
            <Table className="w-full text-sm" aria-label={t("landed_cost.by_line")} data-testid="landed-cost-lines">
              <thead className="text-xs text-muted-foreground"><tr><th className="text-left">{t("shared.item")}</th><th className="text-right">{t("shared.quantity")}</th>
                <th className="text-right">{t("shared.unit_price")}</th><th className="text-right">{t("import_process.landed_unit_cost")}</th></tr></thead>
              <tbody>{e.lines.map((l) => <tr key={l.n} className="border-t border-border/50"><td className="py-1">{l.label}</td><td className="text-right tabular-nums">{fmt(l.quantity)}</td>
                <td className="text-right tabular-nums">{fmt(l.unit_cost)}</td><td className="text-right font-medium tabular-nums">{fmt(l.landed_unit_cost)}</td></tr>)}</tbody></Table>
            {Number(e.recoverable_tax) > 0 && <p className="text-xs text-muted-foreground">{t("landed_cost.recoverable", { amount: fmt(e.recoverable_tax), currency: e.base_currency })}</p>}
          </>}
          <p className="text-xs text-muted-foreground">{t("landed_cost.note", { incoterm: e.incoterm ?? "—", country: e.country ?? "—" })}</p>
        </div>}
    </div>}
  </section>;
}

/** Commande enregistrée : dès qu'un dossier d'import existe, ses frais font foi ; un second chiffre à côté tromperait. */
export function OrderLandedCost({ po, foreign }: { po: any; foreign: boolean }) {
  const { t } = useTranslation("procurement");
  const files = useImportFiles(po.supply_type === "import");
  if (po.supply_type !== "import" || ["cancelled", "rejected"].includes(po.status) || !files.isSuccess) return null;
  const file = files.data.find((f) => (f.po_ids ?? (f.orders ?? []).map((o: { po_id: string }) => o.po_id)).includes(po.id));
  if (file) return <p className="text-sm" data-testid="po-import-file"><Link className="inline-flex min-h-11 items-center font-medium text-primary underline md:min-h-0"
    to={`/procurement/transactions?tab=imports&file=${file.id}&section=costs`}>{t("landed_cost.see_file", { number: file.file_number })}</Link></p>;
  const rate = Number(po.exchange_rate || 1);
  return <LandedCostEstimate chosenType="import" input={{
    supplier_id: po.supplier_id, currency: foreign ? po.currency : null, exchange_rate: foreign ? rate : null, date: po.order_date, incoterm: po.incoterm || null,
    lines: (po.lines ?? []).map((l: any) => ({ item_id: l.item_id ?? null, description: l.description ?? "", quantity: Number(l.quantity),
      unit_cost: foreign ? Number(l.fx_unit_cost ?? Number(l.unit_cost) / rate) : Number(l.unit_cost) })),
  }} />;
}
