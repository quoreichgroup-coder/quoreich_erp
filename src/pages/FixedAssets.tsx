import { PageHeader } from "@/components/PageHeader";
import { AssetAcquisitionDialog, AssetAcquisitionCancellation } from "@/components/AssetAcquisitionDialog";
import { useState, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Progress } from "@/components/ui/progress";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Plus, Download, RefreshCw, Search, X, Building2,
  TrendingDown, Calculator, AlertTriangle, CheckCircle2, FileText, ArrowRight,
  Wrench, ShieldCheck, FileWarning
} from "lucide-react";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell
} from "recharts";
import { useAssets, useAssetCategories } from "@/hooks/use-asset-data";
import { useRunMonthlyDepreciation, useMyFixedAssetRoles, useAssetKpis } from "@/hooks/use-fixed-assets-data";
import { AssetDepreciationPanel } from "@/components/AssetDepreciationPanel";
import { DepreciationRunConfirm } from "@/components/AssetLedgerTabs";
import { AssetLocationEditor } from "@/components/AssetLocationField";
import { useTenantId } from "@/hooks/use-tenant";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { AssetReadError } from "@/components/AssetReadError";
import { AssetAmountsProtected } from "@/components/AssetAmountsProtected";
import { exportToCSV } from "@/lib/csv-export";
import { restoreFocus } from "@/lib/focus-return";
import { canDo, actionTooltip, maskAmount } from "@/lib/fixed-assets-roles";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { localIsoDate, formatDate, formatNumber, getFormatLocale } from "@/lib/locale-format";

const METHOD_LABELS: Record<string, string> = lazyValue(() => ({
  straight_line: tr("assets:dashboard.method_straight_line"),
  declining_balance: tr("assets:dashboard.method_declining_balance"),
}));
const STATUS_LABELS: Record<string, string> = lazyValue(() => ({
  active: tr("assets:dashboard.status_active"),
  fully_depreciated: tr("assets:dashboard.status_fully_depreciated"),
  disposed: tr("assets:dashboard.status_disposed"),
  under_maintenance: tr("assets:dashboard.status_under_maintenance"),
}));
const ALERT_TYPE_LABELS: Record<string, string> = lazyValue(() => ({
  maintenance: tr("assets:control.type_maintenance"),
  warranty: tr("assets:control.type_warranty"),
  end_of_life: tr("assets:control.type_end_of_life"),
}));
const SEVERITY_LABELS: Record<string, string> = lazyValue(() => ({
  critical: tr("assets:control.severity_critical"),
  warning: tr("assets:control.severity_warning"),
  info: tr("assets:control.severity_info"),
}));
// Dates ISO (AAAA-MM-JJ) affichées selon la locale (JJ/MM/AAAA en français), sans décalage de fuseau.
const dateFr = (iso: string | null | undefined) => formatDate(iso);

/* ─── Helpers ─── */
function statusVariant(s: string) {
  switch (s) {
    case "active": return "default";
    case "fully_depreciated": return "secondary";
    case "disposed": return "destructive";
    case "under_maintenance": return "outline";
    default: return "default";
  }
}

const CHART_COLORS = ["hsl(var(--chart-1))", "hsl(var(--chart-2))", "hsl(var(--chart-3))", "hsl(var(--chart-4))", "hsl(var(--chart-5))"];

function alertBackground(severity: "critical" | "warning" | "info") {
  switch (severity) {
    case "critical": return "bg-destructive/5 border-destructive/20";
    case "warning": return "bg-warning/5 border-warning/20";
    default: return "bg-muted/30 border-border";
  }
}

