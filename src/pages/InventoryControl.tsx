import { StockClosingEntries } from "@/components/StockClosingEntries";
import { StockLedgerReconciliation } from "@/components/StockLedgerReconciliation";
import { Link } from "react-router-dom";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useTenantId } from "@/hooks/use-tenant";
import { useTenantInfo } from "@/hooks/use-tenant-currency";
import { useMyAccess } from "@/hooks/use-my-access";
import { formatInventoryNumber, inventoryClosePrintSnapshot } from "@/lib/inventory-print";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useMemo, useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AlertTriangle, ClipboardCheck, Lock, CheckCircle2, CalendarClock, Loader2 } from "lucide-react";
import {
  useMyInventoryRoles,
  useLowStockAlerts,
  useInventoryVariance,
  useInventoryPeriodCloses,
  useCloseInventoryPeriod,
} from "@/hooks/use-inventory-data";
import { actionTooltip, canDo } from "@/lib/inventory-roles";
import { isValidPeriod, closeMessage } from "@/lib/inventory-close";
import { toast } from "sonner";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { formatDateTime } from "@/lib/locale-format";

const fmt = formatInventoryNumber;
const COUNT_STATUSES = ["draft", "open", "in_progress", "submitted", "validated", "completed", "closed", "cancelled"];
const currentPeriod = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

