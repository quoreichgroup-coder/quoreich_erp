import { GlTransferAction } from "@/components/GlTransferPanel";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable, type ExportFormat } from "@/lib/table-export";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMemo, useRef, useState } from "react";
import { PageShell } from "@/components/PageShell";
import { PageHeader } from "@/components/PageHeader";
import { StatusBadge } from "@/components/StatusBadge";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHeader, TableRow, type MobileTableColumn } from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Download, BookOpen, Lock, Play } from "lucide-react";
import { useTableFeatures } from "@/hooks/use-table-features";
import { usePersistentState } from "@/hooks/use-persistent-state";
import { SortableHead, PaginationBar } from "@/components/DataTableControls";
import { useAssets } from "@/hooks/use-asset-data";
import { useTenantId } from "@/hooks/use-tenant";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { AssetReadError } from "@/components/AssetReadError";
import {
  useAssetDisposals,
  useMyFixedAssetRoles,
  useRunMonthlyDepreciation,
} from "@/hooks/use-fixed-assets-data";
import { actionTooltip, canDo, maskAmount } from "@/lib/fixed-assets-roles";
import { statusLabel } from "@/lib/gl-labels";
import { useAssetDepreciationEntries, useReverseLastDepreciation } from "@/hooks/use-asset-accounting";
import { useAssetMovements } from "@/hooks/use-asset-locations";
import { AssetDisposalsTable, AssetEntriesTable, AssetRunsTable, DepreciationRunConfirm, EntryLink } from "@/components/AssetLedgerTabs";


const assetTypeLabel: Record<string, string> = lazyValue(() => ({
  Acquisition: tr("assets:transactions.type_acquisition"),
  Depreciation: tr("assets:transactions.type_depreciation"),
  Disposal: tr("assets:transactions.type_disposal"),
  Movement: tr("assets:transactions.type_movement"),
}));
const movementStatusLabels: Record<string, string> = lazyValue(() => ({
  registered: tr("assets:transactions.status_registered"),
  unlinked: tr("assets:transactions.status_unlinked"),
  unavailable: tr("assets:transactions.status_unavailable"),
}));
/** Choix du filtre : états propres au registre et états d'une écriture du grand livre. */
const movementStatuses = ["registered", "pending", "consolidated", "draft", "posted", "reversed", "cancelled", "unlinked", "unavailable"];
const movementStatusLabel = (code: string) => movementStatusLabels[code] ?? statusLabel(code);
const movementStatusStyles: Record<string, string> = { posted: "success", reversed: "warning", pending: "warning", unlinked: "warning", unavailable: "warning" };
const assetColumns = lazyValue(() => [
  { label: tr("assets:transactions.col_reference"), kind: "primary", sortable: true },
  { label: tr("assets:transactions.col_date"), sortable: true },
  { label: tr("assets:transactions.col_type"), sortable: true },
  { label: tr("assets:transactions.col_asset"), wide: true, sortable: true },
  { label: tr("assets:transactions.col_amount"), sortable: true },
  { label: tr("assets:transactions.col_status"), sortable: true },
] satisfies MobileTableColumn[]);

export default function AssetsTransactions() {
  const { data: tenantId } = useTenantId();
  return <AssetsTransactionsContent key={tenantId} />;
}

