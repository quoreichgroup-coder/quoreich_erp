import { useState } from "react";
import { LockKeyhole } from "lucide-react";
import { AssetReadError } from "@/components/AssetReadError";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAssetDepreciationPlan } from "@/hooks/use-asset-read";
import { buildAssetDepreciationView, type AssetDepreciationGranularity } from "@/lib/asset-depreciation-view";
import { formatDate, formatNumber } from "@/lib/locale-format";

export type AssetDepreciationPanelProps = {
  asset: {
    id: string; asset_code: string; acquisition_cost: number | null; accumulated_depreciation: number | null;
    net_book_value: number | null; useful_life_months: number; in_service_date: string | null; depreciation_method: string;
  };
  currency: string;
  canViewAmounts: boolean;
};

const columns = [
  { label: "Période", kind: "primary" as const }, { label: "Origine", wide: true },
  { label: "VNC d’ouverture" }, { label: "Dotation" }, { label: "Cumul à la clôture" }, { label: "VNC de clôture" },
];

export function AssetDepreciationPanel({ asset, currency, canViewAmounts }: AssetDepreciationPanelProps) {
  const [granularity, setGranularity] = useState<AssetDepreciationGranularity>("month");
  const plan = useAssetDepreciationPlan(canViewAmounts ? asset.id : undefined);
  const rows = buildAssetDepreciationView(canViewAmounts ? plan.data ?? [] : [], granularity);
  const amount = (value: number | null) => value == null ? "—" : formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const method = asset.depreciation_method === "straight_line" ? "Linéaire"
    : asset.depreciation_method === "declining_balance" ? "Dégressif" : asset.depreciation_method || "—";

  return (
    <Card className="w-full max-w-full">
      <CardHeader>
        <CardTitle>Suivi de la valeur</CardTitle>
        <CardDescription className="break-words">{asset.asset_code} · Coût, amortissements et valeur nette comptable (VNC).</CardDescription>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">
        <dl className="grid min-w-0 gap-3 text-sm sm:grid-cols-3">
          <div className="min-w-0"><dt className="text-muted-foreground">Durée d’amortissement</dt><dd>{asset.useful_life_months} mois</dd></div>
          <div className="min-w-0"><dt className="text-muted-foreground">Méthode</dt><dd className="break-words">{method}</dd></div>
          <div className="min-w-0"><dt className="text-muted-foreground">Mise en service</dt><dd>{formatDate(asset.in_service_date)}</dd></div>
        </dl>
        {!canViewAmounts ? (
          <Alert>
            <LockKeyhole className="size-4" />
            <AlertTitle>Montants protégés</AlertTitle>
            <AlertDescription>L’accès aux montants et au plan est réservé aux utilisateurs disposant du droit financier.</AlertDescription>
          </Alert>
        ) : (
          <>
            <dl className="grid min-w-0 gap-3 sm:grid-cols-3">
              {([
                ["Coût d’acquisition", asset.acquisition_cost],
                ["Cumul des amortissements", asset.accumulated_depreciation],
                ["Valeur nette comptable", asset.net_book_value],
              ] as const).map(([label, value]) => (
                <div key={label} className="min-w-0 rounded-md border p-3">
                  <dt className="text-sm text-muted-foreground">{label}</dt>
                  <dd className="break-words font-mono font-semibold tabular-nums">{amount(value)} {currency}</dd>
                </div>
              ))}
            </dl>
            <p className="text-sm text-muted-foreground">VNC = coût d’acquisition − cumul des amortissements. Ces valeurs sont celles du registre ; les prévisions ne les modifient pas.</p>
            <div className="flex min-w-0 flex-col items-start gap-2">
              <ToggleGroup type="single" variant="outline" value={granularity} aria-label="Période de consultation du plan"
                onValueChange={(value) => { if (value === "month" || value === "year") setGranularity(value); }}>
                <ToggleGroupItem value="month">Mois</ToggleGroupItem>
                <ToggleGroupItem value="year">Année civile</ToggleGroupItem>
              </ToggleGroup>
              <p className="text-sm text-muted-foreground">La consultation par année civile regroupe le plan sans changer la comptabilisation mensuelle.</p>
            </div>
            {plan.isError ? <AssetReadError title="Plan d’amortissement indisponible" query={plan} /> : plan.isLoading ? (
              <div role="status" aria-live="polite" className="flex flex-col gap-2">
                <span className="text-sm text-muted-foreground">Chargement du plan…</span>
                <Skeleton className="h-10 w-full" /><Skeleton className="h-24 w-full" />
              </div>
            ) : rows.length === 0 ? (
              <Alert>
                <AlertTitle>Aucune période disponible</AlertTitle>
                <AlertDescription>Le serveur ne fournit aucune période pour cette immobilisation.</AlertDescription>
              </Alert>
            ) : (
              <div role="region" tabIndex={0} aria-label="Défilement du plan d’amortissement"
                className="max-h-[28rem] min-w-0 max-w-full overflow-auto rounded-md border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Table scrollContainer={false} mobileColumns={columns}
                  aria-label={`Plan d’amortissement ${granularity === "month" ? "mensuel" : "annuel"} (${currency})`}>
                  <TableHeader><TableRow>
                    <TableHead>{granularity === "month" ? "Mois" : "Année civile"}</TableHead>
                    <TableHead>Origine</TableHead>
                    <TableHead className="text-right">VNC d’ouverture</TableHead>
                    <TableHead className="text-right">Dotation ({currency})</TableHead>
                    <TableHead className="text-right">Cumul à la clôture</TableHead>
                    <TableHead className="text-right">VNC de clôture</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>{rows.map((row) => (
                    <TableRow key={`${row.period}:${row.origin}`}>
                      <TableCell>{row.period}</TableCell>
                      <TableCell><Badge variant={row.origin === "posted" ? "secondary" : "outline"}>{row.origin === "posted" ? "Enregistrée" : "Prévision"}</Badge></TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{amount(row.openingNBV)}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{amount(row.depreciationCharge)}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{amount(row.accumulatedDep)}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{amount(row.closingNBV)}</TableCell>
                    </TableRow>
                  ))}</TableBody>
                </Table>
              </div>
            )}
            <p className="text-sm text-muted-foreground">« Enregistrée » indique une dotation présente dans le registre ; cela ne confirme pas le statut de sa pièce comptable. Une prévision reste indicative.</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
