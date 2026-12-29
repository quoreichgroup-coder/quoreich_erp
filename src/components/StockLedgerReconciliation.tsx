import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Scale } from "lucide-react";
import { tr } from "@/i18n";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useInventorySettings, useStockAccountReconciliation } from "@/hooks/use-inventory-data";
import { formatMoney, localIsoDate } from "@/lib/locale-format";

/** V570 : valeur du stock et solde du grand livre, compte par compte, à une date choisie. */
export function StockLedgerReconciliation({ currency }: { currency: string }) {
  useTranslation("inventory");
  const [asOf, setAsOf] = useState(localIsoDate());
  const query = useStockAccountReconciliation(asOf);
  const settings = useInventorySettings();
  const periodic = settings.data?.auto_je_on_movement === false;
  const rows = query.data ?? [];
  const money = (v: number) => formatMoney(Number(v), currency);
  const heads = ["gl_account", "gl_stock", "gl_ledger", "gl_pending", "gl_gap", "gl_other", "h_status"].map((k) => tr(`inventory:control.${k}`));

  return <Card className="border-border" data-testid="stock-ledger-reconciliation">
    <CardHeader className="p-4 pb-2">
      <CardTitle className="flex items-center gap-2 text-sm"><Scale className="h-4 w-4 text-primary" aria-hidden="true" />{tr("inventory:control.gl_title")}</CardTitle>
    </CardHeader>
    <CardContent className="space-y-3 p-4 pt-2">
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="stock-gl-date" className="text-xs">{tr("inventory:control.gl_date")}</Label>
          <Input id="stock-gl-date" type="date" max={localIsoDate()} value={asOf} onChange={(e) => setAsOf(e.target.value)} className="h-11 w-full sm:h-9 sm:w-44" />
        </div>
        <p className="min-w-0 flex-1 basis-60 text-xs text-muted-foreground">{tr("inventory:control.gl_help")}</p>
      </div>
      {periodic && <p className="text-xs text-muted-foreground">{tr("inventory:control.gl_periodic")}</p>}
      {query.isError ? <Alert variant="destructive"><AlertDescription>{tr("inventory:control.gl_error")} {query.error.message}{" "}
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>{tr("inventory:control.retry")}</Button></AlertDescription></Alert>
        : query.isPending ? <p role="status" className="py-4 text-xs text-muted-foreground">{tr("inventory:control.loading")}</p>
        : rows.length === 0 ? <p className="py-4 text-xs text-muted-foreground">{tr("inventory:control.gl_empty")}</p>
        : <Table aria-label={tr("inventory:control.gl_table")} className="w-full text-xs" mobileColumns={heads.map((label) => ({ label }))}>
            <TableHeader><TableRow className="border-b border-border bg-muted/30">
              {heads.map((h, i) => <TableHead key={h} className={`px-3 py-2 font-medium text-muted-foreground ${i > 0 && i < 6 ? "text-right" : "text-left"}`}>{h}</TableHead>)}
            </TableRow></TableHeader>
            <TableBody>{rows.map((r) => {
              const ok = Number(r.difference) === 0;
              return <TableRow key={r.account_id} className="border-b border-border hover:bg-muted/20">
                <TableCell className="px-3 py-2"><span className="font-mono">{r.code}</span> {r.name}</TableCell>
                <TableCell className="px-3 py-2 text-right tabular-nums">{money(r.stock_value)}</TableCell>
                <TableCell className="px-3 py-2 text-right tabular-nums">{money(r.ledger)}</TableCell>
                <TableCell className="px-3 py-2 text-right tabular-nums">{money(r.pending)}</TableCell>
                <TableCell className={`px-3 py-2 text-right font-medium tabular-nums ${ok || periodic ? "" : "text-destructive"}`}>{money(r.difference)}</TableCell>
                <TableCell className="px-3 py-2 text-right tabular-nums" title={tr("inventory:control.gl_other_help")}>
                  {Number(r.other_entries) ? tr("inventory:control.gl_other_value", { count: Number(r.other_entries), amount: money(r.other_amount) }) : "—"}</TableCell>
                <TableCell className="px-3 py-2">{periodic ? "—" : <Badge variant={ok ? "outline" : "destructive"} className={ok ? "bg-success/15 text-success" : ""}>
                  {ok ? tr("inventory:control.gl_ok") : tr("inventory:control.gl_ko")}</Badge>}</TableCell>
              </TableRow>;
            })}</TableBody>
          </Table>}
      {rows.some((r) => Number(r.other_entries)) && <p className="text-xs text-muted-foreground">{tr("inventory:control.gl_other_help")}</p>}
    </CardContent>
  </Card>;
}
