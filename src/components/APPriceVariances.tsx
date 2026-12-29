import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAPPriceVariances } from "@/hooks/use-ap-invoice-lines";
import { formatDate } from "@/lib/locale-format";

const t = (key: string) => tr(`payables:price_variance.${key}`);

/** V574 : ce que l'écart de prix de la facture est devenu ; rien à l'écran quand la société le garde en charge. */
export function APPriceVariances({ invoiceId, money }: { invoiceId: string; money: (n: number) => string }) {
  useTranslation("payables");
  const { data, error } = useAPPriceVariances(invoiceId);
  if (error) return <p role="alert" className="text-sm text-destructive">{error.message}</p>;
  if (!data?.length) return null;
  return <section className="space-y-2" data-testid="ap-price-variances">
    <h3 className="text-sm font-semibold">{t("title")}</h3>
    <div className="overflow-x-auto"><Table>
      <TableHeader><TableRow><TableHead className="text-xs">{t("item")}</TableHead><TableHead className="text-xs">{t("receipt")}</TableHead><TableHead className="text-right text-xs">{t("variance")}</TableHead>
        <TableHead className="text-right text-xs">{t("to_stock")}</TableHead><TableHead className="text-right text-xs">{t("in_expense")}</TableHead><TableHead className="text-xs">{t("entry")}</TableHead></TableRow></TableHeader>
      <TableBody>{data.map((v) => <TableRow key={v.id}>
        <TableCell className="min-w-40 text-sm">{v.item?.code} {v.item?.name}{v.credit_note_id ? ` · ${t("credit")}` : ""}</TableCell>
        <TableCell className="whitespace-nowrap text-sm">{v.receipt?.gr_number}</TableCell>
        <TableCell className="whitespace-nowrap text-right text-sm tabular-nums">{money(Number(v.variance))}</TableCell>
        <TableCell className="whitespace-nowrap text-right text-sm tabular-nums">{money(Number(v.to_stock))}</TableCell>
        <TableCell className="whitespace-nowrap text-right text-sm tabular-nums">{money(Number(v.variance) - Number(v.to_stock))}</TableCell>
        <TableCell className="min-w-32 text-sm">{v.entry?.piece_number ? `${v.entry.piece_number} · ${formatDate(v.effective_date)}` : v.note ? t(`note_${v.note}`) : Number(v.to_stock) === 0 ? t("note_gone") : t("note_periodic")}</TableCell>
      </TableRow>)}</TableBody>
    </Table></div>
  </section>;
}