export default function InventoryControl() {
  const { data: tenantId } = useTenantId();
  return <InventoryControlContent key={tenantId} />;
}
function InventoryControlContent() {
  useTranslation("inventory");
  const company = useTenantInfo();
  const currency = company.data?.currency;
  const { data: access } = useMyAccess();
  const canReplenish = access?.permissions.includes("procurement.view");
  const { data: perms } = useMyInventoryRoles();
  const canClose = canDo(perms, "close");

  const lowStockQuery = useLowStockAlerts();
  const { data: lowStock = [], isLoading: lsLoading } = lowStockQuery;
  const varianceQuery = useInventoryVariance();
  const { data: variances = [], isLoading: vLoading } = varianceQuery;
  const closesQuery = useInventoryPeriodCloses();
  const { data: closes = [], isLoading: cLoading } = closesQuery;
  const closeMut = useCloseInventoryPeriod();

  const [period, setPeriod] = useState(currentPeriod());
  const alreadyClosed = useMemo(() => closes.some((c) => c.period === period), [closes, period]);
  const periodValid = isValidPeriod(period);

  const onClose = () => {
    if (!canClose) { toast.error(closeMessage("forbidden", period)); return; }
    if (!periodValid) { toast.error(closeMessage("invalid_period", period)); return; }
    if (alreadyClosed) { toast.info(closeMessage("idempotent", period)); return; }
    closeMut.mutate(period);
  };

  const status: "closed" | "running" | "pending" | "invalid" =
    !periodValid ? "invalid"
    : closeMut.isPending ? "running"
    : alreadyClosed ? "closed"
    : "pending";
  const statusBadge =
    status === "closed"  ? <Badge variant="outline" className="bg-success/15 text-success text-[10px]">{tr("inventory:control.done")}</Badge> :
    status === "running" ? <Badge variant="outline" className="bg-warning/15 text-warning text-[10px] gap-1"><Loader2 className="w-2.5 h-2.5 animate-spin" />{tr("inventory:control.running")}</Badge> :
    status === "invalid" ? <Badge variant="destructive" className="text-[10px]">{tr("inventory:control.invalid")}</Badge> :
                           <Badge variant="outline" className="text-[10px]">{tr("inventory:control.to_close")}</Badge>;

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("inventory:control.bc_stocks") }, { label: tr("inventory:control.bc_module"), href: "/inventory" }, { label: tr("inventory:control.bc_control") }]} />
      <GuidanceBanner
        title={tr("inventory:control.banner_title")}
        description={tr("inventory:control.banner_text")}
      />

      <PageHeader title={tr("inventory:control.title")} />

      {/* Period close */}
      <Card className="border-border">
        <CardHeader className="p-4 pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-primary" />{tr("inventory:control.monthly_close")}
            <span className="ml-auto">{statusBadge}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="p-4 pt-2">
          <div className="flex items-end gap-3 flex-wrap">
            <div className="space-y-1">
              <Label className="text-[10px] uppercase tracking-wider text-muted-foreground">{tr("inventory:control.period")}</Label>
              <Input aria-label={tr("inventory:control.period")}
                value={period}
                onChange={(e) => setPeriod(e.target.value)}
                placeholder="2026-06"
                className="h-11 w-full text-base font-mono sm:h-9 sm:w-40 sm:text-sm"
                pattern="\d{4}-(0[1-9]|1[0-2])"
                aria-invalid={!periodValid}
              />
            </div>
            <Button
              size="sm" onClick={onClose}
              disabled={!canClose || !periodValid || closeMut.isPending || alreadyClosed || closesQuery.isError || closesQuery.isLoading}
              className="gap-1.5"
              title={
                !canClose ? closeMessage("forbidden", period) :
                !periodValid ? closeMessage("invalid_period", period) :
                alreadyClosed ? closeMessage("idempotent", period) :
                tr("inventory:control.close_title")
              }
            >
              {!canClose && <Lock className="w-3 h-3" />}
              {alreadyClosed ? <CheckCircle2 className="w-3 h-3" /> : null}
              {closeMut.isPending ? <Loader2 className="w-3 h-3 animate-spin" /> : null}
              {closeMut.isPending ? tr("inventory:control.closing") : alreadyClosed ? tr("inventory:control.already_closed") : tr("inventory:control.close")}
            </Button>
            <div className="text-[11px] text-muted-foreground flex flex-col gap-0.5">
              {!canClose && <span>{closeMessage("forbidden", period)}</span>}
              {canClose && !periodValid && <span className="text-destructive">{closeMessage("invalid_period", period)}</span>}
              {canClose && periodValid && alreadyClosed && <span>{closeMessage("idempotent", period)}</span>}
              {closeMut.isError && <span className="text-destructive">{tr("inventory:control.backend_error", { message: closeMut.error?.message ?? "" })}</span>}
            </div>
          </div>

          <div className="mt-4">
            <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">{tr("inventory:control.history")}</h3>
            {closesQuery.isError ? <Alert variant="destructive"><AlertDescription>{tr("inventory:control.closes_error")}<Button variant="outline" onClick={() => void closesQuery.refetch()}>{tr("inventory:control.retry")}</Button></AlertDescription></Alert> : cLoading ? (
              <div className="text-xs text-muted-foreground py-4">{tr("inventory:control.loading")}</div>
            ) : closes.length === 0 ? (
              <div className="text-xs text-muted-foreground py-4">{tr("inventory:control.no_close")}</div>
            ) : (
              <Table mobileColumns={[{ label: tr("inventory:control.h_period") }, { label: tr("inventory:control.h_closed_at") }, { label: tr("inventory:control.h_by") }, { label: tr("inventory:control.h_status") }, { label: tr("inventory:control.h_items") }, { label: tr("inventory:control.h_frozen_value") }]} aria-label={tr("inventory:control.history_table")} className="w-full text-xs">
                <TableHeader><TableRow className="border-b border-border bg-muted/30">
                  {[tr("inventory:control.h_period"), tr("inventory:control.h_closed_at"), tr("inventory:control.h_by"), tr("inventory:control.h_status"), tr("inventory:control.h_items"), tr("inventory:control.h_frozen_value")].map((h) =>
                    <TableHead key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</TableHead>)}
                </TableRow></TableHeader>
                <TableBody>{closes.map((c) => (
                  <TableRow key={c.id} className="border-b border-border hover:bg-muted/20">
                    <TableCell className="px-3 py-2 font-mono font-medium">{c.period}</TableCell>
                    <TableCell className="px-3 py-2 text-muted-foreground">{formatDateTime(c.closed_at)}</TableCell>
                    <TableCell className="px-3 py-2 font-mono text-[10px] text-muted-foreground">{c.closed_by?.slice(0, 8) ?? "—"}</TableCell>
                    <TableCell className="px-3 py-2"><Badge variant="outline" className="bg-success/15 text-success text-[10px]">{tr("inventory:control.done")}</Badge></TableCell>
                    <TableCell className="px-3 py-2 text-right font-mono">{c.items_count}</TableCell>
                    <TableCell className="px-3 py-2 text-right font-mono font-medium">{fmt(c.total_value)} {inventoryClosePrintSnapshot(c.snapshot).currency ?? tr("inventory:control.no_currency")}</TableCell>
                  </TableRow>
                ))}</TableBody>
              </Table>
            )}
          </div>
        </CardContent>
      </Card>

      {currency && <StockClosingEntries currency={currency} />}
      {currency && <StockLedgerReconciliation currency={currency} />}

      {/* Low stock alerts */}
      <Card className="border-border">
        <CardHeader className="p-4 pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-destructive" />{tr("inventory:control.low_stock")}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {lowStockQuery.isError ? <Alert variant="destructive"><AlertDescription>{tr("inventory:control.alerts_error")}<Button variant="outline" onClick={() => void lowStockQuery.refetch()}>{tr("inventory:control.retry")}</Button></AlertDescription></Alert> : lsLoading ? (
            <div className="p-6 text-center text-xs text-muted-foreground">{tr("inventory:control.loading")}</div>
          ) : lowStock.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground">{tr("inventory:control.no_low")}</div>
          ) : (
            <Table mobileColumns={[{ label: tr("inventory:control.l_code") }, { label: tr("inventory:control.l_item") }, { label: tr("inventory:control.l_available") }, { label: tr("inventory:control.l_threshold") }, { label: tr("inventory:control.l_gap") }, { label: tr("inventory:control.l_severity") }, { label: tr("inventory:control.l_action") }]} aria-label={tr("inventory:control.low_stock")} className="w-full text-xs">
              <TableHeader><TableRow className="border-b border-border bg-muted/30">
                {[tr("inventory:control.l_code"), tr("inventory:control.l_item"), tr("inventory:control.l_available"), tr("inventory:control.l_threshold"), tr("inventory:control.l_gap"), tr("inventory:control.l_severity"), tr("inventory:control.l_action")].map((h) =>
                  <TableHead key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</TableHead>)}
              </TableRow></TableHeader>
              <TableBody>{lowStock.map((a) => {
                const isOut = Number(a.quantity_on_hand) <= 0;
                return (
                  <TableRow key={a.item_id} className="border-b border-border hover:bg-muted/20">
                    <TableCell className="px-3 py-2 font-mono text-primary">{a.code}</TableCell>
                    <TableCell className="px-3 py-2 font-medium">{a.name}</TableCell>
                    <TableCell className={`px-3 py-2 text-right font-mono ${isOut ? "text-destructive font-medium" : ""}`}>{fmt(a.quantity_on_hand)}</TableCell>
                    <TableCell className="px-3 py-2 text-right font-mono">{fmt(a.threshold)}</TableCell>
                    <TableCell className="px-3 py-2 text-right font-mono text-destructive">{fmt(a.gap)}</TableCell>
                    <TableCell className="px-3 py-2">
                      <Badge variant={isOut ? "destructive" : "secondary"} className="text-[10px]">
                        {isOut ? tr("inventory:control.out") : tr("inventory:control.low")}
                      </Badge>
                    </TableCell>
                    <TableCell className="px-3 py-2">
                      {canReplenish ? <Button asChild variant="outline" size="sm"><Link to="/procurement/transactions">{tr("inventory:control.prepare_purchase")}</Link></Button>
                        : <span className="text-muted-foreground">{tr("inventory:control.to_purchasing")}</span>}
                    </TableCell>
                  </TableRow>
                );
              })}</TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Variance from real inventory counts */}
      <Card className="border-border">
        <CardHeader className="p-4 pb-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <ClipboardCheck className="w-4 h-4 text-primary" />{tr("inventory:control.variances")}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {varianceQuery.isError || !currency ? <Alert variant="destructive"><AlertDescription>{tr("inventory:control.variances_error")}<Button variant="outline" onClick={() => { void varianceQuery.refetch(); void company.refetch(); }}>{tr("inventory:control.retry")}</Button></AlertDescription></Alert> : vLoading ? (
            <div className="p-6 text-center text-xs text-muted-foreground">{tr("inventory:control.loading")}</div>
          ) : variances.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground">{tr("inventory:control.no_count")}</div>
          ) : (
            <Table mobileColumns={[{ label: tr("inventory:control.v_number") }, { label: tr("inventory:control.v_date") }, { label: tr("inventory:control.v_warehouse") }, { label: tr("inventory:control.v_status") }, { label: tr("inventory:control.v_counted") }, { label: tr("inventory:control.v_matched") }, { label: tr("inventory:control.v_variances") }, { label: tr("inventory:control.v_value_gap") }]} aria-label={tr("inventory:control.variances_table")} className="w-full text-xs">
              <TableHeader><TableRow className="border-b border-border bg-muted/30">
                {[tr("inventory:control.v_number"), tr("inventory:control.v_date"), tr("inventory:control.v_warehouse"), tr("inventory:control.v_status"), tr("inventory:control.v_counted"), tr("inventory:control.v_matched"), tr("inventory:control.v_variances"), tr("inventory:control.v_value_gap_cur", { currency })].map((h) =>
                  <TableHead key={h} className="px-3 py-2 text-left font-medium text-muted-foreground">{h}</TableHead>)}
              </TableRow></TableHeader>
              <TableBody>{variances.map((v) => (
                <TableRow key={v.count_id} className="border-b border-border hover:bg-muted/20">
                  <TableCell className="px-3 py-2 font-mono text-primary">{v.count_number}</TableCell>
                  <TableCell className="px-3 py-2">{v.count_date}</TableCell>
                  <TableCell className="px-3 py-2 font-mono text-muted-foreground">{v.warehouse_code ?? "—"}</TableCell>
                  <TableCell className="px-3 py-2">
                    <Badge variant="outline" className="text-[10px]">{COUNT_STATUSES.includes(v.status) ? tr(`inventory:control.count_${v.status}`) : v.status}</Badge>
                  </TableCell>
                  <TableCell className="px-3 py-2 text-right font-mono">{v.items_checked}</TableCell>
                  <TableCell className="px-3 py-2 text-right font-mono text-success">{v.items_matched}</TableCell>
                  <TableCell className="px-3 py-2 text-right font-mono text-destructive font-medium">{v.items_variance}</TableCell>
                  <TableCell className={`px-3 py-2 text-right font-mono ${Number(v.total_value_diff) < 0 ? "text-destructive" : "text-success"}`}>
                    {fmt(v.total_value_diff)}
                  </TableCell>
                </TableRow>
              ))}</TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </PageShell>
  );
}
