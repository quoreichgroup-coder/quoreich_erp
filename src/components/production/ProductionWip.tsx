import { useState } from "react";
import i18next from "i18next";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { day as dayColumn, LedgerList, RIGHT, text } from "@/components/ledger-grid";
import type { GridColumn } from "@/components/maintenance/common/grid";
import { productionKeys, productionOrderRequest as rpc } from "@/api/production";
import { productionOrderWrite } from "@/api/production-order-write";

type Num = number | string;
interface WipRow { order_id: string; number: string; item_code: string; item_name: string; issued: Num; returned: Num; activity: Num; received: Num; value: Num }
interface WipPreview { tenant_id: string; date: string; rows: WipRow[]; anomalies?: WipRow[]; total: Num; posted: boolean; month_over: boolean }
interface WipRun { id: string; wip_date: string; total: Num; orders: number; entry_piece: string | null; reversal_piece: string | null; actor_name: string | null;
  stale: boolean; cancelled_at: string | null; cancel_reason: string | null; cancelled_by_name: string | null }

const pad = (n: number) => String(n).padStart(2, "0");
const previousMonth = () => { const d = new Date(); d.setDate(0); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
/** Dernier jour du mois « AAAA-MM » : la base ne comptabilise l'en-cours qu'à cette date (V552). */
const lastDay = (month: string) => { const [y, m] = month.split("-").map(Number); return `${month}-${pad(new Date(y, m, 0).getDate())}`; };
const money = (v: Num) => new Intl.NumberFormat(i18next.language, { maximumFractionDigits: 2 }).format(Number(v));

/** En-cours de fabrication à la fin d'un mois (V382, V552) : aperçu, écriture contre-passée le lendemain, annulation avec motif. */
export function ProductionWip({ tenant, canPost }: { tenant: string; canPost: boolean }) {
  const { t } = useTranslation("production");
  const client = useQueryClient();
  const [month, setMonth] = useState(previousMonth());
  const valid = /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
  const day = valid ? lastDay(month) : "";
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const scope = [...productionKeys.scope(tenant), "orders", "wip"];
  const preview = useQuery({ queryKey: [...scope, "preview", day], enabled: valid,
    queryFn: () => rpc<WipPreview>(tenant, "wip_preview", { date: day }), retry: false });
  const runs = useQuery({ queryKey: [...scope, "runs"], queryFn: () => rpc<{ rows: WipRun[] }>(tenant, "wip_runs"), retry: false });
  async function write(action: "wip_post" | "wip_cancel", data: Record<string, unknown>) {
    setPending(true); setError("");
    try {
      await productionOrderWrite(tenant, action, data);
      setCancelling(null); setReason("");
      await client.invalidateQueries({ queryKey: scope });
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setPending(false); }
  }
  const p = preview.data;
  const moneyColumn = <T,>(key: string, label: string, of: (row: T) => Num): GridColumn<T> => ({ key, label, ...RIGHT, text: r => money(of(r)), sort: r => Number(of(r)) });
  const stateOf = (r: WipRun) => t(r.cancelled_at ? "orders.wip.cancelledState" : r.stale ? "orders.wip.stale" : "orders.wip.postedState");
  return <Card>
    <CardHeader><CardTitle>{t("orders.wip.title")}</CardTitle>
      <p className="text-sm text-muted-foreground">{t("orders.wip.help")}</p></CardHeader>
    <CardContent className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm">{t("orders.wip.date")}
          <Input id="production-wip-month" type="month" value={month} onChange={e => setMonth(e.target.value)} /></label>
        {canPost && p && <Button disabled={pending || p.posted || !p.month_over || Number(p.total) <= 0} onClick={() => write("wip_post", { date: day })}>{t("orders.wip.post")}</Button>}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {preview.isError ? <p role="alert">{preview.error.message}</p> : !p ? <p role="status">{t("orders.loading")}</p> : <>
        <p className="text-sm">{t("orders.wip.total", { total: money(p.total) })}{p.posted && ` · ${t("orders.wip.alreadyPosted")}`}</p>
        {canPost && !p.month_over && <p className="text-sm text-muted-foreground">{t("orders.wip.monthNotOver")}</p>}
        {p.rows.length > 0 && <LedgerList<WipRow> id="prod-wip" rows={p.rows} rowKey={r => r.order_id} scope={day} label={t("orders.wip.title")} empty="—" columns={[
          text("number", t("orders.number"), r => r.number, { kind: "primary" }),
          text("item", t("orders.item"), r => `${r.item_code} · ${r.item_name}`, { wide: true }),
          moneyColumn("issued", t("orders.issued"), r => r.issued), moneyColumn("returned", t("orders.returned"), r => r.returned),
          moneyColumn("activity", t("orders.activity"), r => r.activity), moneyColumn("received", t("orders.received"), r => r.received),
          moneyColumn("value", t("orders.wip.value"), r => r.value),
        ]} />}
        {!!p.anomalies?.length && <section role="status" className="space-y-1 rounded-md border border-warning p-3 text-sm">
          <h3 className="font-semibold">{t("orders.wip.negativeTitle", { count: p.anomalies.length })}</h3>
          <p className="text-muted-foreground">{t("orders.wip.negativeHelp")}</p>
          <ul className="space-y-1">{p.anomalies.map(r => <li key={r.order_id}>
            {t("orders.wip.negativeRow", { number: r.number, item: `${r.item_code} · ${r.item_name}`, value: money(r.value) })}</li>)}</ul>
        </section>}
      </>}
      {!!runs.data?.rows.length && <section className="space-y-1">
        <h3 className="font-semibold">{t("orders.wip.history")}</h3>
        <LedgerList<WipRun> id="prod-wip-runs" rows={runs.data.rows} rowKey={r => r.id} label={t("orders.wip.history")} empty="—" rowClass={() => "align-top"} columns={[
          dayColumn("date", t("orders.wip.col.date"), r => r.wip_date),
          moneyColumn("total", t("orders.wip.value"), r => r.total),
          { key: "orders", label: t("orders.wip.col.orders"), ...RIGHT, text: r => String(r.orders), sort: r => r.orders },
          text("entry", t("orders.wip.col.entry"), r => r.entry_piece),
          text("reversal", t("orders.wip.col.reversal"), r => r.reversal_piece),
          text("actor", t("orders.wip.col.actor"), r => r.actor_name),
          { key: "state", label: t("status"), filter: "values", wide: true, text: stateOf, cell: r => r.cancelled_at
            ? t("orders.wip.cancelled", { actor: r.cancelled_by_name ?? "—", reason: r.cancel_reason })
            : <span className={r.stale ? "font-medium text-destructive" : undefined}>{stateOf(r)}</span> },
          ...(canPost ? [{ key: "actions", label: t("list.actions"), kind: "actions" as const, pin: "end" as const, cell: (r: WipRun) => !r.cancelled_at && cancelling !== r.id && <Button size="sm" variant="outline"
            className="max-md:min-h-11" disabled={pending} aria-label={t("orders.wip.cancelRun", { date: r.wip_date })} onClick={() => { setCancelling(r.id); setReason(""); }}>{t("orders.wip.cancel")}</Button> }] : []),
        ]} detail={r => cancelling === r.id && <form className="flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); void write("wip_cancel", { id: r.id, reason: reason.trim() }); }}>
          <label className="grid gap-1">{t("orders.wip.cancelReason")}
            <Input id="production-wip-cancel-reason" maxLength={300} value={reason} disabled={pending} onChange={e => setReason(e.target.value)} /></label>
          <Button disabled={pending || !reason.trim()}>{t("orders.wip.cancelConfirm")}</Button>
          <Button type="button" variant="outline" disabled={pending} onClick={() => setCancelling(null)}>{t("orders.wip.cancelBack")}</Button>
        </form>} />
      </section>}
    </CardContent>
  </Card>;
}
