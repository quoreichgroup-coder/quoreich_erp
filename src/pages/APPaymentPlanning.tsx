import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useMemo, useRef, useState } from "react";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { SettlementDialog } from "@/components/SettlementDialog";
import { cn } from "@/lib/utils";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { Wallet, Calendar, TrendingDown, Shield } from "lucide-react";
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { useAPInvoices, useAPPaymentMethods, useSuppliers } from "@/hooks/use-ap-data";
import { useTreasuryAccounts } from "@/hooks/use-treasury-accounts";
import { useMyAccess } from "@/hooks/use-my-access";
import {
  availableCash, dueState, DUE_STATE_LABELS, methodOptions, outflowTimeline, payableInvoices, planningTotals, type DueState,
} from "@/lib/ap-payment-planning";

const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });
const dateFr = (iso: string) => formatDate(iso);
const STATE_BADGE: Record<DueState, string> = { overdue: "error", week: "warning", month: "info", later: "Current" };

/**
 * Planification des paiements fournisseurs (BL-PRC-10) : factures approuvées restant dues, trésorerie réelle
 * des comptes actifs, mode de paiement par défaut des paramètres AP ; « Payer » ouvre le règlement par tiers
 * (V36), qui refuse un montant supérieur au reste dû et un double paiement.
 */
