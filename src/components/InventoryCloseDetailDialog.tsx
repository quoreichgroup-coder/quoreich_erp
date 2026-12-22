import { useMemo, type RefObject } from "react";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Download } from "lucide-react";
import { exportToCSV } from "@/lib/csv-export";
import { DocumentPrintButtons } from "@/components/DocumentDetail";
import { formatInventoryNumber as fmt, inventoryCloseDocument, inventoryClosePrintSnapshot } from "@/lib/inventory-print";
import type { InventoryPeriodClose } from "@/hooks/use-inventory-data";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { formatDateTime } from "@/lib/locale-format";

type Props = {
  open: boolean;
  onClose: () => void;
  row: InventoryPeriodClose | null;
  canExport: boolean;
  returnFocusRef: RefObject<HTMLElement | null>;
};

export default function InventoryCloseDetailDialog({ open, onClose, row, canExport, returnFocusRef }: Props) {
  useTranslation("inventory");
  const snapshot = useMemo(() => inventoryClosePrintSnapshot(row?.snapshot), [row]);
  const lines = snapshot.lines;

  if (!row) return null;
  const fileBase = `cloture-stock-${row.period}`;
  const document = inventoryCloseDocument(row);
  const currencyLabel = snapshot.currency ?? tr("inventory:close_detail.no_currency");
  const csvCols = [
    { key: "period", header: tr("inventory:reporting.c_period") }, { key: "currency", header: tr("inventory:reporting.c_frozen_currency") },
    { key: "basis", header: tr("inventory:close_detail.h_basis") }, { key: "as_of", header: tr("inventory:close_detail.h_as_of") },
    { key: "code", header: tr("inventory:reporting.c_code") }, { key: "name", header: tr("inventory:reporting.c_item") }, { key: "category", header: tr("inventory:reporting.c_category") },
    { key: "unit", header: tr("inventory:transactions.c_unit") }, { key: "qty", header: tr("inventory:transactions.c_qty") },
    { key: "unit_cost", header: tr("inventory:close_detail.h_unit_cost", { currency: currencyLabel }) }, { key: "value", header: tr("inventory:close_detail.h_value", { currency: currencyLabel }) },
  ];
  const onCsv = () => {
    if (!canExport) return;
    exportToCSV<Record<string, unknown>>(lines.map((line) => ({ ...line, period: row.period, currency: snapshot.currency,
      basis: snapshot.basis, as_of: snapshot.asOf })), csvCols, fileBase);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent
        className="max-w-5xl focus:outline-none"
        returnFocusRef={returnFocusRef}
        onEscapeKeyDown={(e) => { e.preventDefault(); onClose(); }}
        aria-modal="true"
        role="dialog"
      >
        <DialogHeader>
          <DialogTitle className="text-sm">
            {tr("inventory:close_detail.title", { period: row.period })}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {snapshot.historical ? tr("inventory:close_detail.historical")
              : tr("inventory:close_detail.position", { date: snapshot.asOf, currency: snapshot.currency })}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            <Badge variant="outline" className="text-[11px]">{tr("inventory:close_detail.items", { count: row.items_count })}</Badge>
            <Badge variant="outline" className="text-[11px]">
              {tr("inventory:close_detail.closed_at", { date: formatDateTime(row.closed_at) })}
            </Badge>
          </div>

          {lines.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground border rounded">
              {tr("inventory:close_detail.empty")}
            </div>
          ) : (
            <div className="max-h-96 overflow-y-auto border rounded">
              <Table aria-label={tr("inventory:close_detail.table")}>
                <TableHeader>
                  <TableRow>
                    {document.columns.map((column) => (
                      <TableHead key={column.label} className="text-[10px]">{column.label}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {lines.map((l) => (
                    <TableRow key={l.item_id}>
                      <TableCell className="font-mono text-[10px] text-primary">{l.code}</TableCell>
                      <TableCell className="text-[10px]">{l.name}</TableCell>
                      <TableCell className="text-[10px] text-muted-foreground">{l.category ?? "—"}</TableCell>
                      <TableCell className="text-[10px]">{l.unit || tr("inventory:close_detail.no_unit")}</TableCell>
                      <TableCell className="text-[10px] text-right font-mono">{fmt(l.qty)}</TableCell>
                      <TableCell className="text-[10px] text-right font-mono">{fmt(l.unit_cost)}</TableCell>
                      <TableCell className="text-[10px] text-right font-mono font-medium">{fmt(l.value)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {document.footer.map(([label, value]) => <Badge key={label} variant="outline" className="text-[11px]">{label} : {value}</Badge>)}
          </div>
        </div>

        <DialogFooter>
          <Button
            size="sm"
            variant="outline"
            onClick={onClose}
            autoFocus
            className="focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
          >
            {tr("inventory:close_detail.close")}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!canExport || lines.length === 0}
            onClick={onCsv}
            className="focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
          >
            <Download className="w-3 h-3 mr-1" /> CSV
          </Button>
          <DocumentPrintButtons testId="stock-close-print" excel={false} disabled={!canExport || lines.length === 0}
            build={() => inventoryCloseDocument(row)} />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