function AssetsTransactionsContent() {
  const { t } = useTranslation("assets");
  const perms = useMyFixedAssetRoles();
  const currency = useTenantCurrency();
  const [searchParams, setSearchParams] = useSearchParams();
  const asked = searchParams.get("tab") ?? "";
  const tab = ["runs", "disposals", "posting"].includes(asked) ? asked : "documents";
  const runTrigger = useRef<HTMLButtonElement | null>(null);
  const [confirmRun, setConfirmRun] = useState(false);
  const assetQuery = useAssets();
  const entryQuery = useAssetDepreciationEntries();
  const disposalQuery = useAssetDisposals();
  const movementQuery = useAssetMovements();
  const { data: assets = [] } = assetQuery;
  const { data: depEntries = [] } = entryQuery;
  const { data: disposals = [] } = disposalQuery;
  const { data: movements = [] } = movementQuery;
  const runDep = useRunMonthlyDepreciation();
  const reverseDep = useReverseLastDepreciation();
  const reverseTrigger = useRef<HTMLButtonElement | null>(null);
  const [reverseOpen, setReverseOpen] = useState(false);
  const [reversalReason, setReversalReason] = useState("");
  const [period, setPeriod] = usePersistentState<string>("fa-tx:period", new Date().toISOString().slice(0, 7));
  const [dateFrom, setDateFrom] = usePersistentState<string>("fa-tx:dateFrom", "");
  const [dateTo, setDateTo] = usePersistentState<string>("fa-tx:dateTo", "");
  const [status, setStatus] = usePersistentState<string>("fa-tx:status", "all");
  const [typeFilter, setTypeFilter] = usePersistentState<string>("fa-tx:type", "all");
  const statusFilter = status === "Posted" ? "posted" : status === "Pending" ? "unlinked" : status;

  const sourceQueries = [assetQuery, entryQuery, disposalQuery, movementQuery];
  const failedQuery = sourceQueries.find(query => query.isError);
  const isLoading = sourceQueries.some(query => query.isLoading);

  const rows = useMemo(() => {
    const acq = assets.map((a) => ({
      id: a.id, entryId: a.source_posting?.journal_entry_id ?? null, ref: [a.asset_code, a.source_posting?.piece_number].filter(Boolean).join(" · "), date: a.acquisition_date, type: "Acquisition", details: "",
      asset: a.name, amount: Number(a.acquisition_cost),
      status: a.source_ap_invoice_line_id ? (a.source_posting?.status || "unavailable") : "registered",
    }));
    const dep = depEntries.map((d) => ({
      id: d.id, entryId: d.journal_entry_id ?? null, ref: d.entry?.piece_number ?? d.id.slice(0, 8).toUpperCase(), date: d.period_date, type: "Depreciation", details: "",
      asset: d.asset?.name || "—", amount: Number(d.amount),
      status: d.entry?.status || (d.journal_entry_id ? "unavailable" : "unlinked"),
    }));
    const assetsById = new Map(assets.map(asset => [asset.id, asset.name]));
    const dis = disposals.map((d) => ({
      id: d.id, entryId: d.journal_entry_id ?? null, ref: d.entry?.piece_number ?? d.id.slice(0, 8).toUpperCase(), date: d.disposal_date, type: "Disposal", details: "",
      asset: assetsById.get(d.asset_id) ?? d.asset_id, amount: Number(d.sale_price ?? 0),
      status: d.entry?.status || (d.journal_entry_id ? "unavailable" : "unlinked"),
    }));
    const moves = movements.map((m) => ({
      id: m.id, entryId: null as string | null, ref: m.asset_code, date: m.movement_date, type: "Movement",
      asset: m.asset_name, amount: null as number | null, status: "registered",
      details: [
        m.from_location !== m.to_location && t("transactions.detail_location", { from: m.from_location || "—", to: m.to_location || "—" }),
        m.from_assigned_to !== m.to_assigned_to && t("transactions.detail_assignee", { from: m.from_assigned_to || "—", to: m.to_assigned_to || "—" }),
        m.reason && t("transactions.detail_reason", { reason: m.reason }),
      ].filter(Boolean).join(" · "),
    }));
    return [...acq, ...dep, ...dis, ...moves]
      .filter((r) => (typeFilter === "all" ? true : r.type === typeFilter))
      .filter((r) => (statusFilter === "all" ? true : r.status === statusFilter))
      .filter((r) => (dateFrom ? r.date >= dateFrom : true))
      .filter((r) => (dateTo ? r.date <= dateTo : true))
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [assets, depEntries, disposals, movements, typeFilter, statusFilter, dateFrom, dateTo, t]);

  const table = useTableFeatures({
    data: rows, pageSize: 15,
    searchableKeys: ["ref", "asset", "type", "details"],
    persistKey: "fa-tx:table",
  });

  const canExport = canDo(perms, "export") && !failedQuery && !isLoading && table.processedData.length > 0;
  const handleExport = (f: ExportFormat = "csv") => {
    if (!canExport) return;
    exportTable(f, 
      table.processedData.map((r) => ({
        Reference: r.ref, Date: r.date, Type: assetTypeLabel[r.type], Actif: r.asset, Détails: r.details,
        Montant: perms.canViewSensitive ? r.amount : "•••••", Statut: movementStatusLabel(r.status),
      })),
      [
        { key: "Reference", header: t("transactions.col_reference") },
        { key: "Date", header: t("transactions.col_date") },
        { key: "Type", header: t("transactions.col_type") },
        { key: "Actif", header: t("transactions.col_asset") },
        { key: "Détails", header: t("transactions.col_details") },
        { key: "Montant", header: t("transactions.col_amount_currency", { currency }) },
        { key: "Statut", header: t("transactions.col_status") },
      ],
      `assets-transactions-${new Date().toISOString().slice(0, 10)}`,
    );
  };

  const exportTooltip = actionTooltip(perms, "export", t("transactions.export_csv_action"));
  const depTooltip = actionTooltip(perms, "run_depreciation", t("transactions.run_month_action"));

  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("transactions.crumb_finance") }, { label: t("transactions.crumb_assets"), href: "/assets" }, { label: t("transactions.crumb_transactions") }]} />
      <GuidanceBanner title={t("transactions.banner_title")} description={t("transactions.banner_description")} />

      {/* Une pièce par onglet, comme Approvisionnement (standard de présentation des modules). */}
      <Tabs value={tab} onValueChange={(v) => setSearchParams((sp) => { sp.set("tab", v); return sp; }, { replace: true })}>
        <TabsList className="h-auto flex-wrap justify-start mb-4">
          <TabsTrigger value="documents">{t("transactions.tab_documents")}</TabsTrigger>
          <TabsTrigger value="runs">{t("transactions.tab_runs")}</TabsTrigger>
          <TabsTrigger value="disposals">{t("transactions.tab_disposals")}</TabsTrigger>
          <TabsTrigger value="posting">{t("transactions.tab_posting")}</TabsTrigger>
        </TabsList>
        <TabsContent value="documents">

      <PageHeader className="mb-4" title={t("transactions.page_title")} actions={<>
          <Input type="month" aria-label={t("transactions.depreciation_month")} value={period} onChange={(e) => setPeriod(e.target.value)} className="h-11 w-40 text-sm sm:h-8 sm:text-xs" />
          {canDo(perms, "run_depreciation") && (
            <Button ref={reverseTrigger} size="sm" variant="outline" className="gap-1.5" disabled={reverseDep.isPending}
              onClick={() => { setReversalReason(""); setReverseOpen(true); }}>
              {t("transactions.reverse_last_run")}
            </Button>
          )}
          <Button
            ref={runTrigger} size="sm" className="gap-1.5"
            disabled={!canDo(perms, "run_depreciation") || runDep.isPending || !period}
            onClick={() => setConfirmRun(true)}
            title={depTooltip}
          >
            {canDo(perms, "run_depreciation") ? <Play className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            {t("transactions.run_depreciation")}
          </Button>
          <ExportMenu
            size="sm" variant="outline" className="gap-1.5"
            disabled={!canExport}
            onPick={(f) => void handleExport(f)}
            aria-label={exportTooltip} title={exportTooltip}
          >
            {canDo(perms, "export") ? <Download className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            {t("transactions.export_csv")}
          </ExportMenu>
        </>} />

      <Card className="border-border mb-2"><CardContent className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2 lg:grid-cols-5">
        <span className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-5">{t("transactions.filters")}</span>
        <Input type="date" aria-label={t("transactions.date_from")} value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="h-11 w-full min-w-0 text-sm sm:h-8 sm:text-xs" placeholder={t("transactions.from_placeholder")} />
        <Input type="date" aria-label={t("transactions.date_to")} value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="h-11 w-full min-w-0 text-sm sm:h-8 sm:text-xs" placeholder={t("transactions.to_placeholder")} />
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger aria-label={t("transactions.movement_type")} className="h-11 w-full min-w-0 text-sm sm:h-8 sm:text-xs"><SelectValue placeholder={t("transactions.col_type")} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("transactions.all_types")}</SelectItem>
            <SelectItem value="Acquisition">{assetTypeLabel.Acquisition}</SelectItem>
            <SelectItem value="Depreciation">{assetTypeLabel.Depreciation}</SelectItem>
            <SelectItem value="Disposal">{assetTypeLabel.Disposal}</SelectItem>
            <SelectItem value="Movement">{assetTypeLabel.Movement}</SelectItem>
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatus}>
          <SelectTrigger aria-label={t("transactions.movement_status")} className="h-11 w-full min-w-0 text-sm sm:h-8 sm:text-xs"><SelectValue placeholder={t("transactions.col_status")} /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("transactions.all_statuses")}</SelectItem>
            {movementStatuses.map((code) => <SelectItem key={code} value={code}>{movementStatusLabel(code)}</SelectItem>)}
          </SelectContent>
        </Select>
        {(dateFrom || dateTo || typeFilter !== "all" || status !== "all") && (
          <Button size="sm" variant="ghost" className="h-8 text-xs"
            onClick={() => { setDateFrom(""); setDateTo(""); setTypeFilter("all"); setStatus("all"); }}>
            {t("transactions.reset_filters")}
          </Button>
        )}
      </CardContent></Card>

      <Card className="border-border"><CardContent className="p-0">
        {failedQuery ? <AssetReadError title={t("transactions.movements_unavailable")} query={failedQuery} /> : isLoading ? (
          <div className="p-4 space-y-2">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}</div>
        ) : (
          <>
            <Table mobileColumns={assetColumns} aria-label={t("transactions.movements_table")}>
              <TableHeader>
                <TableRow className="bg-muted/30">
                  <SortableHead label={t("transactions.col_reference")} sortKey="ref" sort={table.sort} onSort={table.toggleSort} />
                  <SortableHead label={t("transactions.col_date")} sortKey="date" sort={table.sort} onSort={table.toggleSort} />
                  <SortableHead label={t("transactions.col_type")} sortKey="type" sort={table.sort} onSort={table.toggleSort} />
                  <SortableHead label={t("transactions.col_asset")} sortKey="asset" sort={table.sort} onSort={table.toggleSort} />
                  <SortableHead label={t("transactions.col_amount")} sortKey="amount" sort={table.sort} onSort={table.toggleSort} className="text-right" />
                  <SortableHead label={t("transactions.col_status")} sortKey="status" sort={table.sort} onSort={table.toggleSort} />
                </TableRow>
              </TableHeader>
              <TableBody>
                {table.pagedData.length === 0 ? (
                  <TableRow><TableCell colSpan={6} className="text-center text-sm text-muted-foreground py-8">
                    {t("transactions.empty")}
                  </TableCell></TableRow>
                ) : table.pagedData.map((r) => (
                  <TableRow key={r.id + r.type} className="text-xs">
                    <TableCell className="font-mono text-primary md:whitespace-nowrap"><EntryLink entryId={r.entryId}>{r.ref}</EntryLink></TableCell>
                    <TableCell className="font-mono text-muted-foreground md:whitespace-nowrap">{r.date}</TableCell>
                    <TableCell><Badge variant="outline" className="text-[10px]">{assetTypeLabel[r.type] ?? r.type}</Badge></TableCell>
                    <TableCell className="font-medium max-w-[200px] truncate" title={r.asset}>{r.asset}</TableCell>
                    <TableCell className="text-right font-mono">{r.type === "Movement" ? "—" : maskAmount(perms, r.amount)}</TableCell>
                    <TableCell>
                      <StatusBadge status={movementStatusStyles[r.status] ?? "info"} label={movementStatusLabel(r.status)} />
                      {r.details && <p className="mt-1 max-w-[260px] whitespace-normal text-xs text-muted-foreground">{r.details}</p>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <PaginationBar page={table.page} totalPages={table.totalPages} totalItems={table.totalItems} pageSize={table.pageSize} onPageChange={table.setPage} />
          </>
        )}
      </CardContent></Card>

        </TabsContent>
        <TabsContent value="runs"><AssetRunsTable /></TabsContent>
        <TabsContent value="disposals"><AssetDisposalsTable /></TabsContent>
        <TabsContent value="posting">
      <div className="space-y-4">
        <div className="flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-primary" />
          <h2 className="text-sm font-semibold text-foreground">{t("transactions.ledger_heading")}</h2>
        </div>
        <p className="text-xs text-muted-foreground">{t("transactions.ledger_description")}</p>
        <AssetEntriesTable />
        <GlTransferAction module="ASSETS" />
      </div>
        </TabsContent>
      </Tabs>
      <DepreciationRunConfirm period={period} open={confirmRun} pending={runDep.isPending} returnFocusRef={runTrigger}
        onClose={() => setConfirmRun(false)} onConfirm={() => runDep.mutate(`${period}-01`, { onSettled: () => setConfirmRun(false) })} />
      <Dialog open={reverseOpen} onOpenChange={open => { if (!reverseDep.isPending) setReverseOpen(open); }}>
        <DialogContent returnFocusRef={reverseTrigger}>
          <DialogHeader>
            <DialogTitle>{t("transactions.reverse_last_run")}</DialogTitle>
            <DialogDescription>{t("transactions.reverse_description")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="fa-reversal-reason">{t("transactions.reason_required")}</Label>
            <Input id="fa-reversal-reason" value={reversalReason} onChange={event => setReversalReason(event.target.value)}
              disabled={reverseDep.isPending} className="h-11 text-base" />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={reverseDep.isPending} onClick={() => setReverseOpen(false)}>{tr("common:actions.cancel")}</Button>
            <Button type="button" variant="destructive" disabled={!reversalReason.trim() || !canDo(perms, "run_depreciation") || reverseDep.isPending}
              onClick={() => reverseDep.mutate(reversalReason.trim(), { onSuccess: () => setReverseOpen(false) })}>
              {reverseDep.isPending ? t("transactions.reversing") : t("transactions.reverse")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageShell>
  );
}
