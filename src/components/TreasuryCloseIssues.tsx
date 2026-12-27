import { useState } from "react";
import { Link } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { amount, LedgerList, RIGHT, text } from "@/components/ledger-grid";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { useMyAccess } from "@/hooks/use-my-access";
import { useFxPositions, useRevalueAccounts, type CloseIssue, type FxPosition } from "@/hooks/use-treasury-entries";
import { appPrompt } from "@/lib/app-dialogs";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

const fmt = (n: number) => formatNumber(Number(n || 0), { maximumFractionDigits: 2 });

/** Points à régler avant la clôture du mois (V516) : bloquants ou signalés selon le réglage de la société. */
export function TreasuryCloseIssues({ issues, loading }: { issues: CloseIssue[]; loading: boolean }) {
  if (loading) return <Loader2 className="h-4 w-4 animate-spin" />;
  const blocking = issues.some((i) => i.control === "block");
  if (issues.length === 0) return <p role="status" className="text-xs text-success" data-testid="treasury-close-issues">{tr("treasury:issues.none")}</p>;
  return (
    <section aria-label={tr("treasury:issues.title")} data-testid="treasury-close-issues" className="min-w-0 rounded-md border border-border">
      <p className="border-b border-border p-3 text-xs">{blocking ? tr("treasury:issues.blocking") : tr("treasury:issues.warning")}</p>
      <LedgerList<CloseIssue> id="treasury-close-issues" rows={issues} rowKey={(i) => `${i.bank_account_id}-${i.kind}`} rowTestId="treasury-close-issue" label={tr("treasury:issues.title")} empty={tr("treasury:issues.none")}
        columns={[text("account", tr("treasury:common.account"), (i) => i.account_name, { kind: "primary" }), text("label", tr("treasury:issues.point"), (i) => i.label, { wide: true }),
          amount("count", tr("treasury:issues.count"), (i) => Number(i.issues)), amount("amount", tr("treasury:common.amount"), (i) => Number(i.amount)),
          text("since", tr("treasury:issues.since"), (i) => (i.since ? formatDate(i.since) : null)),
          { key: "go", label: tr("treasury:common.action"), kind: "actions", pin: "end", cell: (i) => <Link className="text-primary underline-offset-2 hover:underline" to={i.kind === "cash_not_counted" ? "/treasury/transactions?tab=cash" : "/treasury/control?tab=reconciliation"}>{tr("treasury:issues.fix")}</Link> }]} />
    </section>
  );
}

/** Comptes en devise (V517) : solde, valeur au grand livre et au cours du jour ; l'écart se constate en 676 / 776. */
export function TreasuryFxPositions() {
  const base = useBaseCurrency();
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const { data = [], isPending, error } = useFxPositions(date);
  const { data: access } = useMyAccess();
  const revalue = useRevalueAccounts();
  const canRevalue = (access?.permissions ?? []).includes("currency.revaluation");
  const due = data.filter((p) => Number(p.difference ?? 0) !== 0);
  const ask = async () => {
    const reason = await appPrompt(tr("treasury:fx.reason", { date: formatDate(date) }));
    if (reason?.trim()) revalue.mutate({ date, reason: reason.trim() });
  };
  const optional = (key: string, label: string, of: (p: FxPosition) => number | null) => ({ key, label, ...RIGHT, text: (p: FxPosition) => (of(p) == null ? "" : fmt(of(p)!)), sort: (p: FxPosition) => of(p), cell: (p: FxPosition) => (of(p) == null ? "—" : fmt(of(p)!)) });
  return (
    <section aria-label={tr("treasury:fx.title")} className="space-y-3">
      <p className="text-xs text-muted-foreground">{tr("treasury:fx.help", { base })}</p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1"><Label className="text-xs" htmlFor="fx-date">{tr("treasury:fx.at")}</Label><Input id="fx-date" type="date" className="h-9 text-xs" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        {canRevalue && <Button size="sm" className="text-xs" disabled={due.length === 0 || revalue.isPending} onClick={() => void ask()}>{revalue.isPending && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}{tr("treasury:fx.revalue")}</Button>}
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{(error as Error).message}</p>}
      <div className="card-elevated min-w-0">
        <LedgerList<FxPosition> id="treasury-fx-positions" rows={data} rowKey={(p) => p.bank_account_id} rowTestId="treasury-fx-row" testId="treasury-fx" label={tr("treasury:fx.title")}
          empty={isPending ? <Loader2 className="mx-auto h-4 w-4 animate-spin" /> : tr("treasury:fx.none")}
          columns={[text("account", tr("treasury:common.account"), (p) => p.account_name, { kind: "primary" }), text("currency", tr("treasury:common.currency"), (p) => p.currency), amount("balance", tr("treasury:common.balance"), (p) => Number(p.balance)),
            amount("book", tr("treasury:fx.book_value", { base }), (p) => Number(p.book_value)), optional("rate", tr("treasury:fx.rate"), (p) => p.rate), optional("value", tr("treasury:fx.value_at_rate", { base }), (p) => p.value_at_rate),
            { ...optional("gap", tr("treasury:fx.gap"), (p) => p.difference), cell: (p) => (p.rate == null ? <StatusBadge status="warning" label={tr("treasury:fx.no_rate")} />
              : <span className={Number(p.difference) < 0 ? "text-destructive" : Number(p.difference) > 0 ? "text-success" : undefined}>{fmt(Number(p.difference))}</span>) }]} />
      </div>
    </section>
  );
}
