import { PageHeader } from "@/components/PageHeader";
import { useMemo } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { Download, FileText, Lock } from "lucide-react";
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, PieChart, Pie, Cell } from "recharts";
import { useAssets } from "@/hooks/use-asset-data";
import { useMyFixedAssetRoles } from "@/hooks/use-fixed-assets-data";
import { useAssetReporting } from "@/hooks/use-asset-accounting";
import type { AssetReportRow } from "@/hooks/use-asset-read";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { AssetReadError } from "@/components/AssetReadError";
import { AssetAmountsProtected } from "@/components/AssetAmountsProtected";
import { actionTooltip, canDo, maskAmount } from "@/lib/fixed-assets-roles";
import { exportToCSV } from "@/lib/csv-export";
import { Link } from "react-router-dom";
import { useAssetDisposals } from "@/hooks/use-asset-read";
import { exportToPDF } from "@/lib/pdf-export";
import { usePersistentState } from "@/hooks/use-persistent-state";

const COLORS = ["hsl(var(--chart-1))", "hsl(var(--chart-2))", "hsl(var(--chart-3))", "hsl(var(--chart-4))", "hsl(var(--chart-5))"];
const reportFields = [
  { key: "month", header: "Mois" },
  { key: "linear", header: "Linéaire" },
  { key: "declining", header: "Dégressif" },
  { key: "total", header: "Dotations" },
  { key: "gross_value", header: "Brut à la clôture" },
  { key: "accumulated", header: "Cumul à la clôture" },
  { key: "net_book_value", header: "VNC à la clôture" },
] as const;

