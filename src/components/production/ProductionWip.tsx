import { useState } from "react";
import i18next from "i18next";
import { useTranslation } from "react-i18next";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { productionKeys, productionOrderRequest as rpc } from "@/api/production";
import { productionOrderWrite } from "@/api/production-order-write";

type Num = number | string;
interface WipRow { order_id: string; number: string; item_code: string; item_name: string; issued: Num; returned: Num; activity: Num; received: Num; value: Num }
interface WipPreview { tenant_id: string; date: string; rows: WipRow[]; total: Num; posted: boolean; month_over: boolean }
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
        {p.rows.length > 0 && <div className="overflow-x-auto"><Table aria-label={t("orders.wip.title")}>
          <TableHeader><TableRow><TableHead>{t("orders.number")}</TableHead><TableHead>{t("orders.item")}</TableHead>
            <TableHead className="text-right">{t("orders.issued")}</TableHead><TableHead className="text-right">{t("orders.returned")}</TableHead>
            <TableHead className="text-right">{t("orders.activity")}</TableHead><TableHead className="text-right">{t("orders.received")}</TableHead>
            <TableHead className="text-right">{t("orders.wip.value")}</TableHead></TableRow></TableHeader>
          <TableBody>{p.rows.map(r => <TableRow key={r.order_id}>
            <TableCell>{r.number}</TableCell><TableCell>{r.item_code} · {r.item_name}</TableCell>
            <TableCell className="text-right">{money(r.issued)}</TableCell><TableCell className="text-right">{money(r.returned)}</TableCell>
            <TableCell className="text-right">{money(r.activity)}</TableCell><TableCell className="text-right">{money(r.received)}</TableCell>
            <TableCell className="text-right font-medium">{money(r.value)}</TableCell>
          </TableRow>)}</TableBody>
        </Table></div>}
      </>}
      {!!runs.data?.rows.length && <section className="space-y-1">
        <h3 className="font-semibold">{t("orders.wip.history")}</h3>
        <ul className="space-y-2 text-sm text-muted-foreground">{runs.data.rows.map(r => <li key={r.id} className="space-y-1"><div className="flex flex-wrap items-center gap-2"><span>
          {t("orders.wip.runLine", { date: r.wip_date, total: money(r.total), orders: r.orders,
            entry: r.entry_piece ?? "—", reversal: r.reversal_piece ?? "—", actor: r.actor_name ?? "—" })}</span>
          {r.stale && <span className="font-medium text-destructive">{t("orders.wip.stale")}</span>}
          {canPost && !r.cancelled_at && cancelling !== r.id && <Button size="sm" variant="outline" disabled={pending}
            aria-label={t("orders.wip.cancelRun", { date: r.wip_date })} onClick={() => { setCancelling(r.id); setReason(""); }}>{t("orders.wip.cancel")}</Button>}</div>
          {r.cancelled_at && <p>{t("orders.wip.cancelled", { actor: r.cancelled_by_name ?? "—", reason: r.cancel_reason })}</p>}
          {cancelling === r.id && <form className="flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); void write("wip_cancel", { id: r.id, reason: reason.trim() }); }}>
            <label className="grid gap-1">{t("orders.wip.cancelReason")}
              <Input id="production-wip-cancel-reason" maxLength={300} value={reason} disabled={pending} onChange={e => setReason(e.target.value)} /></label>
            <Button disabled={pending || !reason.trim()}>{t("orders.wip.cancelConfirm")}</Button>
            <Button type="button" variant="outline" disabled={pending} onClick={() => setCancelling(null)}>{t("orders.wip.cancelBack")}</Button>
          </form>}</li>)}</ul>
      </section>}
    </CardContent>
  </Card>;
}
