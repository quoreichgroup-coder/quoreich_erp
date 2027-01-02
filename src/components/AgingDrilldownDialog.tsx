import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, isApiEnabled } from "@/api/client";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ArrowUp, ArrowDown, ArrowUpDown, Download, Inbox, RefreshCw, AlertTriangle } from "lucide-react";
import { readAll } from "@/lib/all-pages";
import { exportToCSV } from "@/lib/csv-export";
import { localIsoDate, formatNumber } from "@/lib/locale-format";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";

export type AgingKind = "ar" | "ap";

const PAGE_SIZE = 25;

const daysBetween = (a: string, b: string) =>
  Math.floor((new Date(b).getTime() - new Date(a).getTime()) / 86_400_000);

type Row = {
  id: string;
  invoice_number: string;
  invoice_date: string;
  due_date: string;
  total: number;
  amount_paid: number;
  status: string;
};

type SortKey = "due_date" | "days";
type SortDir = "asc" | "desc";

/** Ce qui reste dû : facture émise (client) ou approuvée (fournisseur), comme les totaux du pilotage. */
const owed = (q: any, kind: AgingKind) =>
  (kind === "ar" ? q.neq("status", "draft") : q.eq("approval_status", "approved")).neq("status", "paid").neq("status", "cancelled");

/** Sur site : créances / dettes échues lues par l'API (filtrées et triées par la base). */
function fetchOverdue(kind: string, from: string | undefined | null, to: string | undefined | null, ascending: boolean): Promise<Row[]> {
  const q = new URLSearchParams({ ascending: String(ascending) });
  if (from) q.set("from", from);
  if (to) q.set("to", to);
  return apiGet<Row[]>(`/api/v1/pilotage/overdue/${kind}?${q}`);
}

