import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { productionKeys, productionOrderRequest as rpc } from "@/api/production";

interface BatchRow { batch_id: string; batch_number: string; item_code: string; item_name: string; expiry_date: string | null; from_production: boolean }
interface TreeRow { level: number; batch_id: string; batch_number: string; item_code: string; item_name: string; expiry_date: string | null;
  order_number: string | null; quantity: number | string | null }
type Direction = "down" | "up";

/** Généalogie des lots (VS-09, V385) : à partir d'un lot, ses composants à tous les niveaux, ou les lots où il a servi. */
export function ProductionGenealogy({ tenant }: { tenant: string }) {
  const { t, i18n } = useTranslation("production");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [batch, setBatch] = useState<BatchRow | null>(null);
  const [direction, setDirection] = useState<Direction>("down");
  const batches = useQuery({ queryKey: [...productionKeys.scope(tenant), "orders", "batches", search],
    queryFn: () => rpc<{ rows: BatchRow[] }>(tenant, "batches", { query: search }), retry: false });
  const tree = useQuery({ queryKey: [...productionKeys.scope(tenant), "orders", "genealogy", batch?.batch_id, direction],
    queryFn: () => rpc<{ rows: TreeRow[] }>(tenant, "genealogy", { batch_id: batch!.batch_id, direction }), enabled: !!batch, retry: false });
  const date = (iso: string | null) => iso ? new Date(`${iso}T00:00:00`).toLocaleDateString(i18n.language) : "—";
  const qty = (n: TreeRow["quantity"]) => n == null ? "—" : Number(n).toLocaleString(i18n.language);
  return <Card className="min-w-0">
    <CardHeader><CardTitle>{t("genealogy.title")}</CardTitle><p className="text-sm text-muted-foreground">{t("genealogy.intro")}</p></CardHeader>
    <CardContent className="space-y-4">
      <form className="flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); setSearch(query.trim()); }}>
        <label className="grid min-w-48 flex-1 gap-1 text-sm">{t("genealogy.search")}
          <Input value={query} maxLength={40} onChange={e => setQuery(e.target.value)} /></label>
        <Button type="submit" variant="outline">{t("genealogy.find")}</Button>
      </form>
      {batches.isError && <p role="alert" className="text-sm text-destructive">{batches.error.message}</p>}
      {batches.data && (batches.data.rows.length === 0 ? <p className="text-sm text-muted-foreground">{t("genealogy.none")}</p>
        : <ul className="flex flex-wrap gap-2" aria-label={t("genealogy.batches")}>{batches.data.rows.map(b => <li key={b.batch_id}>
          <Button size="sm" variant={batch?.batch_id === b.batch_id ? "default" : "outline"} aria-pressed={batch?.batch_id === b.batch_id}
            onClick={() => setBatch(b)}>{b.batch_number} · {b.item_code}</Button></li>)}</ul>)}
      {batch && <section className="space-y-3" aria-label={t("genealogy.tree")}>
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="font-semibold">{batch.batch_number} · {batch.item_code} · {batch.item_name}</h3>
          <div className="flex gap-1" role="group" aria-label={t("genealogy.direction")}>
            {(["down", "up"] as const).map(d => <Button key={d} size="sm" variant={direction === d ? "default" : "outline"}
              aria-pressed={direction === d} onClick={() => setDirection(d)}>{t(`genealogy.${d}`)}</Button>)}
          </div>
        </div>
        {tree.isError && <p role="alert" className="text-sm text-destructive">{tree.error.message}</p>}
        {tree.isPending && <p role="status">{t("genealogy.loading")}</p>}
        {tree.data && (tree.data.rows.length <= 1 ? <p className="text-sm text-muted-foreground">{t(`genealogy.empty.${direction}`)}</p>
          : <div className="overflow-x-auto"><Table aria-label={t("genealogy.tree")}>
            <TableHeader><TableRow><TableHead>{t("genealogy.level")}</TableHead><TableHead>{t("genealogy.batch")}</TableHead>
              <TableHead>{t("orders.item")}</TableHead><TableHead>{t("genealogy.order")}</TableHead>
              <TableHead className="text-right">{t(`genealogy.quantity.${direction}`)}</TableHead><TableHead>{t("genealogy.expiry")}</TableHead></TableRow></TableHeader>
            <TableBody>{tree.data.rows.filter(r => r.level > 0).map(r => <TableRow key={`${r.level}:${r.batch_id}:${r.order_number}`}>
              <TableCell>{r.level}</TableCell>
              <TableCell style={{ paddingLeft: `${0.75 + (r.level - 1) * 1.25}rem` }}>{r.batch_number}</TableCell>
              <TableCell>{r.item_code} · {r.item_name}</TableCell><TableCell>{r.order_number ?? "—"}</TableCell>
              <TableCell className="text-right">{qty(r.quantity)}</TableCell><TableCell>{date(r.expiry_date)}</TableCell>
            </TableRow>)}</TableBody>
          </Table></div>)}
      </section>}
    </CardContent>
  </Card>;
}
