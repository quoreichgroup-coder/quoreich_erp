import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { useRef } from "react";
import { manualPrice, type PriceContext } from "@/lib/document-item-price";
import { InsertResult } from "@/components/notes/InsertResult";
import { useDocumentItems } from "@/hooks/use-document-item-price";
import { DocumentArticlePicker } from "./DocumentArticlePicker";
import { Table } from "@/components/ui/table";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { documentFooter, emptyDocLine, lineAmountText, type DraftDocLine } from "@/lib/document-lines";
import { formatDecimalText } from "@/lib/locale-format";

const fmt = (value: string) => formatDecimalText(value);

/** Smart Notes à côté de la quantité : la précision est celle de l'article choisi. */
function QuantityResult({ line, label, onInsert }: { line: DraftDocLine; label: string; onInsert: (value: string) => void }) {
  const { query } = useDocumentItems("procurement");
  const item = query.data?.find((row) => row.id === line.item_id);
  const precision = line.entry_unit_id ? item?.units?.find((unit) => unit.id === line.entry_unit_id)?.precision : item?.unit_precision;
  return <InsertResult field="procurement.requisition.quantity" label={label} current={line.quantity}
    decimals={precision ?? undefined} suffix={line.price_unit ?? undefined} onInsert={onInsert} />;
}

/**
 * Zone « lignes » et « pied » d'une pièce d'achat : grille libellé / quantité / prix / montant,
 * puis pied calculé (nombre de lignes, quantité, total) en lecture seule.
 */
export function DocumentLinesEditor({ lines, onChange, priceLabel = tr("procurement:shared.unit_price"), items, priceContext, foreign = false, smartNotes = false }: {
  lines: DraftDocLine[];
  onChange: (lines: DraftDocLine[]) => void;
  priceLabel?: string;
  priceContext?: PriceContext;
  foreign?: boolean;
  /** Résultat de Smart Notes proposé à côté de la quantité et du prix : demande d'achat seulement. */
  smartNotes?: boolean;
  items?: { id: string; code: string; name: string; item_type?: string }[];
}) {
  const { t } = useTranslation("procurement");
  const currentLines = useRef(lines);
  currentLines.current = lines;
  const set = (i: number, patch: Partial<DraftDocLine>) => {
    const next = currentLines.current.map((line, index) => index === i ? { ...line, ...patch } : line);
    currentLines.current = next;
    onChange(next);
  };
  const footer = documentFooter(lines, foreign);
  return (
    <div className="relative max-w-full overflow-x-auto rounded-md border border-border" role="region" aria-label={t("lines.document_line_entry")} tabIndex={0}>
      <Table scrollContainer={false} aria-label={t("lines.document_lines")} className="w-full min-w-[36rem] text-sm">
        <thead className="bg-muted/30 text-muted-foreground">
          <tr>
            <th className={`text-left p-2${smartNotes ? " min-w-44" : ""}`}>{t("shared.description")}</th>
            <th className="text-right p-2 w-20">{t("shared.quantity")}</th>
            <th className="text-right p-2 w-32">{priceLabel}</th>
            <th className="text-right p-2 w-32">{t("shared.amount")}</th>
            <th className="w-8"><span className="sr-only">{t("lines.remove_a_line")}</span></th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={i} className="border-t border-border">
              <td className="p-1.5">{priceContext && <DocumentArticlePicker line={l} index={i} context={priceContext} patch={(change) => set(i, change)} />}{!priceContext && items && <select aria-label={t("lines.item_line", { line: i + 1 })}
                className="min-w-0 max-w-full w-full h-8 mb-1 rounded-md border border-input bg-background px-2 text-xs"
                disabled={Boolean(l.requisition_line_id)} value={l.item_id ?? ""} onChange={(e) => {
                  const item = items.find((x) => x.id === e.target.value);
                  set(i, { item_id: item?.id ?? null, ...(item ? { description: item.name } : {}) });
                }}>
                <option value="">{t("lines.free_line_no_item")}</option>
                {l.item_id && !items.some((x) => x.id === l.item_id) && <option value={l.item_id}>{t("lines.linked_item")}</option>}
                {items.map((item) => <option key={item.id} value={item.id}>{item.code} — {item.name}{item.item_type === "service" ? t("lines.service") : item.item_type === "non_stock" ? t("lines.non_stock") : ""}</option>)}
              </select>}<Input aria-label={t("lines.description_line", { line: i + 1 })} className="h-8 text-xs" value={l.description}
                onChange={(e) => set(i, { description: e.target.value })} /></td>
              <td className="p-1.5"><div className="flex items-center has-[button]:min-w-32"><Input aria-label={t("shared.quantity_line", { line: i + 1 })} inputMode="decimal" className="h-8 text-xs text-right"
                value={l.quantity} onChange={(e) => set(i, { quantity: e.target.value })} />
                {smartNotes && <QuantityResult line={l} label={t("shared.quantity_line", { line: i + 1 })} onInsert={(quantity) => set(i, { quantity })} />}</div></td>
              <td className="p-1.5"><div className="flex items-center has-[button]:min-w-40"><Input aria-label={t("lines.line", { price_label: priceLabel, line: i + 1 })} inputMode="decimal" className="h-8 text-xs text-right"
                value={l.unitPrice} onChange={(e) => set(i, manualPrice(e.target.value, priceContext?.currency))} />
                {smartNotes && <InsertResult field="procurement.requisition.unit_price" label={t("lines.line", { price_label: priceLabel, line: i + 1 })} current={l.unitPrice}
                  suffix={priceContext?.currency} onInsert={(value) => set(i, manualPrice(value, priceContext?.currency))} />}</div></td>
              <td className="p-2 text-right tabular-nums">{fmt(lineAmountText(l, foreign))}</td>
              <td className="p-1">
                <Button type="button" variant="ghost" size="sm" className="h-7 px-2" aria-label={t("lines.remove_line", { line: i + 1 })}
                  disabled={lines.length === 1} onClick={() => onChange(lines.filter((_, j) => j !== i))}>
                  <Trash2 className="w-3.5 h-3.5" />
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot className="bg-muted/20">
          <tr className="border-t border-border">
            <td className="p-2">
              <Button type="button" variant="outline" size="sm" className="h-7 text-xs gap-1" data-testid="btn-add-doc-line"
                onClick={() => onChange([...lines, emptyDocLine()])}>
                <Plus className="w-3 h-3" /> {t("lines.add_a_line")}
              </Button>
            </td>
            <td className="p-2 text-right tabular-nums text-muted-foreground" data-testid="doc-footer-quantity">{fmt(footer.totalQuantityText)}</td>
            <td className="p-2 text-right font-medium">{t("lines.total", { count: footer.lineCount })}</td>
            <td className="p-2 text-right tabular-nums font-semibold" data-testid="doc-footer-total">{fmt(footer.totalText)}</td>
            <td />
          </tr>
        </tfoot>
      </Table>
    </div>
  );
}