export function AgingDrilldownDialog({
  open,
  onOpenChange,
  kind: initialKind,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  kind: AgingKind;
}) {
  useTranslation("pilotage");
  const currency = useTenantCurrency();
  const fmt = (v: number) => `${formatNumber(v, { maximumFractionDigits: 0 })} ${currency}`;
  const [kind, setKind] = useState<AgingKind>(initialKind);
  const [from, setFrom] = useState<string>("");
  const [to, setTo] = useState<string>("");
  const [sortKey, setSortKey] = useState<SortKey>("due_date");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [page, setPage] = useState(0);

  useEffect(() => {
    if (open) setKind(initialKind);
  }, [open, initialKind]);

  // Reset page when filters/sort change
  useEffect(() => {
    setPage(0);
  }, [kind, from, to, sortKey, sortDir]);

  const table = kind === "ar" ? "ar_invoices" : "ap_invoices";
  const title = kind === "ar" ? tr("pilotage:shared.overdue_receivables") : tr("pilotage:shared.overdue_payables");
  const today = localIsoDate();

  // sort by due_date server-side. "days overdue" is inverse of due_date.
  const orderAscending =
    sortKey === "due_date" ? sortDir === "asc" : sortDir === "desc";

  // Paged rows query (server-side pagination & sorting via .range/.order).
  const rowsQuery = useQuery({
    queryKey: ["aging-drilldown", "rows", kind, from, to, sortKey, sortDir, page],
    enabled: open,
    queryFn: async () => {
      if (isApiEnabled()) {
        const all = await fetchOverdue(kind, from, to, orderAscending);
        return { rows: all.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE), count: all.length };
      }
      const s = supabase as unknown as { from: (t: string) => any };
      let q = owed(s.from(table).select("id, invoice_number, invoice_date, due_date, total, amount_paid, status", { count: "exact" }), kind)
        .lt("due_date", today);
      if (from) q = q.gte("due_date", from);
      if (to) q = q.lte("due_date", to);
      q = q
        .order("due_date", { ascending: orderAscending })
        .order("id")
        .range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
      const { data, error, count } = await q;
      if (error) throw error;
      return { rows: (data ?? []) as Row[], count: count ?? 0 };
    },
  });

  // Summary across all pages (sum + count) — used for the header and CSV export.
  const summaryQuery = useQuery({
    queryKey: ["aging-drilldown", "summary", kind, from, to],
    enabled: open,
    queryFn: async () => {
      if (isApiEnabled()) {
        const rows = await fetchOverdue(kind, from, to, true);
        return { rows, total: rows.reduce((s, r) => s + (Number(r.total) - Number(r.amount_paid)), 0) };
      }
      const s = supabase as unknown as { from: (t: string) => any };
      let q = owed(s.from(table).select("id, invoice_number, invoice_date, due_date, total, amount_paid, status"), kind)
        .lt("due_date", today)
        .order("due_date", { ascending: true });
      if (from) q = q.gte("due_date", from);
      if (to) q = q.lte("due_date", to);
      const { data, error } = await readAll(q);
      if (error) throw error;
      const rows = data as Row[];
      const total = rows.reduce(
        (s, r) => s + (Number(r.total) - Number(r.amount_paid)),
        0,
      );
      return { rows, total };
    },
  });

  const totalCount = rowsQuery.data?.count ?? 0;
  const totalAmount = summaryQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const rows = rowsQuery.data?.rows ?? [];

  const isLoading = rowsQuery.isLoading;
  const isError = rowsQuery.isError || summaryQuery.isError;

  const toggleSort = (k: SortKey) => {
    if (sortKey === k) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(k);
      setSortDir("asc");
    }
  };

  const sortIcon = (k: SortKey) => {
    if (sortKey !== k) return <ArrowUpDown className="h-3 w-3" aria-hidden="true" />;
    return sortDir === "asc" ? (
      <ArrowUp className="h-3 w-3" aria-hidden="true" />
    ) : (
      <ArrowDown className="h-3 w-3" aria-hidden="true" />
    );
  };

  const ariaSort = (k: SortKey): "ascending" | "descending" | "none" =>
    sortKey === k ? (sortDir === "asc" ? "ascending" : "descending") : "none";

  const handleExport = () => {
    const all = summaryQuery.data?.rows ?? [];
    exportToCSV(
      all.map((r) => ({
        invoice_number: r.invoice_number,
        invoice_date: r.invoice_date,
        due_date: r.due_date,
        days_overdue: daysBetween(r.due_date, today),
        remaining: Number(r.total) - Number(r.amount_paid),
        status: r.status,
      })),
      [
        { key: "invoice_number", header: tr("pilotage:aging.invoice_number") },
        { key: "invoice_date", header: tr("pilotage:aging.invoice_date") },
        { key: "due_date", header: tr("pilotage:aging.due_date") },
        { key: "days_overdue", header: tr("pilotage:aging.days_overdue") },
        { key: "remaining", header: tr("pilotage:aging.outstanding") },
        { key: "status", header: tr("pilotage:shared.status") },
      ],
      `aging-${kind}-${today}`,
    );
  };

  const resetFilters = () => {
    setFrom("");
    setTo("");
  };

  const retry = () => {
    rowsQuery.refetch();
    summaryQuery.refetch();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl" aria-describedby="aging-desc">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription id="aging-desc">
            {isLoading
              ? tr("pilotage:aging.loading")
              : tr("pilotage:aging.summary", { count: totalCount, amount: fmt(totalAmount) })}
          </DialogDescription>
        </DialogHeader>

        {/* Filters */}
        <div
          className="flex flex-wrap items-end gap-3 border-b pb-3"
          role="group"
          aria-label={tr("pilotage:aging.filters")}
        >
          <div className="space-y-1">
            <Label className="text-xs" id="aging-kind-label">{tr("pilotage:shared.type")}</Label>
            <ToggleGroup
              className="flex flex-wrap rounded-md border overflow-hidden"
              type="single" value={kind} onValueChange={(value) => { if (value) setKind(value as AgingKind); }}
              aria-labelledby="aging-kind-label"
            >
              <ToggleGroupItem value="ar"




                className={`px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${kind === "ar" ? "bg-primary text-primary-foreground" : "bg-background"}`}
                data-testid="aging-filter-ar"
              >
                {tr("pilotage:aging.receivables")}
              </ToggleGroupItem>
              <ToggleGroupItem value="ap"




                className={`px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${kind === "ap" ? "bg-primary text-primary-foreground" : "bg-background"}`}
                data-testid="aging-filter-ap"
              >
                {tr("pilotage:aging.payables")}
              </ToggleGroupItem>
            </ToggleGroup>
          </div>
          <div className="space-y-1">
            <Label htmlFor="aging-from" className="text-xs">{tr("pilotage:aging.due_from")}</Label>
            <Input
              id="aging-from"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="h-9 w-[160px]"
              aria-label={tr("pilotage:aging.due_from_label")}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="aging-to" className="text-xs">{tr("pilotage:aging.to")}</Label>
            <Input
              id="aging-to"
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="h-9 w-[160px]"
              aria-label={tr("pilotage:aging.due_to_label")}
            />
          </div>
          <Button
            variant="ghost"
            size="sm"
            onClick={resetFilters}
            aria-label={tr("pilotage:aging.reset_filters")}
          >
            {tr("pilotage:aging.reset")}
          </Button>
          <div className="ml-auto">
            <Button
              size="sm"
              onClick={handleExport}
              disabled={(summaryQuery.data?.rows.length ?? 0) === 0 || summaryQuery.isLoading}
              data-testid="aging-export-csv"
              aria-label={tr("pilotage:aging.export_label")}
            >
              <Download className="h-4 w-4 mr-2" aria-hidden="true" />
              {tr("pilotage:aging.export")}
            </Button>
          </div>
        </div>

        {isError ? (
          <div
            role="alert"
            className="flex flex-col items-center justify-center py-12 text-muted-foreground"
          >
            <AlertTriangle className="h-10 w-10 mb-2 text-destructive" aria-hidden="true" />
            <p className="text-sm mb-3">{tr("pilotage:aging.load_error")}</p>
            <Button size="sm" variant="outline" onClick={retry}>
              <RefreshCw className="h-4 w-4 mr-2" aria-hidden="true" />
              {tr("common:actions.retry")}
            </Button>
          </div>
        ) : isLoading ? (
          <div className="space-y-2" aria-busy="true" aria-live="polite">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-9" />
            ))}
          </div>
        ) : totalCount === 0 ? (
          <div
            className="flex flex-col items-center justify-center py-12 text-muted-foreground"
            role="status"
          >
            <Inbox className="h-10 w-10 mb-2 opacity-50" aria-hidden="true" />
            <p className="text-sm font-medium">{tr("pilotage:aging.empty")}</p>
            <p className="text-xs mt-1">
              {kind === "ar" ? tr("pilotage:aging.no_receivable") : tr("pilotage:aging.no_payable")}
            </p>
          </div>
        ) : (
          <>
            <div data-testid="aging-drilldown-table" className="max-h-[55vh] overflow-auto">
              <Table aria-label={title}>
                <TableHeader>
                  <TableRow>
                    <TableHead scope="col">{tr("pilotage:aging.invoice_number")}</TableHead>
                    <TableHead scope="col" aria-sort={ariaSort("due_date")}>
                      <Button variant="ghost"
                        type="button"
                        onClick={() => toggleSort("due_date")}
                        className="inline-flex items-center gap-1 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded px-1"
                        aria-label={tr("pilotage:aging.sort_due", { state: ariaSort("due_date") })}
                      >
                        {tr("pilotage:aging.due_date")} {sortIcon("due_date")}
                      </Button>
                    </TableHead>
                    <TableHead scope="col" className="text-right" aria-sort={ariaSort("days")}>
                      <Button variant="ghost"
                        type="button"
                        onClick={() => toggleSort("days")}
                        className="inline-flex items-center gap-1 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded px-1"
                        aria-label={tr("pilotage:aging.sort_days", { state: ariaSort("days") })}
                      >
                        {tr("pilotage:aging.days_overdue")} {sortIcon("days")}
                      </Button>
                    </TableHead>
                    <TableHead scope="col" className="text-right">{tr("pilotage:aging.outstanding")}</TableHead>
                    <TableHead scope="col">{tr("pilotage:shared.status")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => {
                    const remaining = Number(r.total) - Number(r.amount_paid);
                    const days = daysBetween(r.due_date, today);
                    return (
                      <TableRow key={r.id}>
                        <TableCell className="font-mono text-xs">{r.invoice_number}</TableCell>
                        <TableCell>{r.due_date}</TableCell>
                        <TableCell className="text-right">
                          <Badge variant={days > 60 ? "destructive" : "outline"}>{tr("pilotage:aging.days_short", { days })}</Badge>
                        </TableCell>
                        <TableCell className="text-right font-medium">{fmt(remaining)}</TableCell>
                        <TableCell>
                          <Badge variant="secondary">{r.status}</Badge>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>

            {/* Pagination */}
            <nav
              className="flex flex-wrap items-center justify-between pt-2 text-sm"
              aria-label={tr("pilotage:aging.pagination")}
            >
              <span className="text-muted-foreground" aria-live="polite">
                {tr("pilotage:aging.page_summary", { count: totalCount, page: safePage + 1, pages: totalPages })}
              </span>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  disabled={safePage === 0}
                  aria-label={tr("common:table.previous_page")}
                >
                  {tr("pilotage:shared.previous")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  disabled={safePage >= totalPages - 1}
                  aria-label={tr("common:table.next_page")}
                >
                  {tr("pilotage:shared.next")}
                </Button>
              </div>
            </nav>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
