import { useRef } from "react";
import { decimalPrice, decimalWireValue, manualPrice, priceSnapshot, type PriceContext } from "@/lib/document-item-price";
import { DocumentArticlePicker } from "./DocumentArticlePicker";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { emptyLine, invoiceTotals, type DraftLine, type TaxCode } from "@/lib/invoice-lines";
import { useTranslation } from "react-i18next";
import { useLocaleFormat } from "@/hooks/use-locale-format";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";

/*
 * Lignes d'une pièce commerciale (facture client, devis, commande) : libellé, quantité, prix,
 * remise, code TVA, HT de la ligne ; et pied HT / TVA / TTC. Le calcul affiché est celui de la base
 * (compute_ar_invoice_line, V21 ; lignes de vente, V43) : la base recalcule et fait foi.
 */
export function CommercialLinesEditor({
  lines, onChange, taxCodes, priceContext, testId = "invoice-lines", linePrefix = "invoice-line",
}: {
  lines: DraftLine[];
  onChange: (lines: DraftLine[]) => void;
  taxCodes: TaxCode[];
  priceContext?: PriceContext;
  testId?: string;
  linePrefix?: string;
}) {
  const { t } = useTranslation("documents");
  const f = useLocaleFormat();
  const active = taxCodes.filter((code) => code.active);
  const { amounts } = invoiceTotals(lines, taxCodes, priceContext);
  const currentLines = useRef(lines);
  currentLines.current = lines;
  const setLine = (i: number, patch: Partial<DraftLine>) => {
    const next = currentLines.current.map((line, index) => index === i ? { ...line, ...patch } : line);
    currentLines.current = next;
    onChange(next);
  };
  return (
    <div className="space-y-2" data-testid={testId}>
      <div className="relative max-w-full md:overflow-x-auto" role="region" aria-label={t("lines.regionLabel")} tabIndex={0}>
        <Table scrollContainer={false} aria-label={t("lines.tableLabel")} className="w-full text-xs md:min-w-[40rem]" mobileColumns={[
          { label: t("lines.description"), kind: "primary" }, { label: t("lines.quantity") }, { label: t("lines.unit_price") }, { label: t("lines.discount") },
          { label: t("lines.vat") }, { label: t("lines.net"), wide: true }, { label: "", kind: "actions" }]}>
          <TableHeader>
            <TableRow>
              <TableHead className="h-8 px-0 pr-2 font-medium md:min-w-40">{t("lines.description")}</TableHead>
              <TableHead className="h-8 px-0 pr-2 font-medium text-right w-16 lg:w-20">{t("lines.quantity")}</TableHead>
              <TableHead className="h-8 px-0 pr-2 font-medium text-right w-24 lg:w-28">{t("lines.unit_price")}</TableHead>
              <TableHead className="h-8 px-0 pr-2 font-medium text-right w-20">{t("lines.discount")}</TableHead>
              <TableHead className="h-8 px-0 pr-2 font-medium w-28 lg:w-32">{t("lines.vat")}</TableHead>
              <TableHead className="h-8 px-0 pr-2 font-medium text-right w-20 lg:w-28">{t("lines.net")}</TableHead>
              <TableHead className="h-8 w-8 px-0"><span className="sr-only">{t("lines.remove")}</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {lines.map((l, i) => (
              <TableRow key={i} className="border-b border-border/50" data-testid={`${linePrefix}-${i + 1}`}>
                <TableCell className="px-0 py-1 pr-2">{priceContext && <DocumentArticlePicker line={l} index={i} context={priceContext} patch={(change) => setLine(i, change)} />}<Input aria-label={t("lines.description_n", { n: i + 1 })} className="h-8 text-xs" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} /></TableCell>
                <TableCell className="px-0 py-1 pr-2"><Input aria-label={t("lines.quantity_n", { n: i + 1 })} inputMode="decimal" className="h-8 text-xs text-right" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} /></TableCell>
                <TableCell className="px-0 py-1 pr-2"><Input aria-label={t("lines.unit_price_n", { n: i + 1 })} inputMode="decimal" className="h-8 text-xs text-right" value={l.unitPrice} onChange={(e) => setLine(i, manualPrice(e.target.value, priceContext?.currency))} /></TableCell>
                <TableCell className="px-0 py-1 pr-2"><Input aria-label={t("lines.discount_n", { n: i + 1 })} inputMode="decimal" placeholder="0" className="h-8 text-xs text-right" value={l.discountPct} onChange={(e) => setLine(i, { discountPct: e.target.value })} /></TableCell>
                <TableCell className="px-0 py-1 pr-2">
                  <select aria-label={t("lines.vat_n", { n: i + 1 })} className="min-w-0 max-w-full w-full h-8 px-2 rounded-md border border-input bg-background text-xs" value={l.taxCodeId} onChange={(e) => setLine(i, { taxCodeId: e.target.value })}>
                    <option value="">{t("lines.no_vat")}</option>
                    {active.map((code) => <option key={code.id} value={code.id}>{code.code} · {f.number(code.rate)} %</option>)}
                  </select>
                </TableCell>
                <TableCell className="px-0 py-1 pr-2 text-right tabular-nums max-md:text-left max-md:font-semibold">{amounts[i]?.valid ? f.decimal(amounts[i].netText) : "—"}</TableCell>
                <TableCell className="px-0 py-1 text-right">
                  <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" aria-label={t("lines.remove_n", { n: i + 1 })}
                    disabled={lines.length === 1} onClick={() => onChange(lines.filter((_, k) => k !== i))}>×</Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <Button type="button" variant="outline" size="sm" className="h-7 text-xs gap-1" data-testid="btn-add-line"
        onClick={() => onChange([...lines, emptyLine(lines[lines.length - 1]?.taxCodeId ?? "")])}>
        <Plus className="w-3 h-3" /> {t("lines.add")}
      </Button>
      {active.length === 0 && (
        <p className="text-xs text-muted-foreground">{t("lines.no_tax_codes")}</p>
      )}
    </div>
  );
}

/** `currency` : devise de la pièce ; à défaut, celle de la société (jamais déduite de la langue). */
export function CommercialTotals({ lines, taxCodes, testId, currency, priceContext }: {
  lines: DraftLine[]; taxCodes: TaxCode[]; testId?: string; currency?: string; priceContext?: PriceContext;
}) {
  const { subtotalText, taxText, totalText } = invoiceTotals(lines, taxCodes, priceContext);
  const { t } = useTranslation("documents");
  const f = useLocaleFormat();
  const companyCurrency = useTenantCurrency();
  const code = currency ?? (priceContext?.currency || companyCurrency);
  return (
    <div className="bg-muted/30 rounded p-3 text-xs" data-testid={testId}>
      <div className="flex flex-wrap justify-between gap-2"><span>{t("lines.subtotal")}</span><span className="tabular-nums">{f.decimal(subtotalText)} {code}</span></div>
      <div className="flex flex-wrap justify-between gap-2"><span>{t("lines.vat")}</span><span className="tabular-nums">{f.decimal(taxText)} {code}</span></div>
      <div className="flex flex-wrap justify-between gap-2 font-medium border-t border-border mt-1.5 pt-1.5"><span>{t("lines.total")}</span><span className="tabular-nums">{f.decimal(totalText)} {code}</span></div>
    </div>
  );
}

/** Lignes saisies → charge utile des fonctions de vente (V43). */
export function toSalesLines(lines: DraftLine[]) {
  return lines.map((l) => ({
    description: l.description.trim(),
    quantity: decimalWireValue(l.quantity),
    ...priceSnapshot(l),
    unit_price: decimalPrice(l.unitPrice),
    discount_pct: l.discountPct.trim() === "" ? 0 : decimalWireValue(l.discountPct),
    tax_code_id: l.taxCodeId || null,
  }));
}
