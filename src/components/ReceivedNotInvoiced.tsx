import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, type MobileTableColumn } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/StatusBadge";
import { ExportMenu } from "@/components/ExportMenu";
import { PaginationBar } from "@/components/DataTableControls";
import { useTableFeatures } from "@/hooks/use-table-features";
import { useReceivedNotInvoiced } from "@/hooks/use-procurement-data";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { exportTable } from "@/lib/table-export";

/*
 * Reçu non facturé (V415) : ce qui a été reçu, net des retours, et qu'aucune facture soumise ou approuvée ne couvre.
 * L'alerte suit le seuil « réception → facture » des paramètres d'approvisionnement.
 */
const columns: MobileTableColumn[] = lazyValue(() => [{ label: tr("procurement:shared.order"), kind: "primary" }, { label: tr("procurement:shared.supplier"), wide: true }, { label: tr("procurement:received_not_invoiced.received_on") },
  { label: tr("procurement:received_not_invoiced.waiting") }, { label: tr("procurement:received_not_invoiced.still_invoiced_excl_vat") }, { label: tr("procurement:received_not_invoiced.invoices_being_entered") }, { label: tr("procurement:shared.status_2") }]);
const montant = (n: number) => formatNumber(Number(n));
const etat = (overdue: boolean) => (overdue ? tr("procurement:received_not_invoiced.invoice_expected") : tr("procurement:received_not_invoiced.within_the_time_limit"));

export function ReceivedNotInvoicedPanel() {
  const { t } = useTranslation("procurement");
  const query = useReceivedNotInvoiced();
  const base = useBaseCurrency();
  const [lateOnly, setLateOnly] = useState(false);
  const rows = useMemo(() => query.data ?? [], [query.data]);
  const late = rows.filter((r) => r.overdue).length;
  const shown = useMemo(() => (lateOnly ? rows.filter((r) => r.overdue) : rows), [rows, lateOnly]);
  const table = useTableFeatures({ data: shown, initialSort: { key: "waiting_since", direction: "asc" } });
  const total = shown.reduce((s, r) => s + Number(r.amount_to_invoice), 0);

  return (
    <Card className="border-border">
      <CardHeader className="min-w-0 p-4 pb-2 items-start justify-between gap-3 space-y-0 sm:flex-row sm:flex-wrap">
        <div>
          <CardTitle className="text-sm">{t("received_not_invoiced.received_not_invoiced")}</CardTitle>
          <p className="text-[11px] text-muted-foreground" data-testid="rni-total">
            {t("received_not_invoiced.still_invoiced_excl_vat_2", { total: montant(total), base, alert: rows[0] ? t("received_not_invoiced.alert_more_than_day_after", { count: rows[0].threshold_days }) : "" })}
          </p>
        </div>
        <div className="flex min-w-0 max-w-full items-center gap-2 flex-wrap">
          <Button size="sm" variant={lateOnly ? "default" : "outline"} aria-pressed={lateOnly} onClick={() => setLateOnly((v) => !v)}>
            {t("received_not_invoiced.invoices_expected", { late })}
          </Button>
          <ExportMenu size="sm" variant="outline" className="px-2 text-xs" disabled={query.isPending || query.isError || !shown.length}
            onPick={(f) => exportTable(f, shown.map((r) => ({
              commande: r.po_number, fournisseur: r.supplier_name ?? "", reception: r.waiting_since, attente: r.days_waiting,
              montant: Number(r.amount_to_invoice), saisie: r.invoices_in_entry, etat: etat(r.overdue),
            })), [{ key: "commande", header: t("shared.order") }, { key: "fournisseur", header: t("shared.supplier") }, { key: "reception", header: t("received_not_invoiced.received_on") },
              { key: "attente", header: t("received_not_invoiced.waiting_d") }, { key: "montant", header: t("received_not_invoiced.still_invoiced_excl_vat_3", { base }) },
              { key: "saisie", header: t("received_not_invoiced.invoices_being_entered") }, { key: "etat", header: t("shared.status_2") }], "recu-non-facture", t("received_not_invoiced.received_not_invoiced"))}>{t("shared.export")}</ExportMenu>
        </div>
      </CardHeader>
      <CardContent className="p-4 pt-2">
        <Table aria-label={t("received_not_invoiced.orders_received_not_invoiced")} mobileColumns={columns}>
          <TableHeader><TableRow>
            <TableHead>{t("shared.order")}</TableHead><TableHead>{t("shared.supplier")}</TableHead><TableHead>{t("received_not_invoiced.received_on")}</TableHead><TableHead className="text-right">{t("received_not_invoiced.waiting")}</TableHead>
            <TableHead className="text-right">{t("received_not_invoiced.still_invoiced_excl_vat")}</TableHead><TableHead className="text-right">{t("received_not_invoiced.invoices_being_entered")}</TableHead><TableHead>{t("shared.status_2")}</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {table.pagedData.length === 0 ? (
              <TableRow><TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">
                {query.isError ? t("shared.loading_unavailable") : query.isPending ? t("shared.loading") : t("received_not_invoiced.everything_received_has_been_invoiced")}
              </TableCell></TableRow>
            ) : table.pagedData.map((r) => (
              <TableRow key={r.po_id} data-testid="rni-row">
                <TableCell className="font-mono text-xs">{r.po_number}</TableCell>
                <TableCell className="text-xs">{r.supplier_name ?? "—"}</TableCell>
                <TableCell className="text-xs tabular-nums">{formatDate(r.waiting_since)}</TableCell>
                <TableCell className="text-xs tabular-nums md:text-right">{t("received_not_invoiced.d", { days_waiting: r.days_waiting })}</TableCell>
                <TableCell className="text-xs tabular-nums md:text-right">{montant(r.amount_to_invoice)}</TableCell>
                <TableCell className="text-xs tabular-nums md:text-right">{r.invoices_in_entry || "—"}</TableCell>
                <TableCell><StatusBadge status={r.overdue ? "warning" : "success"} label={etat(r.overdue)} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <PaginationBar page={table.page} totalPages={table.totalPages} totalItems={table.totalItems} pageSize={table.pageSize} onPageChange={table.setPage} />
      </CardContent>
    </Card>
  );
}
