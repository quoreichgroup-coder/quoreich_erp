import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { BookCheck } from "lucide-react";
import { tr } from "@/i18n";
import { appConfirm } from "@/lib/app-dialogs";
import { ExportButtons } from "@/components/ExportButtons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useMyAccess } from "@/hooks/use-my-access";
import {
  useInventoryPeriodCloses, useInventorySettings, usePostStockClosing, useSaveRealisableValues, useStockClosingPreview, useStockWritedownPreview,
  useUpdateInventorySettings, type StockWritedownRow,
} from "@/hooks/use-inventory-data";
import { filterWritedown, periodEnd, valuesToSave } from "@/lib/stock-closing";
import { formatDate, formatMoney, formatNumber, localIsoDate } from "@/lib/locale-format";

const t = (key: string, options?: Record<string, unknown>) => tr(`inventory:closing.${key}`, options);
const field = "block h-11 w-full min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-base sm:h-9 sm:text-sm";
const PAGE = 15;

/** V573 : écritures de clôture du stock, depuis une clôture de stock figée. Tout est montré avant d'être passé. */
export function StockClosingEntries({ currency }: { currency: string }) {
  useTranslation("inventory");
  const closes = useInventoryPeriodCloses();
  const settings = useInventorySettings();
  const { data: access } = useMyAccess();
  const allowed = Boolean(access?.permissions.includes("inventory.valuation_close"));
  const [chosen, setChosen] = useState("");
  const period = chosen || closes.data?.[0]?.period || "";

  return <Card className="border-border" data-testid="stock-closing-entries">
    <CardHeader className="p-4 pb-2">
      <CardTitle className="flex items-center gap-2 text-sm"><BookCheck className="h-4 w-4 text-primary" aria-hidden="true" />{t("title")}</CardTitle>
    </CardHeader>
    <CardContent className="space-y-5 p-4 pt-2">
      {!allowed ? <p className="text-sm text-muted-foreground">{t("no_right")}</p>
        : closes.isError ? <Failure error={closes.error} retry={() => void closes.refetch()} />
        : closes.isPending ? <Loading />
        : !period ? <p className="text-sm text-muted-foreground">{t("no_period")}</p>
        : <>
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-full space-y-1 sm:w-44"><Label htmlFor="stock-closing-period">{t("period")}</Label>
                <select id="stock-closing-period" className={field} value={period} onChange={(e) => setChosen(e.target.value)}>
                  {(closes.data ?? []).map((c) => <option key={c.id} value={c.period}>{c.period}</option>)}</select></div>
              <p className="min-w-0 flex-1 basis-60 text-xs text-muted-foreground">{t("help")}</p>
            </div>
            {settings.data?.auto_je_on_movement === false && <PeriodStock key={`s-${period}`} period={period} currency={currency} />}
            <Writedown key={`w-${period}`} period={period} currency={currency} />
          </>}
    </CardContent>
  </Card>;
}

const Loading = () => <p role="status" className="py-2 text-xs text-muted-foreground">{tr("inventory:control.loading")}</p>;
const Failure = ({ error, retry }: { error: Error | null; retry: () => void }) => <Alert variant="destructive"><AlertDescription>{error?.message}{" "}
  <Button variant="outline" size="sm" onClick={retry}>{tr("inventory:control.retry")}</Button></AlertDescription></Alert>;
const Done = () => <Badge variant="outline" className="bg-success/15 text-success">{t("up_to_date")}</Badge>;

