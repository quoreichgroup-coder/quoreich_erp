import { StockClosingEntries } from "@/components/StockClosingEntries";
import { StockLedgerReconciliation } from "@/components/StockLedgerReconciliation";
import { Link, useSearchParams } from "react-router-dom";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { useTenantId } from "@/hooks/use-tenant";
import { useTenantInfo } from "@/hooks/use-tenant-currency";
import { useMyAccess } from "@/hooks/use-my-access";
import { useMemberName } from "@/hooks/use-member-name";
import { formatInventoryNumber, inventoryClosePrintSnapshot } from "@/lib/inventory-print";
import { amount, day, LedgerList, quantity, text, TotalBar } from "@/components/ledger-grid";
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
const COUNT_STATUSES = ["draft", "counting", "open", "in_progress", "submitted", "validated", "completed", "closed", "cancelled"];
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
  const memberName = useMemberName();
  const closeMut = useCloseInventoryPeriod();

  // Une alerte de la cloche mène à son article.
  const [params, setParams] = useSearchParams();
  const wantedItem = params.get("item") ?? "";
  const shownLow = wantedItem ? lowStock.filter((a) => a.item_id === wantedItem) : lowStock;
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

  const severity = (a: { free_quantity: number | string; critical: boolean }) => (a.critical ? `${tr("inventory:control.critical")} · ` : "") + tr(Number(a.free_quantity) <= 0 ? "inventory:control.out" : "inventory:control.low");
  const countStatus = (v: { status: string }) => (COUNT_STATUSES.includes(v.status) ? tr(`inventory:control.count_${v.status}`) : v.status);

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
              <LedgerList<(typeof closes)[number]> id="stock-closes" rows={closes} rowKey={(c) => c.id} label={tr("inventory:control.history_table")} empty={tr("inventory:control.no_close")} columns={[
                text("period", tr("inventory:control.h_period"), (c) => c.period, { kind: "primary", cellClassName: "font-mono font-medium" }),
                { key: "closed_at", label: tr("inventory:control.h_closed_at"), text: (c) => formatDateTime(c.closed_at), sort: (c) => c.closed_at },
                text("by", tr("inventory:control.h_by"), (c) => memberName(c.closed_by), { cellClassName: "text-muted-foreground" }),
                text("status", tr("inventory:control.h_status"), () => tr("inventory:control.done"), {
                  cell: () => <Badge variant="outline" className="bg-success/15 text-success text-[10px]">{tr("inventory:control.done")}</Badge> }),
                amount("items", tr("inventory:control.h_items"), (c) => c.items_count),
                { ...amount("value", tr("inventory:control.h_frozen_value"), (c) => Number(c.total_value)),
                  cell: (c) => `${fmt(c.total_value)} ${inventoryClosePrintSnapshot(c.snapshot).currency ?? tr("inventory:control.no_currency")}` },
              ]} />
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
          {wantedItem && <p className="p-4 pb-0 text-sm">{tr("inventory:control.one_item")} <Button variant="outline" size="sm" onClick={() => setParams({}, { replace: true })}>{tr("inventory:control.all_items")}</Button></p>}
          {lowStockQuery.isError ? <Alert variant="destructive"><AlertDescription>{tr("inventory:control.alerts_error")}<Button variant="outline" onClick={() => void lowStockQuery.refetch()}>{tr("inventory:control.retry")}</Button></AlertDescription></Alert> : lsLoading ? (
            <div className="p-6 text-center text-xs text-muted-foreground">{tr("inventory:control.loading")}</div>
          ) : lowStock.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted-foreground">{tr("inventory:control.no_low")}</div>
          ) : (
            <LedgerList<(typeof lowStock)[number]> id="stock-low" rows={shownLow} scope={wantedItem} rowKey={(a) => a.item_id} label={tr("inventory:control.low_stock")} empty={tr("inventory:control.no_low")} columns={[
              text("code", tr("inventory:control.l_code"), (a) => a.code, { kind: "primary", cellClassName: "font-mono text-primary" }),
              text("item", tr("inventory:control.l_item"), (a) => a.name, { wide: true, cellClassName: "font-medium" }),
              quantity("on_hand", tr("inventory:control.l_on_hand"), (a) => a.quantity_on_hand), quantity("available", tr("inventory:control.l_available"), (a) => a.free_quantity), quantity("threshold", tr("inventory:control.l_threshold"), (a) => a.threshold),
              quantity("gap", tr("inventory:control.l_gap"), (a) => a.gap, { cellClassName: "text-right tabular-nums text-destructive" }),
              text("severity", tr("inventory:control.l_severity"), severity, { filter: "values",
                cell: (a) => <Badge variant={a.critical || Number(a.free_quantity) <= 0 ? "destructive" : "secondary"} className="text-[10px]">{severity(a)}</Badge> }),
              { key: "actions", label: tr("inventory:control.l_action"), kind: "actions", pin: "end",
                cell: () => (canReplenish ? <Button asChild variant="outline" size="sm"><Link to="/procurement/transactions">{tr("inventory:control.prepare_purchase")}</Link></Button>
                  : <span className="text-muted-foreground">{tr("inventory:control.to_purchasing")}</span>) },
            ]} />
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
            <LedgerList<(typeof variances)[number]> id="stock-count-variances" rows={variances} rowKey={(v) => v.count_id} label={tr("inventory:control.variances_table")} empty={tr("inventory:control.no_count")} columns={[
              text("number", tr("inventory:control.v_number"), (v) => v.count_number, { kind: "primary", cellClassName: "font-mono text-primary" }),
              day("date", tr("inventory:control.v_date"), (v) => v.count_date),
              text("warehouse", tr("inventory:control.v_warehouse"), (v) => v.warehouse_code, { filter: "values", cellClassName: "font-mono text-muted-foreground" }),
              text("status", tr("inventory:control.v_status"), countStatus, { filter: "values", cell: (v) => <Badge variant="outline" className="text-[10px]">{countStatus(v)}</Badge> }),
              amount("counted", tr("inventory:control.v_counted"), (v) => v.items_checked), amount("matched", tr("inventory:control.v_matched"), (v) => v.items_matched),
              { ...amount<(typeof variances)[number]>("variances", tr("inventory:control.v_variances"), (v) => v.items_variance ?? 0), cell: (v) => (v.items_variance == null ? "—" : fmt(v.items_variance)) },
              { ...amount("gap", tr("inventory:control.v_value_gap_cur", { currency }), (v) => Number(v.total_value_diff)),
                cell: (v) => v.total_value_diff == null ? "—" : <span className={Number(v.total_value_diff) < 0 ? "text-destructive" : "text-success"}>{fmt(v.total_value_diff)}</span> },
            ]} total={(rows) => <TotalBar testId="stock-variances-total" label={`${tr("inventory:control.variances")} : ${rows.length}`}
              values={[[tr("inventory:control.v_value_gap_cur", { currency }), fmt(rows.reduce((sum, v) => sum + Number(v.total_value_diff), 0))]]} />} />
          )}
        </CardContent>
      </Card>
    </PageShell>
  );
}
