import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable } from "@/lib/table-export";
import { formatDate, formatNumber, localIsoDate } from "@/lib/locale-format";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { useDeliveredNotInvoiced, type DeliveredNotInvoiced } from "@/hooks/use-sales-data";

/**
 * Livré non facturé (V452) : livraisons validées à la date, sans facture émise datée au plus de cette date.
 * Le coût est sorti du stock ; le produit n'est pas au grand livre. La même lecture alimente la ligne Ventes
 * de la concordance des livres.
 */
export function SalesDeliveredNotInvoiced() {
  const { t } = useTranslation("sales");
  const today = localIsoDate();
  const [asOf, setAsOf] = useState(today);
  const base = useBaseCurrency();
  const query = useDeliveredNotInvoiced(asOf);
  const rows = query.data ?? [];
  const total = rows.reduce((sum, row) => sum + Number(row.amount), 0);

  const invoiceLabel = (row: DeliveredNotInvoiced) => {
    if (!row.invoice_id) return t("uninvoiced.no_invoice");
    if (row.invoice_status === "draft") return t("uninvoiced.draft", { number: row.invoice_number });
    if (row.invoice_status === "cancelled") return t("uninvoiced.cancelled", { number: row.invoice_number });
    return t("uninvoiced.later", { number: row.invoice_number });
  };

  const exportRows = (format: Parameters<typeof exportTable>[0]) => exportTable(format, rows.map((row) => ({
    livraison: row.dn_number, date: row.delivery_date, client: row.customer_name, commande: row.so_number ?? "",
    quantite: Number(row.quantity), montant: Number(row.amount), facture: invoiceLabel(row) })), [
    { key: "livraison", header: t("uninvoiced.col_delivery") }, { key: "date", header: t("uninvoiced.col_date") },
    { key: "client", header: t("uninvoiced.col_customer") }, { key: "commande", header: t("uninvoiced.col_order") },
    { key: "quantite", header: t("uninvoiced.col_quantity") }, { key: "montant", header: t("uninvoiced.col_amount", { currency: base }) },
    { key: "facture", header: t("uninvoiced.col_invoice") }], `${t("uninvoiced.file")}-${asOf}`, t("uninvoiced.tab"));

  return (
    <Card data-testid="sales-uninvoiced">
      <CardHeader className="flex flex-row flex-wrap items-end justify-between gap-3 pb-3">
        <div className="min-w-0 space-y-1">
          <CardTitle className="text-sm font-semibold">{t("uninvoiced.title")}</CardTitle>
          <p className="max-w-3xl text-xs text-muted-foreground">{t("uninvoiced.help")}</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="sales-uninvoiced-date" className="text-xs">{t("uninvoiced.as_of")}</Label>
            <Input id="sales-uninvoiced-date" type="date" className="h-8 w-40 text-xs" value={asOf} max={today}
              onChange={(event) => setAsOf(event.target.value || today)} />
          </div>
          <ExportMenu size="sm" variant="outline" className="text-xs" data-testid="sales-uninvoiced-export"
            disabled={query.isPending || query.isError || !rows.length} onPick={exportRows}>{t("uninvoiced.export")}</ExportMenu>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {query.isError ? (
          <Alert variant="destructive" className="m-4 w-auto"><AlertDescription className="flex flex-wrap items-center gap-3">
            {t("uninvoiced.error")}
            <Button size="sm" variant="outline" onClick={() => void query.refetch()}>{t("uninvoiced.retry")}</Button>
          </AlertDescription></Alert>
        ) : query.isPending ? (
          <p className="p-4 text-xs text-muted-foreground">{t("uninvoiced.loading")}</p>
        ) : !rows.length ? (
          <p className="p-4 text-xs text-muted-foreground" data-testid="sales-uninvoiced-empty">{t("uninvoiced.empty")}</p>
        ) : (
          <div className="overflow-x-auto">
            <Table aria-label={t("uninvoiced.title")}>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("uninvoiced.col_delivery")}</TableHead>
                  <TableHead>{t("uninvoiced.col_date")}</TableHead>
                  <TableHead>{t("uninvoiced.col_customer")}</TableHead>
                  <TableHead>{t("uninvoiced.col_order")}</TableHead>
                  <TableHead className="text-right">{t("uninvoiced.col_quantity")}</TableHead>
                  <TableHead className="text-right">{t("uninvoiced.col_amount", { currency: base })}</TableHead>
                  <TableHead>{t("uninvoiced.col_invoice")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.dn_id} className="text-xs">
                    <TableCell className="font-mono">{row.dn_number}</TableCell>
                    <TableCell>{formatDate(row.delivery_date)}</TableCell>
                    <TableCell className="font-medium">{row.customer_name}</TableCell>
                    <TableCell className="font-mono text-muted-foreground">{row.so_number ?? ""}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatNumber(Number(row.quantity))}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatNumber(Number(row.amount))}</TableCell>
                    <TableCell className="text-muted-foreground">{invoiceLabel(row)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow className="text-xs font-semibold">
                  <TableCell colSpan={5}>{t("uninvoiced.total")} · {t("uninvoiced.count", { count: rows.length })}</TableCell>
                  <TableCell className="text-right tabular-nums" data-testid="sales-uninvoiced-total">{formatNumber(total)}</TableCell>
                  <TableCell />
                </TableRow>
              </TableFooter>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