function HeaderActions({ onExport }: { onExport?: () => void }) {
  const { t } = useTranslation("assets");
  const navigate = useNavigate();
  const perms = useMyFixedAssetRoles();
  const runDep = useRunMonthlyDepreciation();
  const runTrigger = useRef<HTMLButtonElement | null>(null);
  const [confirmRun, setConfirmRun] = useState(false);
  const now = new Date();
  const currentPeriod = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const canCreate = canDo(perms, "create_asset");
  const canRun = canDo(perms, "run_depreciation");
  const canExport = canDo(perms, "export") && canDo(perms, "view_sensitive");
  const createTip = actionTooltip(perms, "create_asset", t("dashboard.tip_create"));
  const runTip = actionTooltip(perms, "run_depreciation", t("dashboard.tip_run"));
  const exportTip = actionTooltip(perms, "export", t("dashboard.tip_export"));
  return (
    <PageHeader title={t("dashboard.title")} actions={<div className="flex flex-wrap gap-2">
        <AssetAcquisitionDialog primary disabled={!canCreate} />
        <Button size="sm" variant="outline" className="gap-1.5" disabled={!canCreate} aria-label={createTip} title={createTip}
          onClick={() => navigate("/assets/master-data?create=1")}>
          <Plus className="w-3.5 h-3.5" />{t("dashboard.without_invoice")}
        </Button>
        <Button
          ref={runTrigger} size="sm" variant="outline" className="gap-1.5"
          disabled={!canRun || runDep.isPending}
          aria-label={runTip} title={runTip}
          onClick={() => { if (canRun) setConfirmRun(true); }}
        >
          <RefreshCw className="w-3.5 h-3.5" />{runDep.isPending ? t("dashboard.running") : t("dashboard.run")}
        </Button>
        {onExport && <Button size="sm" variant="outline" className="gap-1.5" disabled={!canExport} aria-label={exportTip} title={exportTip} onClick={onExport}>
          <Download className="w-3.5 h-3.5" />{t("dashboard.export")}
        </Button>}
        <DepreciationRunConfirm period={currentPeriod} open={confirmRun} pending={runDep.isPending} returnFocusRef={runTrigger}
          onClose={() => setConfirmRun(false)} onConfirm={() => runDep.mutate(`${currentPeriod}-01`, { onSettled: () => setConfirmRun(false) })} />
      </div>} />
  );
}

/* ─── Component ─── */
export default function FixedAssets() {
  const { data: tenantId } = useTenantId();
  return <FixedAssetsContent key={tenantId} />;
}

