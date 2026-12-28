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
interface WipPreview { tenant_id: string; date: string; rows: WipRow[]; total: Num; posted: boolean }
interface WipRun { id: string; wip_date: string; total: Num; orders: number; entry_piece: string | null; reversal_piece: string | null; actor_name: string | null }

const lastDayOfPreviousMonth = () => { const d = new Date(); d.setDate(0); return d.toISOString().slice(0, 10); };
const money = (v: Num) => new Intl.NumberFormat(i18next.language, { maximumFractionDigits: 2 }).format(Number(v));

/** En-cours de fabrication à une fin de période (V382) : aperçu, puis une écriture contre-passée le lendemain. */
export function ProductionWip({ tenant, canPost }: { tenant: string; canPost: boolean }) {
  const { t } = useTranslation("production");
  const client = useQueryClient();
  const [day, setDay] = useState(lastDayOfPreviousMonth());
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const scope = [...productionKeys.scope(tenant), "orders", "wip"];
  const preview = useQuery({ queryKey: [...scope, "preview", day], enabled: /^\d{4}-\d{2}-\d{2}$/.test(day),
    queryFn: () => rpc<WipPreview>(tenant, "wip_preview", { date: day }), retry: false });
  const runs = useQuery({ queryKey: [...scope, "runs"], queryFn: () => rpc<{ rows: WipRun[] }>(tenant, "wip_runs"), retry: false });
  async function post() {
    setPending(true); setError("");
    try {
      await productionOrderWrite(tenant, "wip_post", { date: day });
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
          <Input id="production-wip-date" type="date" value={day} onChange={e => setDay(e.target.value)} /></label>
        {canPost && p && <Button disabled={pending || p.posted || Number(p.total) <= 0} onClick={post}>{t("orders.wip.post")}</Button>}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {preview.isError ? <p role="alert">{preview.error.message}</p> : !p ? <p role="status">{t("orders.loading")}</p> : <>
        <p className="text-sm">{t("orders.wip.total", { total: money(p.total) })}{p.posted && ` · ${t("orders.wip.alreadyPosted")}`}</p>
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
        <ul className="space-y-1 text-sm text-muted-foreground">{runs.data.rows.map(r => <li key={r.id}>
          {t("orders.wip.runLine", { date: r.wip_date, total: money(r.total), orders: r.orders,
            entry: r.entry_piece ?? "—", reversal: r.reversal_piece ?? "—", actor: r.actor_name ?? "—" })}</li>)}</ul>
      </section>}
    </CardContent>
  </Card>;
}
