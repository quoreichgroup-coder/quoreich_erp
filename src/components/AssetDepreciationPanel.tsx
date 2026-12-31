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
import { useAssetCostAdjustments } from "@/hooks/use-asset-accounting";
import { buildAssetDepreciationView, type AssetDepreciationGranularity } from "@/lib/asset-depreciation-view";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";

export type AssetDepreciationPanelProps = {
  asset: {
    id: string; asset_code: string; acquisition_cost: number | null; accumulated_depreciation: number | null;
    net_book_value: number | null; useful_life_months: number; in_service_date: string | null; depreciation_method: string;
  };
  currency: string;
  canViewAmounts: boolean;
};

const columns = lazyValue(() => [
  { label: tr("assets:depreciation.col_period"), kind: "primary" as const },
  { label: tr("assets:depreciation.col_origin"), wide: true },
  { label: tr("assets:depreciation.col_opening_nbv") },
  { label: tr("assets:depreciation.col_charge") },
  { label: tr("assets:depreciation.col_closing_accumulated") },
  { label: tr("assets:depreciation.col_closing_nbv") },
]);

export function AssetDepreciationPanel({ asset, currency, canViewAmounts }: AssetDepreciationPanelProps) {
  const { t } = useTranslation("assets");
  const [granularity, setGranularity] = useState<AssetDepreciationGranularity>("month");
  const plan = useAssetDepreciationPlan(canViewAmounts ? asset.id : undefined);
  const adjustments = useAssetCostAdjustments(canViewAmounts ? asset.id : undefined);
  const rows = buildAssetDepreciationView(canViewAmounts ? plan.data ?? [] : [], granularity);
  const amount = (value: number | null) => value == null ? "—" : formatNumber(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const method = asset.depreciation_method === "straight_line" ? t("depreciation.method_straight_line")
    : asset.depreciation_method === "declining_balance" ? t("depreciation.method_declining_balance") : asset.depreciation_method || "—";

  return (
    <Card className="w-full max-w-full">
      <CardHeader>
        <CardTitle>{t("depreciation.title")}</CardTitle>
        <CardDescription className="break-words">{t("depreciation.description", { code: asset.asset_code })}</CardDescription>
      </CardHeader>
      <CardContent className="flex min-w-0 flex-col gap-4">
        <dl className="grid min-w-0 gap-3 text-sm sm:grid-cols-3">
          <div className="min-w-0"><dt className="text-muted-foreground">{t("depreciation.duration")}</dt><dd>{t("depreciation.months", { months: asset.useful_life_months })}</dd></div>
          <div className="min-w-0"><dt className="text-muted-foreground">{t("depreciation.method")}</dt><dd className="break-words">{method}</dd></div>
          <div className="min-w-0"><dt className="text-muted-foreground">{t("depreciation.in_service")}</dt><dd>{formatDate(asset.in_service_date)}</dd></div>
        </dl>
        {(adjustments.data ?? []).length > 0 && (
          <ul className="space-y-1 text-xs" data-testid="asset-cost-adjustments">
            {(adjustments.data ?? []).map((a) => <li key={a.id}>
              {t("depreciation.cost_adjustment", { number: a.credit_note?.credit_note_number ?? "—", date: formatDate(a.adjustment_date), amount: amount(Number(a.amount)), currency })}
              {Number(a.depreciation_amount) > 0 && ` ${t("depreciation.cost_adjustment_reversed", { amount: amount(Number(a.depreciation_amount)), currency })}`}
            </li>)}
          </ul>
        )}
        {!canViewAmounts ? (
          <Alert>
            <LockKeyhole className="size-4" />
            <AlertTitle>{t("depreciation.protected_title")}</AlertTitle>
            <AlertDescription>{t("depreciation.protected_description")}</AlertDescription>
          </Alert>
        ) : (
          <>
            <dl className="grid min-w-0 gap-3 sm:grid-cols-3">
              {([
                [t("depreciation.acquisition_cost"), asset.acquisition_cost],
                [t("depreciation.accumulated"), asset.accumulated_depreciation],
                [t("depreciation.net_book_value"), asset.net_book_value],
              ] as const).map(([label, value]) => (
                <div key={label} className="min-w-0 rounded-md border p-3">
                  <dt className="text-sm text-muted-foreground">{label}</dt>
                  <dd className="break-words font-mono font-semibold tabular-nums">{amount(value)} {currency}</dd>
                </div>
              ))}
            </dl>
            <p className="text-sm text-muted-foreground">{t("depreciation.formula")}</p>
            <div className="flex min-w-0 flex-col items-start gap-2">
              <ToggleGroup type="single" variant="outline" value={granularity} aria-label={t("depreciation.granularity")}
                onValueChange={(value) => { if (value === "month" || value === "year") setGranularity(value); }}>
                <ToggleGroupItem value="month">{t("depreciation.month")}</ToggleGroupItem>
                <ToggleGroupItem value="year">{t("depreciation.calendar_year")}</ToggleGroupItem>
              </ToggleGroup>
              <p className="text-sm text-muted-foreground">{t("depreciation.year_note")}</p>
            </div>
            {plan.isError ? <AssetReadError title={t("depreciation.unavailable")} query={plan} /> : plan.isLoading ? (
              <div role="status" aria-live="polite" className="flex flex-col gap-2">
                <span className="text-sm text-muted-foreground">{t("depreciation.loading")}</span>
                <Skeleton className="h-10 w-full" /><Skeleton className="h-24 w-full" />
              </div>
            ) : rows.length === 0 ? (
              <Alert>
                <AlertTitle>{t("depreciation.empty_title")}</AlertTitle>
                <AlertDescription>{t("depreciation.empty_description")}</AlertDescription>
              </Alert>
            ) : (
              <div role="region" tabIndex={0} aria-label={t("depreciation.scroll_region")}
                className="max-h-[28rem] min-w-0 max-w-full overflow-auto rounded-md border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Table scrollContainer={false} mobileColumns={columns}
                  aria-label={t(granularity === "month" ? "depreciation.table_monthly" : "depreciation.table_yearly", { currency })}>
                  <TableHeader><TableRow>
                    <TableHead>{granularity === "month" ? t("depreciation.month") : t("depreciation.calendar_year")}</TableHead>
                    <TableHead>{t("depreciation.col_origin")}</TableHead>
                    <TableHead className="text-right">{t("depreciation.col_opening_nbv")}</TableHead>
                    <TableHead className="text-right">{t("depreciation.col_charge_currency", { currency })}</TableHead>
                    <TableHead className="text-right">{t("depreciation.col_closing_accumulated")}</TableHead>
                    <TableHead className="text-right">{t("depreciation.col_closing_nbv")}</TableHead>
                  </TableRow></TableHeader>
                  <TableBody>{rows.map((row) => (
                    <TableRow key={`${row.period}:${row.origin}`}>
                      <TableCell>{row.period}</TableCell>
                      <TableCell><Badge variant={row.origin === "posted" ? "secondary" : "outline"}>{row.origin === "posted" ? t("depreciation.posted") : t("depreciation.forecast")}</Badge></TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{amount(row.openingNBV)}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{amount(row.depreciationCharge)}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{amount(row.accumulatedDep)}</TableCell>
                      <TableCell className="text-right font-mono tabular-nums">{amount(row.closingNBV)}</TableCell>
                    </TableRow>
                  ))}</TableBody>
                </Table>
              </div>
            )}
            <p className="text-sm text-muted-foreground">{t("depreciation.posted_note")}</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