export default function AssetsReporting() {
  const perms = useMyFixedAssetRoles();
  const canViewAmounts = canDo(perms, "view_sensitive");
  const currency = useTenantCurrency();
  const assetQuery = useAssets();
  const { data: assets = [] } = assetQuery;

  const today = new Date();
  const defaultFrom = new Date(today.getFullYear(), today.getMonth() - 5, 1).toISOString().slice(0, 10);
  const defaultTo = today.toISOString().slice(0, 10);
  const [from, setFrom] = usePersistentState<string>("fa-rep:from", defaultFrom);
  const [to, setTo] = usePersistentState<string>("fa-rep:to", defaultTo);
  const validPeriod = Boolean(from && to && from <= to);
  const reportQuery = useAssetReporting(from, to, validPeriod && canViewAmounts);
  const { data: monthly = [] } = reportQuery;
  const canExport = canViewAmounts && validPeriod && !reportQuery.isError && !reportQuery.isLoading && monthly.length > 0 && canDo(perms, "export");
  const reportColumns = reportFields.map(({ key, header }) => ({ key, header: key === "month" ? header : `${header} (${currency})` }));
  const currentAssets = useMemo(() => assets.filter(asset => asset.status !== "disposed"), [assets]);

  const categoryBreakdown = useMemo(() => {
    const map = new Map<string, number>();
    currentAssets.forEach((a) => {
      const k = a.category?.name || "Sans catégorie";
      map.set(k, (map.get(k) || 0) + Number(a.acquisition_cost));
    });
    return [...map.entries()].map(([name, value], i) => ({ name, value, color: COLORS[i % COLORS.length] }));
  }, [currentAssets]);

  // Tableau des mouvements de la période par catégorie : ouverture, entrées, sorties, clôture (valeurs brutes du registre).
  const { data: disposals = [] } = useAssetDisposals();
  const movements = useMemo(() => {
    if (!validPeriod) return [];
    const exitDate = new Map(disposals.map((d) => [d.asset_id, d.disposal_date]));
    const map = new Map<string, { opening: number; entries: number; exits: number }>();
    assets.forEach((a) => {
      const cost = Number(a.acquisition_cost ?? 0);
      const k = a.category?.name || "Sans catégorie";
      const cur = map.get(k) || { opening: 0, entries: 0, exits: 0 };
      const leftOn = exitDate.get(a.id);
      if (a.acquisition_date < from && !(leftOn && leftOn < from)) cur.opening += cost;
      if (a.acquisition_date >= from && a.acquisition_date <= to) cur.entries += cost;
      if (leftOn && leftOn >= from && leftOn <= to && a.acquisition_date <= to) cur.exits += cost;
      map.set(k, cur);
    });
    return [...map.entries()].map(([category, v]) => ({ category, ...v, closing: v.opening + v.entries - v.exits })).sort((a, b) => a.category.localeCompare(b.category));
  }, [assets, disposals, from, to, validPeriod]);

  const locationBreakdown = useMemo(() => {
    const map = new Map<string, { cost: number; nbv: number; count: number }>();
    currentAssets.forEach((a) => {
      const k = a.location || "Non assigné";
      const cur = map.get(k) || { cost: 0, nbv: 0, count: 0 };
      cur.cost += Number(a.acquisition_cost);
      cur.nbv += Number(a.net_book_value);
      cur.count += 1;
      map.set(k, cur);
    });
    return [...map.entries()].map(([dept, v]) => ({ dept, ...v }));
  }, [currentAssets]);

  const handleExport = () => {
    if (!canExport) return;
    exportToCSV(monthly, reportColumns, `assets-depreciation-${from}_${to}`);
  };

  const handleExportPDF = () => {
    if (!canExport) return;
    exportToPDF<AssetReportRow>({
      filename: `assets-depreciation-${from}_${to}.pdf`,
      title: "Rapports des immobilisations — dotations et clôtures mensuelles",
      subtitle: `Période : ${from} → ${to}`,
      columns: reportColumns.map(column => ({ ...column, format: row => {
        const value = row[column.key];
        if (column.key === "month") return row.month;
        return value === null ? "—" : Number(value).toLocaleString("fr-FR", { maximumFractionDigits: 2 });
      } })),
      rows: monthly,
    });
  };

  const csvTooltip = actionTooltip(perms, "export", "Exporter les dotations en CSV");
  const pdfTooltip = actionTooltip(perms, "export", "Exporter les dotations en PDF");

  return (
    <PageShell>
      <Breadcrumb items={[{ label: "Finance" }, { label: "Immobilisations", href: "/assets" }, { label: "Rapports" }]} />
      <GuidanceBanner title="Rapports des immobilisations" description="Dotations SYSCOHADA, VNC, amortissements cumulés par catégorie et localisation." />

      <PageHeader title="Rapports" actions={<div className="flex flex-wrap items-center gap-2">
          <Input aria-label="Période du" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-8 w-[140px] text-xs" />
          <Input aria-label="Période au" type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-8 w-[140px] text-xs" />
          <Button size="sm" variant="outline" className="gap-1.5"
            disabled={!canExport}
            onClick={handleExport}
            aria-label={csvTooltip} title={csvTooltip}>
            {canDo(perms, "export") ? <Download className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            Export CSV
          </Button>
          <Button size="sm" variant="outline" className="gap-1.5"
            disabled={!canExport}
            onClick={handleExportPDF}
            aria-label={pdfTooltip} title={pdfTooltip}>
            {canDo(perms, "export") ? <FileText className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
            Export PDF
          </Button>
        </div>} />

      {!canViewAmounts ? <AssetAmountsProtected /> : !validPeriod ? <p role="alert" className="mb-4 text-sm text-destructive">Sélectionnez une période valide.</p> : reportQuery.isError ? (
        <AssetReadError title="Historique des immobilisations indisponible" query={reportQuery} />
      ) : reportQuery.isLoading ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
          <Skeleton className="h-[320px]" /><Skeleton className="h-[320px]" />
        </div>
      ) : monthly.length === 0 ? (
        <Card className="border-border mb-4"><CardContent className="p-8 text-center text-sm text-muted-foreground">
          Aucune dotation enregistrée pour la période {from} → {to}.
        </CardContent></Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
          <Card className="border-border">
            <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">Dotations mensuelles ({currency})</CardTitle></CardHeader>
            <CardContent className="p-4 pt-0">
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={monthly}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                  <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                  <Tooltip contentStyle={{ fontSize: 11, background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 6 }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="linear" name="Linéaire" fill="hsl(var(--chart-1))" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="declining" name="Dégressif" fill="hsl(var(--chart-2))" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </CardContent>
          </Card>

          <Card className="border-border">
            <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">VNC et amortissements cumulés en fin de mois ({currency})</CardTitle></CardHeader>
            <CardContent className="p-4 pt-0">
              <ResponsiveContainer width="100%" height={280}>
                <LineChart data={monthly}>
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                  <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                  <Tooltip contentStyle={{ fontSize: 11, background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 6 }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Line type="monotone" dataKey="net_book_value" name="VNC" stroke="hsl(var(--chart-1))" strokeWidth={2} dot={{ r: 3 }} />
                  <Line type="monotone" dataKey="accumulated" name="Cumul" stroke="hsl(var(--chart-2))" strokeWidth={2} dot={{ r: 3 }} />
                </LineChart>
              </ResponsiveContainer>
              {monthly.some(month => month.net_book_value === null || month.accumulated === null) && (
                <p className="mt-2 text-xs text-muted-foreground">Historique indisponible pour les mois où un cumul de reprise est inconnu.</p>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {assetQuery.isError ? <AssetReadError title="Répartition du registre indisponible" query={assetQuery} /> : assetQuery.isLoading ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4"><Skeleton className="h-72" /><Skeleton className="h-72 lg:col-span-2" /></div>
      ) : <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <Card className="border-border">
          <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">Registre actuel par catégorie</CardTitle></CardHeader>
          <CardContent className="p-4 pt-0">
            {categoryBreakdown.length === 0 ? (
              <div className="text-xs text-muted-foreground py-8 text-center">Aucun actif.</div>
            ) : (
              <>
                {canViewAmounts ? <ResponsiveContainer width="100%" height={200}>
                  <PieChart>
                    <Pie data={categoryBreakdown} cx="50%" cy="50%" innerRadius={45} outerRadius={75} dataKey="value" paddingAngle={3}>
                      {categoryBreakdown.map((e, i) => <Cell key={i} fill={e.color} />)}
                    </Pie>
                    <Tooltip formatter={(v: number) => `${maskAmount(perms, v)} ${currency}`} contentStyle={{ fontSize: 11, background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 6 }} />
                  </PieChart>
                </ResponsiveContainer> : <AssetAmountsProtected />}
                <div className="space-y-2 mt-2">
                  {categoryBreakdown.map((c) => (
                    <div key={c.name} className="flex flex-wrap items-center justify-between text-xs">
                      <div className="flex items-center gap-2"><div className="w-2.5 h-2.5 rounded-full" style={{ background: c.color }} /><span className="text-muted-foreground">{c.name}</span></div>
                      <span className="font-mono font-medium">{maskAmount(perms, c.value)}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </CardContent>
        </Card>

        <Card className="border-border col-span-1 lg:col-span-2" data-testid="asset-movements-by-category">
          <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">Mouvements de la période par catégorie (valeurs brutes)</CardTitle></CardHeader>
          <CardContent className="p-4 pt-0 space-y-2">
            {movements.length === 0 ? <div className="text-xs text-muted-foreground py-8 text-center">Aucune immobilisation sur la période.</div> : (
              <Table aria-label="Mouvements par catégorie">
                <TableHeader><TableRow className="bg-muted/30">
                  <TableHead className="text-[11px] font-semibold">Catégorie</TableHead><TableHead className="text-[11px] font-semibold text-right">Ouverture</TableHead>
                  <TableHead className="text-[11px] font-semibold text-right">Entrées</TableHead><TableHead className="text-[11px] font-semibold text-right">Sorties</TableHead>
                  <TableHead className="text-[11px] font-semibold text-right">Clôture</TableHead></TableRow></TableHeader>
                <TableBody>{movements.map((m) => (
                  <TableRow key={m.category} className="text-xs"><TableCell className="font-medium">{m.category}</TableCell>
                    <TableCell className="text-right font-mono">{maskAmount(perms, m.opening)}</TableCell><TableCell className="text-right font-mono">{maskAmount(perms, m.entries)}</TableCell>
                    <TableCell className="text-right font-mono">{maskAmount(perms, m.exits)}</TableCell><TableCell className="text-right font-mono font-medium">{maskAmount(perms, m.closing)}</TableCell></TableRow>))}
                </TableBody>
              </Table>)}
            <p className="text-xs text-muted-foreground">Tableau tiré du registre. Les notes annexes 3A (immobilisations) et 3C (amortissements), calculées sur le grand livre, sont dans <Link className="text-primary underline underline-offset-2" to="/journal/reporting?tab=annex">Grand livre → Rapports → Notes annexes</Link>.</p>
          </CardContent>
        </Card>

        <Card className="border-border col-span-1 lg:col-span-2">
          <CardHeader className="p-4 pb-2"><CardTitle className="text-sm">Registre actuel par localisation</CardTitle></CardHeader>
          <CardContent className="p-4 pt-0">
            {locationBreakdown.length === 0 ? (
              <div className="text-xs text-muted-foreground py-8 text-center">Aucune donnée.</div>
            ) : (
              <Table aria-label="Synthèse par localisation">
                <TableHeader>
                  <TableRow className="bg-muted/30">
                    <TableHead className="text-[11px] font-semibold">Localisation</TableHead>
                    <TableHead className="text-[11px] font-semibold text-right">Actifs</TableHead>
                    <TableHead className="text-[11px] font-semibold text-right">Coût</TableHead>
                    <TableHead className="text-[11px] font-semibold text-right">VNC</TableHead>
                    <TableHead className="text-[11px] font-semibold">% Amorti</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {locationBreakdown.map((d) => (
                    <TableRow key={d.dept} className="text-xs">
                      <TableCell className="font-medium">{d.dept}</TableCell>
                      <TableCell className="text-right">{d.count}</TableCell>
                      <TableCell className="text-right font-mono">{maskAmount(perms, d.cost)}</TableCell>
                      <TableCell className="text-right font-mono">{maskAmount(perms, d.nbv)}</TableCell>
                      <TableCell>
                        {canViewAmounts ? <div className="flex items-center gap-2">
                          <Progress value={d.cost > 0 ? ((d.cost - d.nbv) / d.cost) * 100 : 0} className="h-1.5 w-16" />
                          <span className="text-[10px]">{d.cost > 0 ? Math.round(((d.cost - d.nbv) / d.cost) * 100) : 0}%</span>
                        </div> : <span>•••••</span>}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>}
    </PageShell>
  );
}
