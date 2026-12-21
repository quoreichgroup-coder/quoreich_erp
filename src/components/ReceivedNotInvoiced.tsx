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
const columns: MobileTableColumn[] = [{ label: "Commande", kind: "primary" }, { label: "Fournisseur", wide: true }, { label: "Reçue le" },
  { label: "Attente" }, { label: "Reste à facturer HT" }, { label: "Factures en saisie" }, { label: "État" }];
const montant = (n: number) => Number(n).toLocaleString("fr-FR", { maximumFractionDigits: 2 });
const jour = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("fr-FR");
const etat = (overdue: boolean) => (overdue ? "Facture attendue" : "Dans le délai");

export function ReceivedNotInvoicedPanel() {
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
          <CardTitle className="text-sm">Reçu non facturé</CardTitle>
          <p className="text-[11px] text-muted-foreground" data-testid="rni-total">
            Reste à facturer HT : {montant(total)} {base}{rows[0] ? ` · alerte au-delà de ${rows[0].threshold_days} j après la réception` : ""}
          </p>
        </div>
        <div className="flex min-w-0 max-w-full items-center gap-2 flex-wrap">
          <Button size="sm" variant={lateOnly ? "default" : "outline"} aria-pressed={lateOnly} onClick={() => setLateOnly((v) => !v)}>
            Factures attendues ({late})
          </Button>
          <ExportMenu size="sm" variant="outline" className="px-2 text-xs" disabled={query.isPending || query.isError || !shown.length}
            onPick={(f) => exportTable(f, shown.map((r) => ({
              commande: r.po_number, fournisseur: r.supplier_name ?? "", reception: r.waiting_since, attente: r.days_waiting,
              montant: Number(r.amount_to_invoice), saisie: r.invoices_in_entry, etat: etat(r.overdue),
            })), [{ key: "commande", header: "Commande" }, { key: "fournisseur", header: "Fournisseur" }, { key: "reception", header: "Reçue le" },
              { key: "attente", header: "Attente (j)" }, { key: "montant", header: `Reste à facturer HT (${base})` },
              { key: "saisie", header: "Factures en saisie" }, { key: "etat", header: "État" }], "recu-non-facture", "Reçu non facturé")}>Exporter</ExportMenu>
        </div>
      </CardHeader>
      <CardContent className="p-4 pt-2">
        <Table aria-label="Commandes reçues non facturées" mobileColumns={columns}>
          <TableHeader><TableRow>
            <TableHead>Commande</TableHead><TableHead>Fournisseur</TableHead><TableHead>Reçue le</TableHead><TableHead className="text-right">Attente</TableHead>
            <TableHead className="text-right">Reste à facturer HT</TableHead><TableHead className="text-right">Factures en saisie</TableHead><TableHead>État</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {table.pagedData.length === 0 ? (
              <TableRow><TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">
                {query.isError ? "Chargement indisponible." : query.isPending ? "Chargement…" : "Tout ce qui a été reçu est facturé"}
              </TableCell></TableRow>
            ) : table.pagedData.map((r) => (
              <TableRow key={r.po_id} data-testid="rni-row">
                <TableCell className="font-mono text-xs">{r.po_number}</TableCell>
                <TableCell className="text-xs">{r.supplier_name ?? "—"}</TableCell>
                <TableCell className="text-xs tabular-nums">{jour(r.waiting_since)}</TableCell>
                <TableCell className="text-xs tabular-nums md:text-right">{r.days_waiting} j</TableCell>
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