function FixedAssetsContent() {
  const { t } = useTranslation("assets");
  const unknownLocation = t("dashboard.location_unknown");
  const uncategorized = t("dashboard.uncategorized");
  const permissions = useMyFixedAssetRoles();
  const canViewAmounts = canDo(permissions, "view_sensitive");
  const fmt = (n: number) => canViewAmounts ? formatNumber(Number(n)) : "•••••";
  const currency = useTenantCurrency();
  const assetQuery = useAssets();
  const categoryQuery = useAssetCategories();
  const kpiQuery = useAssetKpis();
  const { data: assets = [] } = assetQuery;
  const { data: categories = [] } = categoryQuery;
  const { data: kpis } = kpiQuery;

  const [activeTab, setActiveTab] = useState("register");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [methodFilter, setMethodFilter] = useState("all");
  const [locationFilter, setLocationFilter] = useState("all");
  const [selectedAssetId, setSelectedAssetId] = useState<string>();
  const [detailTab, setDetailTab] = useState("summary");
  const detailTrigger = useRef<HTMLButtonElement | null>(null);
  const assetsReady = !assetQuery.isLoading && !assetQuery.isError;
  const selectedAsset = assetsReady ? assets.find(asset => asset.id === selectedAssetId) : undefined;
  const locations = useMemo(() => [...new Set(assets.map(asset => asset.location?.trim() || unknownLocation))].sort((a, b) => a.localeCompare(b, getFormatLocale())), [assets, unknownLocation]);

  const openDetail = (id: string, trigger: HTMLButtonElement | null) => {
    detailTrigger.current = trigger;
    setSelectedAssetId(id);
    setDetailTab("summary");
  };

  // Generate alerts from real data
  const alerts = useMemo(() => {
    const result: { assetCode: string; type: string; message: string; severity: "critical" | "warning" | "info"; dueDate: string }[] = [];
    const now = new Date();
    assets.filter(a => a.status !== "disposed").forEach((a) => {
      if (a.next_maintenance) {
        const maint = new Date(a.next_maintenance);
        const daysUntil = Math.ceil((maint.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
        if (daysUntil <= 0) result.push({ assetCode: a.asset_code, type: "maintenance", message: t("dashboard.alert_maintenance_overdue", { name: a.name }), severity: "critical", dueDate: a.next_maintenance });
        else if (daysUntil <= 14) result.push({ assetCode: a.asset_code, type: "maintenance", message: t("dashboard.alert_maintenance_due", { days: daysUntil, name: a.name }), severity: "warning", dueDate: a.next_maintenance });
      }
      if (a.warranty_expiry) {
        const warr = new Date(a.warranty_expiry);
        const daysUntil = Math.ceil((warr.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
        if (daysUntil <= 0) result.push({ assetCode: a.asset_code, type: "warranty", message: t("dashboard.alert_warranty_expired", { name: a.name }), severity: "info", dueDate: a.warranty_expiry });
        else if (daysUntil <= 90) result.push({ assetCode: a.asset_code, type: "warranty", message: t("dashboard.alert_warranty_expiring", { days: daysUntil, name: a.name }), severity: "warning", dueDate: a.warranty_expiry });
      }
      if (a.status === "active") {
        const elapsed = (now.getTime() - new Date(a.acquisition_date).getTime()) / (1000 * 60 * 60 * 24 * 30);
        const remaining = a.useful_life_months - elapsed;
        if (remaining <= 0) result.push({ assetCode: a.asset_code, type: "end_of_life", message: t("dashboard.alert_life_exceeded", { name: a.name }), severity: "critical", dueDate: a.acquisition_date });
        else if (remaining <= 12) result.push({ assetCode: a.asset_code, type: "end_of_life", message: t("dashboard.alert_life_ending", { name: a.name }), severity: "warning", dueDate: a.acquisition_date });
      }
    });
    const severityOrder = { critical: 0, warning: 1, info: 2 };
    return result.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);
  }, [assets, t]);

  const filtered = useMemo(() => {
    return assets.filter((a) => {
      const matchSearch = !search || a.name.toLowerCase().includes(search.toLowerCase()) || a.asset_code.toLowerCase().includes(search.toLowerCase());
      const matchCat = categoryFilter === "all" || a.category_id === categoryFilter;
      const matchStatus = statusFilter === "all" || a.status === statusFilter;
      const matchMethod = methodFilter === "all" || a.depreciation_method === methodFilter;
      const matchLocation = locationFilter === "all" || (a.location?.trim() || unknownLocation) === locationFilter;
      return matchSearch && matchCat && matchStatus && matchMethod && matchLocation;
    });
  }, [assets, search, categoryFilter, statusFilter, methodFilter, locationFilter, unknownLocation]);

  // Category breakdown for pie chart
  const categoryBreakdown = useMemo(() => {
    const map = new Map<string, { name: string; value: number }>();
    assets.filter(a => a.status !== "disposed").forEach((a) => {
      const catName = a.category?.name || uncategorized;
      const existing = map.get(catName) || { name: catName, value: 0 };
      existing.value += Number(a.acquisition_cost);
      map.set(catName, existing);
    });
    return Array.from(map.values()).map((c, i) => ({ ...c, color: CHART_COLORS[i % CHART_COLORS.length] }));
  }, [assets, uncategorized]);

  const handleExport = () => {
    if (!canDo(permissions, "export") || !canViewAmounts) return;
    exportToCSV(filtered.map(asset => ({
      code: asset.asset_code, name: asset.name, category: asset.category?.name ?? "",
      method: asset.depreciation_method, cost: Number(asset.acquisition_cost),
      nbv: Number(asset.net_book_value), status: asset.status, location: asset.location ?? "",
    })), [
      { key: "code", header: t("dashboard.col_code") }, { key: "name", header: t("dashboard.col_name") },
      { key: "category", header: t("dashboard.col_category") }, { key: "method", header: t("dashboard.col_method") },
      { key: "cost", header: t("dashboard.col_cost_currency", { currency }) }, { key: "nbv", header: t("dashboard.col_nbv_currency", { currency }) },
      { key: "status", header: t("dashboard.col_status") }, { key: "location", header: t("dashboard.col_location") },
    ], `${t("dashboard.export_file")}-${localIsoDate()}`);
  };

  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("dashboard.crumb_finance") }, { label: t("dashboard.title"), href: "/assets" }, { label: activeTab === "register" ? t("dashboard.crumb_register") : activeTab === "depreciation" ? t("dashboard.crumb_depreciation") : activeTab === "alerts" ? t("dashboard.crumb_alerts") : activeTab === "analytics" ? t("dashboard.crumb_analytics") : t("dashboard.crumb_gl") }]} />
      <GuidanceBanner title={t("dashboard.banner_title")} description={t("dashboard.banner_description")} />

      <HeaderActions onExport={activeTab === "register" && assetsReady && filtered.length > 0 ? handleExport : undefined} />

      {/* KPI Cards */}
      {kpiQuery.isError ? <AssetReadError title={t("dashboard.kpi_unavailable")} query={kpiQuery} /> : kpiQuery.isLoading ? (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-4">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-24" />)}</div>
      ) : kpis && <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-4">
        <Card className="border-border"><CardContent className="p-4">
          <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><Building2 className="w-3.5 h-3.5" />{t("dashboard.kpi_acquisitions")}</div>
          <div className="text-xl font-bold text-foreground">{maskAmount(permissions, kpis.gross_value)} <span className="text-xs font-normal text-muted-foreground">{currency}</span></div>
        </CardContent></Card>
        <Card className="border-border"><CardContent className="p-4">
          <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><TrendingDown className="w-3.5 h-3.5" />{t("dashboard.net_book_value")}</div>
          <div className="text-xl font-bold text-foreground">{maskAmount(permissions, kpis.net_book_value)} <span className="text-xs font-normal text-muted-foreground">{currency}</span></div>
          {canViewAmounts && kpis.gross_value != null && kpis.net_book_value != null && <Progress value={kpis.gross_value > 0 ? (kpis.net_book_value / kpis.gross_value) * 100 : 0} className="mt-2 h-1.5" />}
        </CardContent></Card>
        <Card className="border-border"><CardContent className="p-4">
          <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><Calculator className="w-3.5 h-3.5" />{t("dashboard.accumulated")}</div>
          <div className="text-xl font-bold text-foreground">{maskAmount(permissions, kpis.accumulated)} <span className="text-xs font-normal text-muted-foreground">{currency}</span></div>
        </CardContent></Card>
        <Card className="border-border"><CardContent className="p-4">
          <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><CheckCircle2 className="w-3.5 h-3.5" />{t("dashboard.kpi_registered")}</div>
          <div className="text-xl font-bold text-foreground">{kpis.active_count}</div>
        </CardContent></Card>
        <Card className="border-border"><CardContent className="p-4">
          <div className="flex items-center gap-2 text-muted-foreground text-xs mb-1"><AlertTriangle className="w-3.5 h-3.5" />{t("dashboard.kpi_alerts")}</div>
          {assetsReady ? <>
            <div className="text-xl font-bold text-destructive">{alerts.filter(a => a.severity === "critical").length}</div>
            <div className="text-[11px] text-warning mt-1">{t("dashboard.kpi_warnings", { number: alerts.filter(a => a.severity === "warning").length })}</div>
          </> : <div className="text-muted-foreground">—</div>}
        </CardContent></Card>
      </div>}

      {assetQuery.isError ? <AssetReadError title={t("dashboard.register_unavailable")} query={assetQuery} /> : assetQuery.isLoading ? (
        <Skeleton className="h-96" />
      ) : <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList className="mb-4 h-auto flex-wrap justify-start">
          <TabsTrigger value="register" className="gap-1.5"><FileText className="w-3.5 h-3.5" />{t("dashboard.tab_register")}</TabsTrigger>
          <TabsTrigger value="depreciation" className="gap-1.5"><TrendingDown className="w-3.5 h-3.5" />{t("dashboard.depreciation")}</TabsTrigger>
          <TabsTrigger value="alerts" className="gap-1.5"><AlertTriangle className="w-3.5 h-3.5" />{t("dashboard.tab_alerts", { number: alerts.length })}</TabsTrigger>
          <TabsTrigger value="analytics" className="gap-1.5"><Calculator className="w-3.5 h-3.5" />{t("dashboard.tab_analytics")}</TabsTrigger>
        </TabsList>

        {/* ─── ASSET REGISTER ─── */}
        <TabsContent value="register">
          <div className="flex flex-wrap gap-4">
            <div className="w-full sm:w-56 shrink-0 space-y-3">
              <Card className="border-border">
                <CardHeader className="p-3 pb-2"><CardTitle className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{t("dashboard.filters")}</CardTitle></CardHeader>
                <CardContent className="p-3 pt-0 space-y-3">
                  <label>
                    <span className="text-[11px] text-muted-foreground mb-1 block">{t("dashboard.col_category")}</span>
                    <Select value={categoryFilter} onValueChange={setCategoryFilter} disabled={categoryQuery.isLoading || categoryQuery.isError}>
                      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">{t("dashboard.all_categories")}</SelectItem>
                        {categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </label>
                  {categoryQuery.isError && <AssetReadError title={t("dashboard.categories_unavailable")} query={categoryQuery} />}
                  <label>
                    <span className="text-[11px] text-muted-foreground mb-1 block">{t("dashboard.col_status")}</span>
                    <Select value={statusFilter} onValueChange={setStatusFilter}>
                      <SelectTrigger aria-label={t("dashboard.filter_status")} className="h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">{t("dashboard.all_statuses")}</SelectItem>
                        <SelectItem value="active">{t("dashboard.status_active")}</SelectItem>
                        <SelectItem value="fully_depreciated">{t("dashboard.status_fully_depreciated")}</SelectItem>
                        <SelectItem value="disposed">{t("dashboard.status_disposed")}</SelectItem>
                        <SelectItem value="under_maintenance">{t("dashboard.status_under_maintenance")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </label>
                  <label>
                    <span className="text-[11px] text-muted-foreground mb-1 block">{t("dashboard.col_method")}</span>
                    <Select value={methodFilter} onValueChange={setMethodFilter}>
                      <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">{t("dashboard.all_methods")}</SelectItem>
                        <SelectItem value="straight_line">{t("dashboard.method_straight_line")}</SelectItem>
                        <SelectItem value="declining_balance">{t("dashboard.method_declining_balance")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </label>
                  <div className="min-w-0 space-y-1">
                    <label htmlFor="register-location" className="block text-[11px] text-muted-foreground">{t("dashboard.col_location")}</label>
                    <select id="register-location" className="h-9 w-full min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-xs" value={locationFilter} onChange={event => setLocationFilter(event.target.value)}>
                      <option value="all">{t("dashboard.all_locations")}</option>
                      {locations.map(location => <option key={location} value={location}>{location}</option>)}
                    </select>
                  </div>
                  <Button variant="ghost" size="sm" className="w-full text-xs" onClick={() => { setCategoryFilter("all"); setStatusFilter("all"); setMethodFilter("all"); setLocationFilter("all"); setSearch(""); }}>
                    <X className="w-3 h-3 mr-1" />{t("dashboard.clear")}
                  </Button>
                </CardContent>
              </Card>
            </div>

            <div className="flex-1 min-w-0">
              <div className="mb-3">
                <div className="relative">
                  <Search className="absolute left-2.5 top-2 w-3.5 h-3.5 text-muted-foreground" />
                  <Input aria-label={t("dashboard.search")} placeholder={t("dashboard.search")} value={search} onChange={(e) => setSearch(e.target.value)} className="pl-8 h-8 text-xs" />
                </div>
              </div>
              <Card className="border-border">
                <div className="overflow-auto">
                  <Table aria-label={t("dashboard.filters")}>
                    <TableHeader>
                      <TableRow className="bg-muted/30">
                        <TableHead className="text-[11px] font-semibold">{t("dashboard.col_code")}</TableHead>
                        <TableHead className="text-[11px] font-semibold">{t("dashboard.col_name")}</TableHead>
                        <TableHead className="text-[11px] font-semibold">{t("dashboard.col_category")}</TableHead>
                        <TableHead className="text-[11px] font-semibold">{t("dashboard.col_method")}</TableHead>
                        <TableHead className="text-[11px] font-semibold text-right">{t("dashboard.acquisition_cost")}</TableHead>
                        <TableHead className="text-[11px] font-semibold text-right">{t("dashboard.col_nbv")}</TableHead>
                        <TableHead className="text-[11px] font-semibold">{t("dashboard.col_status")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filtered.length === 0 ? (
                        <TableRow><TableCell colSpan={7} className="text-center text-sm text-muted-foreground py-8">{t("dashboard.empty_register")}</TableCell></TableRow>
                      ) : filtered.map((asset) => (
                        <TableRow key={asset.id} className="cursor-pointer hover:bg-muted/20 text-xs" onClick={event => openDetail(asset.id, event.currentTarget.querySelector("button"))}>
                          <TableCell className="font-mono text-[11px] text-primary"><Button type="button" variant="link" className="h-auto min-h-11 max-w-full justify-start whitespace-normal p-0 text-left md:min-h-0 md:whitespace-nowrap" onClick={(event) => { event.stopPropagation(); openDetail(asset.id, event.currentTarget); }}>{asset.asset_code}</Button></TableCell>
                          <TableCell className="font-medium max-w-[180px] truncate" title={asset.name}>{asset.name}</TableCell>
                          <TableCell className="text-muted-foreground">{asset.category?.name || "—"}</TableCell>
                          <TableCell>
                            <Badge variant="outline" className="text-[10px] capitalize">{METHOD_LABELS[asset.depreciation_method] ?? asset.depreciation_method}</Badge>
                          </TableCell>
                          <TableCell className="text-right font-mono">{maskAmount(permissions, asset.acquisition_cost)}</TableCell>
                          <TableCell className="text-right font-mono font-medium">{maskAmount(permissions, asset.net_book_value)}</TableCell>
                          <TableCell>
                            <Badge variant={statusVariant(asset.status)} className="text-[10px]">{STATUS_LABELS[asset.status] ?? asset.status}</Badge>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <div className="flex flex-wrap items-center justify-between px-4 py-2 border-t border-border text-[11px] text-muted-foreground">
                  <span>{t("dashboard.result_count", { shown: filtered.length, total: assets.length })}</span>
                </div>
              </Card>
            </div>
          </div>
        </TabsContent>

        {/* ─── DEPRECIATION TAB ─── */}
        <TabsContent value="depreciation">
          {!canViewAmounts ? <AssetAmountsProtected /> : <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <div className="col-span-1 lg:col-span-2 space-y-4">
              <Card className="border-border">
                <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("dashboard.chart_by_category")}</CardTitle></CardHeader>
                <CardContent className="p-4 pt-0">
                  <ResponsiveContainer width="100%" height={280}>
                    <BarChart data={categoryBreakdown}>
                      <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                      <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                      <Tooltip formatter={(v: number) => `${fmt(v)} ${currency}`} contentStyle={{ fontSize: 11, background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 6 }} />
                      <Bar dataKey="value" name={t("dashboard.acquisition_cost")} fill="hsl(var(--chart-1))" radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </CardContent>
              </Card>

              <Card className="border-border">
                <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("dashboard.comparison")}</CardTitle></CardHeader>
                <CardContent className="p-4 pt-0">
                  <Table aria-label={t("dashboard.comparison")}>
                    <TableHeader>
                      <TableRow className="bg-muted/30">
                        <TableHead className="text-[11px] font-semibold">{t("dashboard.col_asset")}</TableHead>
                        <TableHead className="text-[11px] font-semibold">{t("dashboard.col_method")}</TableHead>
                        <TableHead className="text-[11px] font-semibold text-right">{t("dashboard.col_cost")}</TableHead>
                        <TableHead className="text-[11px] font-semibold text-right">{t("dashboard.col_nbv")}</TableHead>
                        <TableHead className="text-[11px] font-semibold">{t("dashboard.col_progress")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {assets.filter(a => a.status !== "disposed").map((asset) => {
                        const depBase = Number(asset.acquisition_cost) - Number(asset.salvage_value);
                        const depPercent = depBase > 0 ? (Number(asset.accumulated_depreciation) / depBase) * 100 : 0;
                        return (
                          <TableRow key={asset.id} className="text-xs">
                            <TableCell className="font-medium">{asset.name}</TableCell>
                            <TableCell><Badge variant="outline" className="text-[10px] capitalize">{METHOD_LABELS[asset.depreciation_method] ?? asset.depreciation_method}</Badge></TableCell>
                            <TableCell className="text-right font-mono">{maskAmount(permissions, asset.acquisition_cost)}</TableCell>
                            <TableCell className="text-right font-mono">{maskAmount(permissions, asset.net_book_value)}</TableCell>
                            <TableCell className="w-32">
                              {canViewAmounts && <>
                              <div className="flex items-center gap-2">
                                <Progress value={Math.min(depPercent, 100)} className="h-1.5 flex-1" />
                                <span className="text-[10px] text-muted-foreground w-8 text-right">{Math.round(depPercent)}%</span>
                              </div>
                              </>}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </div>

            <div className="space-y-4">
              <Card className="border-border">
                <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("dashboard.asset_distribution")}</CardTitle></CardHeader>
                <CardContent className="p-4 pt-0">
                  {categoryBreakdown.length > 0 ? (
                    <>
                      <ResponsiveContainer width="100%" height={200}>
                        <PieChart>
                          <Pie data={categoryBreakdown} cx="50%" cy="50%" innerRadius={45} outerRadius={75} dataKey="value" paddingAngle={3}>
                            {categoryBreakdown.map((entry, i) => <Cell key={i} fill={entry.color} />)}
                          </Pie>
                          <Tooltip formatter={(v: number) => `${fmt(v)} ${currency}`} contentStyle={{ fontSize: 11, background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 6 }} />
                        </PieChart>
                      </ResponsiveContainer>
                      <div className="space-y-2 mt-2">
                        {categoryBreakdown.map((cat) => (
                          <div key={cat.name} className="flex flex-wrap items-center justify-between text-xs">
                            <div className="flex items-center gap-2">
                              <div className="w-2.5 h-2.5 rounded-full" style={{ background: cat.color }} />
                              <span className="text-muted-foreground">{cat.name}</span>
                            </div>
                            <span className="font-mono font-medium">{maskAmount(permissions, cat.value)}</span>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : (
                    <div className="text-center text-sm text-muted-foreground py-8">{t("dashboard.no_data")}</div>
                  )}
                </CardContent>
              </Card>

              <Card className="border-border">
                <CardHeader className="p-4 pb-2"><CardTitle className="text-sm flex items-center gap-2"><AlertTriangle className="w-3.5 h-3.5 text-destructive" />{t("dashboard.depreciation_alerts")}</CardTitle></CardHeader>
                <CardContent className="p-4 pt-0 space-y-2">
                  {assets.filter(a => a.status === "fully_depreciated").length === 0 ? (
                    <div className="text-xs text-muted-foreground">{t("dashboard.none_fully_depreciated")}</div>
                  ) : assets.filter(a => a.status === "fully_depreciated").map((a) => (
                    <div key={a.id} className="flex items-start gap-2 p-2 bg-destructive/5 border border-destructive/20 rounded text-xs">
                      <AlertTriangle className="w-3 h-3 text-destructive mt-0.5 shrink-0" />
                      <div><span className="font-medium">{a.asset_code}</span> {t("dashboard.fully_depreciated_note")}</div>
                    </div>
                  ))}
                </CardContent>
              </Card>
            </div>
          </div>}
        </TabsContent>

        {/* ─── ALERTS TAB ─── */}
        <TabsContent value="alerts">
          <div className="space-y-2">
            {alerts.length === 0 ? (
              <Card className="border-border"><CardContent className="p-8 text-center text-sm text-muted-foreground">{t("dashboard.no_alerts")}</CardContent></Card>
            ) : alerts.map((alert, i) => {
              const Icon = alert.type === "maintenance" ? Wrench : alert.type === "warranty" ? ShieldCheck : alert.type === "end_of_life" ? FileWarning : AlertTriangle;
              const bg = alertBackground(alert.severity);
              const iconColor = alert.severity === "critical" ? "text-destructive" : alert.severity === "warning" ? "text-warning" : "text-muted-foreground";
              return (
                <div key={i} className={`flex items-start gap-3 p-3 rounded-lg border ${bg} text-xs`}>
                  <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${iconColor}`} />
                  <div className="flex-1">
                    <div className="flex items-center gap-2 mb-0.5">
                      <Badge variant="outline" className="text-[10px]">{ALERT_TYPE_LABELS[alert.type] ?? alert.type}</Badge>
                      <span className="font-mono text-primary">{alert.assetCode}</span>
                    </div>
                    <div className="text-foreground">{alert.message}</div>
                    <div className="text-muted-foreground mt-1">{t("dashboard.due", { date: formatDate(alert.dueDate) })}</div>
                  </div>
                  <Badge variant={alert.severity === "critical" ? "destructive" : alert.severity === "warning" ? "secondary" : "outline"} className="text-[10px]">{SEVERITY_LABELS[alert.severity] ?? alert.severity}</Badge>
                </div>
              );
            })}
          </div>
        </TabsContent>

        {/* ─── ANALYTICS TAB ─── */}
        <TabsContent value="analytics">
          {!canViewAmounts ? <AssetAmountsProtected /> : <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="border-border">
              <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("dashboard.by_category")}</CardTitle></CardHeader>
              <CardContent className="p-4 pt-0">
                <ResponsiveContainer width="100%" height={250}>
                  <BarChart data={categoryBreakdown} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                    <XAxis type="number" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                    <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" width={120} />
                    <Tooltip formatter={(v: number) => `${fmt(v)} ${currency}`} contentStyle={{ fontSize: 11, background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 6 }} />
                    <Bar dataKey="value" name={t("dashboard.acquisition_cost")} fill="hsl(var(--chart-1))" radius={[0, 3, 3, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card className="border-border">
              <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("dashboard.summary_title")}</CardTitle></CardHeader>
              <CardContent className="p-4 pt-0">
                <Table aria-label={t("dashboard.summary_title")}>
                  <TableHeader>
                    <TableRow className="bg-muted/30">
                      <TableHead className="text-[11px] font-semibold">{t("dashboard.col_category")}</TableHead>
                      <TableHead className="text-[11px] font-semibold text-right">{t("dashboard.title")}</TableHead>
                      <TableHead className="text-[11px] font-semibold text-right">{t("dashboard.col_cost")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {categoryBreakdown.map(d => {
                      const count = assets.filter(a => a.status !== "disposed" && (a.category?.name || uncategorized) === d.name).length;
                      return (
                        <TableRow key={d.name} className="text-xs">
                          <TableCell className="font-medium">{d.name}</TableCell>
                          <TableCell className="text-right">{count}</TableCell>
                          <TableCell className="text-right font-mono">{maskAmount(permissions, d.value)}</TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>

            <Card className="border-border col-span-1 lg:col-span-2">
              <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">{t("dashboard.rules_title")}</CardTitle></CardHeader>
              <CardContent className="p-4 pt-0 space-y-2 text-xs text-muted-foreground">
                <div className="flex items-start gap-2"><ArrowRight className="w-3 h-3 mt-0.5 text-primary shrink-0" />{t("dashboard.rule_acquisition")}</div>
                <div className="flex items-start gap-2"><ArrowRight className="w-3 h-3 mt-0.5 text-primary shrink-0" />{t("dashboard.rule_depreciation")}</div>
                <div className="flex items-start gap-2"><ArrowRight className="w-3 h-3 mt-0.5 text-primary shrink-0" />{t("dashboard.rule_disposal")}</div>
                <div className="flex items-start gap-2"><ArrowRight className="w-3 h-3 mt-0.5 text-primary shrink-0" />{t("dashboard.rule_revaluation")}</div>
              </CardContent>
            </Card>
          </div>}
        </TabsContent>
      </Tabs>}

      {/* ─── Detail Side Panel ─── */}
      <Sheet open={!!selectedAsset} onOpenChange={(o) => !o && setSelectedAssetId(undefined)}>
        <SheetContent className="w-full max-w-full min-w-0 p-4 sm:max-w-[640px] sm:p-6" onCloseAutoFocus={event => {
          if (restoreFocus(detailTrigger.current, null)) event.preventDefault();
        }}>
          {selectedAsset && (
            <>
              <SheetHeader>
                <SheetTitle className="pr-6 break-words text-base flex flex-wrap items-center gap-2">
                  <Badge variant={statusVariant(selectedAsset.status)} className="text-[10px]">{STATUS_LABELS[selectedAsset.status] ?? selectedAsset.status}</Badge>
                  <span className="min-w-0 break-words">{selectedAsset.asset_code} — {selectedAsset.name}</span>
                </SheetTitle>
                <SheetDescription>{t("dashboard.sheet_description")}</SheetDescription>
              </SheetHeader>

              <Tabs value={detailTab} onValueChange={setDetailTab} className="mt-4">
                <TabsList className="w-full">
                  <TabsTrigger value="summary" className="flex-1 text-xs">{t("dashboard.tab_summary")}</TabsTrigger>
                  <TabsTrigger value="schedule" className="flex-1 text-xs">{t("dashboard.depreciation")}</TabsTrigger>
                </TabsList>

                <TabsContent value="summary" className="mt-4 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs [&>div]:min-w-0 [&>div]:break-words">
                    {[
                      [t("dashboard.col_category"), selectedAsset.category?.name || "—"],
                      [t("dashboard.col_method"), METHOD_LABELS[selectedAsset.depreciation_method] ?? selectedAsset.depreciation_method],
                      [t("dashboard.useful_life"), t("dashboard.months", { months: selectedAsset.useful_life_months })],
                      [t("dashboard.acquisition_date"), dateFr(selectedAsset.acquisition_date)],
                      [t("dashboard.warranty_end"), dateFr(selectedAsset.warranty_expiry)],
                      [t("dashboard.next_maintenance"), dateFr(selectedAsset.next_maintenance)],
                      [t("dashboard.assigned_to"), selectedAsset.assigned_to || "—"],
                    ].map(([label, value]) => (
                      <div key={label}>
                        <div className="text-muted-foreground">{label}</div>
                        <div className="font-medium text-foreground">{value}</div>
                      </div>
                    ))}
                  </div>

                  <Separator />
                  <AssetLocationEditor asset={selectedAsset} canEdit={canDo(permissions, "edit_asset")} />

                  <div className="space-y-2">
                    <AssetAcquisitionCancellation asset={selectedAsset} disabled={!permissions.canCreate} onDone={() => setSelectedAssetId(undefined)} />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs [&>div]:min-w-0 [&>div]:break-words">
                      <div><div className="text-muted-foreground">{t("dashboard.acquisition_cost")}</div><div className="font-mono font-bold text-foreground">{maskAmount(permissions, selectedAsset.acquisition_cost)} {currency}</div></div>
                      <div><div className="text-muted-foreground">{t("dashboard.salvage_value")}</div><div className="font-mono font-medium text-foreground">{maskAmount(permissions, selectedAsset.salvage_value)} {currency}</div></div>
                      <div><div className="text-muted-foreground">{t("dashboard.accumulated")}</div><div className="font-mono font-medium text-foreground">{maskAmount(permissions, selectedAsset.accumulated_depreciation)} {currency}</div></div>
                      <div><div className="text-muted-foreground">{t("dashboard.net_book_value")}</div><div className="font-mono font-bold text-primary">{maskAmount(permissions, selectedAsset.net_book_value)} {currency}</div></div>
                    </div>
                    {canViewAmounts && (() => {
                      const depBase = Number(selectedAsset.acquisition_cost) - Number(selectedAsset.salvage_value);
                      const pct = depBase > 0 ? (Number(selectedAsset.accumulated_depreciation) / depBase) * 100 : 0;
                      return (
                        <>
                          <Progress value={pct} className="h-2" />
                          <div className="text-[11px] text-muted-foreground text-center">{t("dashboard.progress_line", { percent: Math.round(pct), method: METHOD_LABELS[selectedAsset.depreciation_method] ?? selectedAsset.depreciation_method, months: selectedAsset.useful_life_months })}</div>
                        </>
                      );
                    })()}
                  </div>
                </TabsContent>

                <TabsContent value="schedule" className="mt-4">
                  <AssetDepreciationPanel key={selectedAsset.id} asset={selectedAsset} currency={currency} canViewAmounts={canDo(permissions, "view_sensitive")} />
                </TabsContent>
              </Tabs>
            </>
          )}
        </SheetContent>
      </Sheet>
    </PageShell>
  );
}