export default function APPaymentPlanning() {
  useTranslation("payables");
  const base = useBaseCurrency();
  const today = new Date().toISOString().slice(0, 10);
  const { data: invoices = [], isPending, isError, error } = useAPInvoices();
  const { data: suppliers = [] } = useSuppliers();
  const treasury = useTreasuryAccounts();
  const methods = useAPPaymentMethods();
  const { data: access } = useMyAccess();
  const canPay = (access?.permissions ?? []).includes("ap.pay");
  const [payInv, setPayInv] = useState<{ id: string; supplier_id: string } | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);

  const items = useMemo(() => payableInvoices(invoices as any[]), [invoices]);
  const totals = useMemo(() => planningTotals(items, today), [items, today]);
  const cash = useMemo(() => availableCash(treasury.data ?? [], base), [treasury.data, base]);
  const timeline = useMemo(() => outflowTimeline(items, today), [items, today]);
  const defaultMethod = useMemo(() => methodOptions(methods.data)[0]?.label ?? "—", [methods.data]);
  const margin = Math.round((cash.amount - totals.dueMonth) * 100) / 100;
  const cashKnown = treasury.isSuccess;

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("payables:planning.breadcrumb_finance"), href: "/" }, { label: tr("payables:planning.breadcrumb_payables"), href: "/payables" }, { label: tr("payables:planning.title") }]} />
      <PageHeader title={tr("payables:planning.title")} />
      <GuidanceBanner title={tr("payables:planning.title")} description={tr("payables:planning.banner")} />

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { key: "week", label: tr("payables:planning.kpi_week"), value: `${fmt(totals.dueWeek)} ${base}`, icon: Calendar, color: "text-destructive" },
          { key: "month", label: tr("payables:planning.kpi_month"), value: `${fmt(totals.dueMonth)} ${base}`, icon: TrendingDown, color: "text-warning" },
          { key: "cash", label: tr("payables:planning.kpi_cash"), value: cashKnown ? `${fmt(cash.amount)} ${base}` : treasury.isError ? tr("payables:planning.unavailable") : "…", icon: Wallet, color: "text-success",
            hint: cashKnown ? [tr("payables:planning.cash_accounts", { count: cash.accounts, currency: base }),
              cash.foreignAccounts ? tr("payables:planning.cash_foreign", { count: cash.foreignAccounts }) : ""].filter(Boolean).join(" · ") : undefined },
          { key: "margin", label: tr("payables:planning.kpi_margin"), value: cashKnown ? `${fmt(margin)} ${base}` : "…", icon: Shield, color: margin >= 0 ? "text-success" : "text-destructive" },
        ].map((card) => (
          <div key={card.key} className="card-elevated p-4" data-testid={`ap-planning-${card.key}`}>
            <div className="flex flex-wrap items-center justify-between mb-2 gap-2">
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">{card.label}</p>
              <card.icon className={cn("w-4 h-4", card.color)} />
            </div>
            <p className="text-lg font-semibold tabular-nums text-foreground">{card.value}</p>
            {card.hint && <p className="text-[10px] text-muted-foreground mt-1">{card.hint}</p>}
          </div>
        ))}
      </div>

      {isPending ? (
        <div className="flex items-center justify-center py-12 text-sm text-muted-foreground" role="status">{tr("payables:planning.loading")}</div>
      ) : isError ? (
        <div className="py-12 text-center text-sm text-destructive" role="alert">{tr("payables:planning.invoices_unavailable", { message: (error as Error)?.message ?? "" })}</div>
      ) : (
        <>
          <div className="card-elevated overflow-hidden">
            <div className="p-3 border-b border-border flex flex-wrap justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-foreground">{tr("payables:planning.schedule")}</p>
                <p className="text-[10px] text-muted-foreground mt-0.5">{tr("payables:planning.schedule_hint", { count: items.length, method: defaultMethod })}</p>
              </div>
              <p className="text-xs tabular-nums">{tr("payables:planning.total_due")} <span className="font-semibold">{fmt(totals.total)} {base}</span></p>
            </div>
            <div className="overflow-x-auto">
              <Table aria-label={tr("payables:planning.schedule")} className="data-table">
                <thead>
                  <tr>
                    <th>{tr("payables:planning.col_supplier")}</th>
                    <th>{tr("payables:planning.col_invoice")}</th>
                    <th>{tr("payables:planning.col_due")}</th>
                    <th>{tr("payables:planning.col_state")}</th>
                    <th className="text-right">{tr("payables:planning.col_outstanding", { currency: base })}</th>
                    <th><span className="sr-only">{tr("payables:planning.col_actions")}</span></th>
                  </tr>
                </thead>
                <tbody>
                  {items.length === 0 ? (
                    <tr><td colSpan={6} className="text-center py-6 text-muted-foreground">{tr("payables:planning.empty")}</td></tr>
                  ) : items.map((inv) => {
                    const state = dueState(inv.due_date, today);
                    return (
                      <tr key={inv.id}>
                        <td className="font-medium text-foreground">{inv.supplier_name}</td>
                        <td className="tabular-nums text-muted-foreground">{inv.invoice_number}</td>
                        <td className={cn("tabular-nums", state === "overdue" && "text-destructive font-medium")}>{dateFr(inv.due_date)}</td>
                        <td><StatusBadge status={STATE_BADGE[state]} label={DUE_STATE_LABELS[state]} /></td>
                        <td className="text-right tabular-nums font-medium">{fmt(inv.outstanding)}</td>
                        <td className="text-right">
                          {canPay && (
                            <Button size="sm" variant="outline" className="h-7 text-xs" aria-label={tr("payables:planning.pay_label", { number: inv.invoice_number })}
                              onClick={(e) => { trigger.current = e.currentTarget; setPayInv({ id: inv.id, supplier_id: inv.supplier_id }); }}>
                              {tr("payables:planning.pay")}
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>
          </div>

          {timeline.length > 0 && (
            <div className="card-elevated p-4">
              <p className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium mb-4">{tr("payables:planning.chart_title")}</p>
              <div className="h-[280px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={timeline}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis dataKey="date" tickFormatter={dateFr} tick={{ fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 10 }} axisLine={false} tickLine={false} tickFormatter={(v) => fmt(v)} width={90} />
                    <Tooltip labelFormatter={(l) => dateFr(String(l))}
                      formatter={(value: number, name: string) => [`${fmt(value)} ${base}`, name === "cumulative" ? tr("payables:planning.cumulative") : tr("payables:planning.daily")]}
                      contentStyle={{ fontSize: 11, borderRadius: 6, border: "1px solid hsl(var(--border))" }} />
                    <Area type="monotone" dataKey="cumulative" stroke="hsl(var(--destructive))" fill="hsl(var(--destructive) / 0.15)" strokeWidth={2} name="cumulative" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}
        </>
      )}

      <SettlementDialog
        returnFocusRef={trigger}
        kind="ap"
        open={payInv !== null}
        onClose={() => setPayInv(null)}
        parties={suppliers as any[]}
        invoices={invoices as any[]}
        initialPartyId={payInv?.supplier_id}
        initialInvoiceId={payInv?.id}
      />
    </PageShell>
  );
}