function PeriodStock({ period, currency }: { period: string; currency: string }) {
  const query = useStockClosingPreview(period);
  const post = usePostStockClosing("post_stock_closing_entry");
  const money = (v: number) => formatMoney(Number(v), currency);
  const d = query.data;
  const heads = ["c_account", "c_opening", "c_closing", "c_variation"].map((k) => t(k));
  return <section className="space-y-3 border-t border-border pt-4" aria-labelledby="stock-period-title" data-testid="stock-period-entry">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 id="stock-period-title" className="text-sm font-semibold">{t("period_title")}</h3>{d?.up_to_date && <Done />}</div>
    {query.isError ? <Failure error={query.error} retry={() => void query.refetch()} /> : !d ? <Loading /> : <>
      <Table aria-label={t("period_title")} mobileColumns={heads.map((label) => ({ label }))}>
        <TableHeader><TableRow>{heads.map((h, i) => <TableHead key={h} className={i === 1 || i === 2 ? "text-right" : ""}>{h}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{d.lines.map((l) => <TableRow key={l.account_id}>
          <TableCell>{l.code} {l.name}</TableCell><TableCell className="text-right tabular-nums">{money(l.opening)}</TableCell>
          <TableCell className="text-right tabular-nums">{money(l.closing)}</TableCell><TableCell>{l.variation}</TableCell></TableRow>)}</TableBody>
      </Table>
      {Number(d.frozen) !== Number(d.closing) && <p className="text-sm text-foreground">{t("frozen_gap", { frozen: money(d.frozen), closing: money(d.closing) })}</p>}
      {!d.up_to_date && <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" disabled={post.isPending} onClick={async () => { if (await appConfirm(t("period_confirm", { date: formatDate(d.date), amount: money(d.closing) }))) post.mutate(period); }}>{t("period_post")}</Button>
        <p className="text-xs text-muted-foreground">{t("period_effect", { amount: money(d.variation) })}</p></div>}
    </>}
    {post.isError && <p role="alert" className="text-sm text-destructive">{post.error.message}</p>}
  </section>;
}

function Writedown({ period, currency }: { period: string; currency: string }) {
  const query = useStockWritedownPreview(period);
  const post = usePostStockClosing("post_stock_writedown");
  const save = useSaveRealisableValues();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [search, setSearch] = useState("");
  const [only, setOnly] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const d = query.data;
  const money = (v: number) => formatMoney(Number(v), currency);
  const rows = useMemo(() => filterWritedown(d?.lines ?? [], search, only), [d, search, only]);
  const changes = valuesToSave(d?.lines ?? [], typed);
  const date = [periodEnd(period), localIsoDate()].sort()[0];
  const heads = ["w_item", "w_qty", "w_book", "w_unit", "w_required", "w_change"].map((k) => t(k));
  const basis = (r: StockWritedownRow) => r.basis === "manual" ? t("basis_typed", { reason: r.reason ?? "" }) : r.basis === "selling_price" ? t("basis_price") : t("basis_none");

  return <section className="space-y-3 border-t border-border pt-4" aria-labelledby="stock-writedown-title" data-testid="stock-writedown">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 id="stock-writedown-title" className="text-sm font-semibold">{t("w_title")}</h3>{d?.up_to_date && <Done />}</div>
    <p className="text-xs text-muted-foreground">{t("w_help")}</p>
    {query.isError ? <Failure error={query.error} retry={() => void query.refetch()} /> : !d ? <Loading /> : <>
      {d.missing_accounts.length > 0 && <Alert><AlertDescription>{t("w_accounts")}</AlertDescription></Alert>}
      {Number(d.unexplained) !== 0 && <Alert><AlertDescription>{t("w_unexplained", { amount: money(d.unexplained) })}</AlertDescription></Alert>}
      <div className="flex flex-wrap items-end gap-3">
        <div className="w-full space-y-1 sm:w-64"><Label htmlFor="stock-writedown-search">{t("search")}</Label>
          <Input id="stock-writedown-search" type="search" className="h-11 sm:h-9" value={search} onChange={(e) => { setSearch(e.target.value); setShown(PAGE); }} /></div>
        <label className="flex min-h-11 items-center gap-2 text-sm sm:min-h-9"><input type="checkbox" className="h-4 w-4" checked={only} onChange={(e) => { setOnly(e.target.checked); setShown(PAGE); }} />{t("only")}</label>
        <ExportButtons label={t("w_title")} filename={`depreciation-stocks-${period}`} pdfSubtitle={t("w_print", { date: formatDate(d.date), currency })}
          rows={rows.map((r) => ({ code: r.code, name: r.name, quantity: Number(r.quantity), book_value: Number(r.book_value), unit_value: r.unit_value === null ? null : Number(r.unit_value),
            basis: basis(r), previous: Number(r.previous), required: Number(r.required) }))}
          columns={[{ key: "code", header: t("x_code") }, { key: "name", header: t("w_item") }, { key: "quantity", header: t("w_qty") }, { key: "book_value", header: t("w_book") },
            { key: "unit_value", header: t("w_unit") }, { key: "basis", header: t("x_basis") }, { key: "previous", header: t("x_previous") }, { key: "required", header: t("w_required") }]} />
      </div>
      {rows.length === 0 ? <p className="py-2 text-sm text-muted-foreground">{t("w_empty")}</p>
        : <Table aria-label={t("w_title")} mobileColumns={heads.map((label) => ({ label }))}>
            <TableHeader><TableRow>{heads.map((h, i) => <TableHead key={h} className={i ? "text-right" : ""}>{h}</TableHead>)}</TableRow></TableHeader>
            <TableBody>{rows.slice(0, shown).map((r) => <TableRow key={r.item_id}>
              <TableCell><span className="font-mono text-xs">{r.code}</span> {r.name}</TableCell>
              <TableCell className="text-right tabular-nums">{formatNumber(Number(r.quantity))} {r.unit}</TableCell>
              <TableCell className="text-right tabular-nums">{money(r.book_value)}</TableCell>
              <TableCell className="text-right">
                <Input aria-label={t("w_unit_of", { item: r.code })} inputMode="decimal" className="ml-auto h-11 w-32 text-right tabular-nums sm:h-9" placeholder="—"
                  value={typed[r.item_id] ?? (r.unit_value === null ? "" : String(r.unit_value))} onChange={(e) => setTyped({ ...typed, [r.item_id]: e.target.value })} />
                <span className="mt-1 block text-xs text-muted-foreground">{basis(r)}</span></TableCell>
              <TableCell className="text-right font-medium tabular-nums">{money(r.required)}</TableCell>
              <TableCell className="text-right tabular-nums">{Number(r.required) === Number(r.previous) ? "—" : money(Number(r.required) - Number(r.previous))}</TableCell>
            </TableRow>)}</TableBody>
          </Table>}
      {rows.length > shown && <Button variant="outline" size="sm" onClick={() => setShown(shown + PAGE)}>{t("more", { count: rows.length - shown })}</Button>}
      {(changes.rows.length > 0 || changes.invalid.length > 0) && <form className="flex flex-wrap items-end gap-3 rounded-md border border-border bg-muted/30 p-3" onSubmit={(e) => {
        e.preventDefault();
        if (!changes.invalid.length && reason.trim()) save.mutate({ rows: changes.rows, date, reason: reason.trim() }, { onSuccess: () => { setTyped({}); setReason(""); } });
      }}>
        <div className="min-w-0 flex-1 basis-60 space-y-1"><Label htmlFor="stock-writedown-reason">{t("reason")}</Label>
          <Input id="stock-writedown-reason" required className="h-11 sm:h-9" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        <Button type="submit" size="sm" disabled={save.isPending || !reason.trim() || changes.invalid.length > 0}>{t("save_values", { count: changes.rows.length })}</Button>
        {changes.invalid.length > 0 && <p role="alert" className="w-full text-sm text-destructive">{t("invalid", { items: changes.invalid.join(", ") })}</p>}
        {save.isError && <p role="alert" className="w-full text-sm text-destructive">{save.error.message}</p>}
      </form>}
      <dl className="grid gap-3 text-sm sm:grid-cols-3">
        {([["t_required", d.required], ["t_increase", d.increase], ["t_decrease", d.decrease]] as const).map(([k, v]) => <div key={k}><dt className="text-xs text-muted-foreground">{t(k)}</dt>
          <dd className="font-semibold tabular-nums">{money(v)}</dd></div>)}
      </dl>
      {!d.up_to_date && <Button size="sm" disabled={post.isPending || changes.rows.length > 0 || changes.invalid.length > 0}
        onClick={async () => { if (await appConfirm(t("w_confirm", { date: formatDate(d.date), increase: money(d.increase), decrease: money(d.decrease) }))) post.mutate(period); }}>{t("w_post")}</Button>}
    </>}
    {post.isError && <p role="alert" className="text-sm text-destructive">{post.error.message}</p>}
  </section>;
}

/** V573 : contrôle de l'écriture de clôture en inventaire intermittent et valeur de réalisation par défaut. */
export function StockClosingSettings({ disabled }: { disabled: boolean }) {
  useTranslation("inventory");
  const settings = useInventorySettings();
  const update = useUpdateInventorySettings();
  const [draft, setDraft] = useState<{ closing_entry_control?: string; realisable_basis?: string; realisable_selling_cost_pct?: string }>({});
  const value = (key: keyof typeof draft, fallback: string) => draft[key] ?? String(settings.data?.[key] ?? fallback);
  const basis = value("realisable_basis", "manual");
  const pct = Number(value("realisable_selling_cost_pct", "0").replace(",", "."));
  const valid = Number.isFinite(pct) && pct >= 0 && pct <= 100;
  const off = disabled || update.isPending;
  return <Card>
    <CardHeader><CardTitle className="text-sm">{t("title")}</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      <div className="space-y-1"><Label htmlFor="stock-closing-control">{t("set_control")}</Label>
        <select id="stock-closing-control" className={field} disabled={off} value={value("closing_entry_control", "warn")} onChange={(e) => setDraft({ ...draft, closing_entry_control: e.target.value })}>
          {["off", "warn", "block"].map((v) => <option key={v} value={v}>{t(`set_${v}`)}</option>)}</select></div>
      <div className="space-y-1"><Label htmlFor="stock-realisable-basis">{t("set_basis")}</Label>
        <select id="stock-realisable-basis" className={field} disabled={off} value={basis} onChange={(e) => setDraft({ ...draft, realisable_basis: e.target.value })}>
          {["manual", "selling_price"].map((v) => <option key={v} value={v}>{t(`set_${v}`)}</option>)}</select></div>
      {basis === "selling_price" && <div className="space-y-1"><Label htmlFor="stock-selling-cost">{t("set_pct")}</Label>
        <Input id="stock-selling-cost" inputMode="decimal" className="h-11 sm:h-9" disabled={off} aria-invalid={!valid} value={value("realisable_selling_cost_pct", "0")}
          onChange={(e) => setDraft({ ...draft, realisable_selling_cost_pct: e.target.value })} /></div>}
      <Button size="sm" disabled={off || !valid || !Object.keys(draft).length}
        onClick={() => update.mutate({ ...draft, ...(draft.realisable_selling_cost_pct === undefined ? {} : { realisable_selling_cost_pct: pct }) }, { onSuccess: () => setDraft({}) })}>{t("set_save")}</Button>
    </CardContent>
  </Card>;
}
