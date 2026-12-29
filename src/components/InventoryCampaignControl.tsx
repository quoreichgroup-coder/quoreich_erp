import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
import { INVENTORY_QUERY_KEYS } from "@/lib/inventory-cache";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, type MobileTableColumn } from "@/components/ui/table";
import { useWarehouses } from "@/hooks/use-inventory-data";
import { campaignTabTarget, inventoryCampaignControl, type InventoryCampaignReview } from "@/lib/inventory-campaign";
import { exportToXLSX } from "@/lib/xlsx";
import { formatNumber } from "@/lib/locale-format";

type ControlAction = "review" | "request_recount" | "validate";
const display = (number: number | null) => number === null ? "—" : formatNumber(number, { maximumFractionDigits: 4 });

export function InventoryCampaignControl({
  tenantId, campaignId, defaultWarehouseId, canExport,
}: { tenantId: string; campaignId?: string; defaultWarehouseId?: string; canExport: boolean }) {
  useTranslation("inventory");
  const { data: warehouses = [] } = useWarehouses();
  const [params] = useSearchParams();
  const [chosenWarehouse, setWarehouse] = useState<string>();
  const warehouse = chosenWarehouse ?? defaultWarehouseId ?? "";
  const [review, setReview] = useState<InventoryCampaignReview | null>(null);
  const client = useQueryClient();
  const selected = useQuery({
    queryKey: ["inventory-campaign-review-active", tenantId, warehouse],
    enabled: !campaignId && Boolean(warehouse),
    queryFn: () => inventoryCampaignControl<{ id: string } | null>("active_review", warehouse),
    retry: false,
  });
  const selectedId = campaignId ?? selected.data?.id;
  const operation = useMutation({
    mutationFn: ({ action, id }: { action: ControlAction; id: string }) =>
      inventoryCampaignControl<InventoryCampaignReview>(action, id),
    onSuccess: (data, { action }) => {
      setReview(data);
      if (action !== "review") {
        void client.invalidateQueries({ queryKey: ["inventory-campaign-recount", tenantId, data.id] });
        void client.invalidateQueries({ queryKey: ["inventory-campaign-catalog", tenantId] });
      }
      if (action === "validate") {
        void client.invalidateQueries({ queryKey: ["inventory-campaign", tenantId] });
        void client.invalidateQueries({ queryKey: ["inventory-campaign-review-active", tenantId] });
        void client.invalidateQueries({ queryKey: ["inventory-cycle-plan", tenantId] });
        for (const key of [...INVENTORY_QUERY_KEYS, "stock-movements", "items", "stock-valuation", "inventory-kpis",
          "inventory-kpis-view", "item-locations", "journal-entries", "gl-batches", "low-stock", "inventory-cycle-analysis"]) {
          void client.invalidateQueries({ queryKey: [key] });
        }
      }
    },
  });
  const required = review?.lines.filter((line) => line.requires_recount) ?? [];
  const awaiting = required.filter((line) => line.second_count === null);
  const canRequest = awaiting.some((line) => !line.recount_requested);
  const columns: MobileTableColumn[] = [{ label: tr("inventory:campaign.item"), kind: "primary" }, { label: tr("inventory:campaign.frozen_stock") }, { label: tr("inventory:campaign.counted") },
    { label: tr("inventory:campaign.recounted") }, { label: tr("inventory:campaign.variance_kept") }, { label: tr("inventory:campaign.review"), wide: true },
    ...(review?.state === "validated" ? [{ label: tr("inventory:campaign.journal_entry_number"), wide: true }] : [])];
  const download = () => {
    if (!review) return;
    const rows = review.lines.map((line) => ({
      campaign: review.reference ?? review.id, code: line.code, article: line.name, unit: line.unit,
      expected: line.expected, first: line.first_count, second: line.second_count,
      counted: line.effective_count, difference: line.variance, movement: line.movement_id,
      postedCost: line.posted_unit_cost, postedValue: line.posted_value, piece: line.journal_piece_number,
    }));
    exportToXLSX(rows, [
      { key: "campaign", header: tr("inventory:campaign.campaign_reference") }, { key: "code", header: tr("inventory:campaign.item_code") },
      { key: "article", header: tr("inventory:campaign.item") }, { key: "unit", header: tr("inventory:campaign.unit") },
      { key: "expected", header: tr("inventory:campaign.frozen_stock") }, { key: "first", header: tr("inventory:campaign.first_count") },
      { key: "second", header: tr("inventory:campaign.recount") }, { key: "counted", header: tr("inventory:campaign.quantity_kept") },
      { key: "difference", header: tr("inventory:campaign.variance") },
      { key: "movement", header: tr("inventory:campaign.stock_movement") }, { key: "postedCost", header: tr("inventory:campaign.posted_unit_cost") },
      { key: "postedValue", header: tr("inventory:campaign.movement_value") }, { key: "piece", header: tr("inventory:campaign.journal_entry_number") },
    ], `ecarts-inventaire-${review.reference ?? review.id}`, tr("inventory:campaign.count_variances"));
  };

  return <Card>
    <CardHeader><CardTitle className="text-base">{tr("inventory:campaign.inventory_count_review")}</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      {campaignId
        ? <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm">{tr("inventory:campaign.campaign_reference_2")} <span className="font-mono">{review?.reference ?? campaignId}</span></p>
          <Button asChild size="sm" variant="outline"><Link to={campaignTabTarget(params, "campaign-catalog")}>{tr("inventory:campaign.back_to_the_catalogue")}</Link></Button>
        </div>
        : <div className="space-y-1">
          <Label htmlFor="inventory-review-depot">{tr("inventory:campaign.warehouse_to_review")}</Label>
          <select id="inventory-review-depot" className="min-w-0 max-w-full block h-9 rounded-md border border-input bg-background px-2"
            value={warehouse} disabled={operation.isPending}
            onChange={(event) => { setWarehouse(event.target.value); setReview(null); operation.reset(); }}>
            <option value="">{tr("inventory:campaign.choose_a_warehouse")}</option>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
          </select>
        </div>}
      {selected.isFetching && <p role="status">{tr("inventory:campaign.looking_for_a_submitted_campaign")}</p>}
      {selected.isError && <div role="alert">{selected.error.message}{" "}
        <Button size="sm" variant="outline" onClick={() => void selected.refetch()}>{tr("inventory:campaign.retry")}</Button></div>}
      {!campaignId && !review && selected.isSuccess && !selectedId && <p>{tr("inventory:campaign.no_submitted_campaign_for_this_warehouse")}</p>}
      {!review && selectedId && <Button disabled={operation.isPending}
        onClick={() => operation.mutate({ action: "review", id: selectedId })}>{tr("inventory:campaign.view_variances")}</Button>}
      {operation.isError && <div role="alert" className="text-destructive">
        {operation.error.message}{" "}
        <Link className="underline" to="/inventory/settings?tab=inventaires">{tr("inventory:campaign.inventory_count_settings")}</Link>
      </div>}
      {review && <>
        <p role="status" className="text-sm">{review.state === "validated" ? tr("inventory:campaign.campaign_validated_warehouse_released") : tr("inventory:campaign.campaign_submitted_warehouse_frozen")}</p>
        {!campaignId && <p className="text-sm">{tr("inventory:campaign.reference")} <span className="font-mono">{review.reference ?? review.id}</span></p>}
        <p className="text-sm text-muted-foreground">
          {tr("inventory:campaign.policy_line", {
            percent: review.percent === null ? tr("inventory:campaign.percentage_not_used") : tr("inventory:campaign.percent_value", { value: display(review.percent) }),
            value: review.value === null ? tr("inventory:campaign.value_not_used") : tr("inventory:campaign.value_value", { value: display(review.value) }),
          })}
        </p>
        <Table aria-label={tr("inventory:campaign.inventory_campaign_reviews")} mobileColumns={columns}>
          <TableHeader><TableRow>{columns.map(({ label }) => <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{review.lines.map((line) => <TableRow key={line.item_id}>
            <TableCell>{line.code} — {line.name} ({line.unit})</TableCell>
            <TableCell>{display(line.expected)}</TableCell><TableCell>{display(line.first_count)}</TableCell>
            <TableCell>{display(line.second_count)}</TableCell><TableCell>{display(line.variance)}</TableCell>
            <TableCell>{!line.requires_recount ? tr("inventory:campaign.within_tolerance") : line.second_count !== null ? tr("inventory:campaign.recounted")
              : line.recount_requested ? tr("inventory:campaign.recount_pending") : tr("inventory:campaign.recount_required")}</TableCell>
            {review.state === "validated" && <TableCell className="font-mono">{line.journal_piece_number ?? "—"}</TableCell>}
          </TableRow>)}</TableBody>
        </Table>
        <div className="flex flex-wrap gap-2">
          {review.state === "submitted" && <>
            <Button size="sm" variant="outline" disabled={operation.isPending}
              onClick={() => operation.mutate({ action: "review", id: review.id })}>{tr("inventory:campaign.refresh_variances")}</Button>
            {canRequest && <Button size="sm" variant="outline" disabled={operation.isPending}
              onClick={() => operation.mutate({ action: "request_recount", id: review.id })}>{tr("inventory:campaign.request_a_recount")}</Button>}
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button size="sm" disabled={operation.isPending || awaiting.length > 0}>{tr("inventory:campaign.validate_and_adjust_stock")}</Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader><AlertDialogTitle>{tr("inventory:campaign.validate_the_campaign")}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {tr("inventory:campaign.the_variances_kept_will_be_recorded")}
                  </AlertDialogDescription></AlertDialogHeader>
                <AlertDialogFooter><AlertDialogCancel>{tr("inventory:campaign.back_to_the_review")}</AlertDialogCancel>
                  <AlertDialogAction onClick={() => operation.mutate({ action: "validate", id: review.id })}>
                    {tr("inventory:campaign.confirm_validation")}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </>}
          {review.state === "validated" && canExport && <Button size="sm" variant="outline" onClick={download}>{tr("inventory:campaign.export_variances_excel")}</Button>}
        </div>
      </>}
    </CardContent>
  </Card>;
}
