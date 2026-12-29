import { useState } from "react";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useSetStockAccountingMode, useStockModePreview } from "@/hooks/use-inventory-data";
import { useTenantInfo } from "@/hooks/use-tenant-currency";
import { formatMoney, localIsoDate } from "@/lib/locale-format";

/** V570 : changer de régime d'inventaire avec son écriture de régularisation, montrée avant d'être passée. */
export function StockAccountingModeDialog({ permanent, disabled }: { permanent: boolean; disabled: boolean }) {
  useTranslation("inventory");
  const target = !permanent;
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(localIsoDate());
  const [reason, setReason] = useState("");
  const currency = useTenantInfo().data?.currency;
  const preview = useStockModePreview(target, date, open);
  const change = useSetStockAccountingMode();
  const money = (v: number) => (currency ? formatMoney(Number(v), currency) : String(v));
  const lines = (preview.data?.lines ?? []).filter((l) => Number(l.amount) !== 0);
  const heads = [tr("inventory:control.gl_account"), tr("inventory:control.gl_stock"), tr("inventory:control.gl_ledger"), tr("inventory:settings.mode_amount")];

  return <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (next) { setDate(localIsoDate()); setReason(""); change.reset(); } }}>
    <DialogTrigger asChild><Button size="sm" variant="outline" disabled={disabled}>
      {tr(target ? "inventory:settings.mode_change_perm" : "inventory:settings.mode_change_periodic")}</Button></DialogTrigger>
    <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>{tr("inventory:settings.mode_title")}</DialogTitle>
        <DialogDescription>{tr(target ? "inventory:settings.mode_help_perm" : "inventory:settings.mode_help_periodic")}</DialogDescription>
      </DialogHeader>
      <form className="space-y-4" onSubmit={(e) => {
        e.preventDefault();
        if (preview.isSuccess && reason.trim()) change.mutate({ permanent: target, date, reason: reason.trim() }, { onSuccess: () => setOpen(false) });
      }}>
        <div className="grid gap-3 sm:grid-cols-[11rem_1fr]">
          <div className="space-y-1"><Label htmlFor="stock-mode-date">{tr("inventory:settings.mode_date")}</Label>
            <Input id="stock-mode-date" type="date" required max={localIsoDate()} value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor="stock-mode-reason">{tr("inventory:settings.mode_reason")}</Label>
            <Input id="stock-mode-reason" required value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        </div>
        {preview.isError ? <p role="alert" className="text-sm text-destructive">{preview.error.message}</p>
          : preview.isPending ? <p role="status" className="text-sm text-muted-foreground">{tr("inventory:control.loading")}</p>
          : lines.length === 0 ? <p className="text-sm text-muted-foreground">{tr("inventory:settings.mode_none")}</p>
          : <>
              <Table aria-label={tr("inventory:settings.mode_table")} mobileColumns={heads.map((label) => ({ label }))}>
                <TableHeader><TableRow>{heads.map((h, i) => <TableHead key={h} className={i ? "text-right" : ""}>{h}</TableHead>)}</TableRow></TableHeader>
                <TableBody>{lines.map((l) => <TableRow key={l.account_id}>
                  <TableCell>{l.code} {l.name}</TableCell><TableCell className="text-right tabular-nums">{money(l.stock_value)}</TableCell>
                  <TableCell className="text-right tabular-nums">{money(l.ledger)}</TableCell><TableCell className="text-right font-medium tabular-nums">{money(l.amount)}</TableCell>
                </TableRow>)}</TableBody>
              </Table>
              <p className="text-sm text-muted-foreground">{tr("inventory:settings.mode_counterpart", { account: preview.data?.variation_account ?? "—", amount: money(-Number(preview.data?.total ?? 0)) })}</p>
            </>}
        {change.isError && <p role="alert" className="text-sm text-destructive">{change.error.message}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>{tr("inventory:settings.mode_cancel")}</Button>
          <Button type="submit" disabled={!preview.isSuccess || !reason.trim() || change.isPending}>{tr("inventory:settings.mode_confirm")}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}
