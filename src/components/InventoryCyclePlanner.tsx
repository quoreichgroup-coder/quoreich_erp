import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, type MobileTableColumn } from "@/components/ui/table";
import { useWarehouses } from "@/hooks/use-inventory-data";
import { CYCLE_BASIS_LABEL, inventoryCycleOpen, inventoryCyclePreview } from "@/lib/inventory-cycle-count";
import { campaignTabTarget } from "@/lib/inventory-campaign";
import { formatDate } from "@/lib/locale-format";

const dateLabel = (date: string | null, fallback: string) => date
  ? formatDate(date) : fallback;
const pageSize = 30;

export function InventoryCyclePlanner({ tenantId, defaultWarehouseId }: { tenantId: string; defaultWarehouseId?: string }) {
  useTranslation("inventory");
  const warehouses = useWarehouses();
  const [page, setPage] = useState(1);
  const [params, setParams] = useSearchParams();
  const requestedDepot = params.get("depot") ?? defaultWarehouseId ?? "";
  const warehouse = warehouses.data?.some((w) => w.id === requestedDepot) ? requestedDepot : "";
  const client = useQueryClient();
  const plan = useQuery({
    queryKey: ["inventory-cycle-plan", tenantId, warehouse],
    enabled: Boolean(warehouse), queryFn: () => inventoryCyclePreview(tenantId, warehouse), retry: false,
  });
  const open = useMutation({
    mutationFn: ({ id, signature }: { id: string; signature: string }) => inventoryCycleOpen(tenantId, id, signature),
    onSuccess: (data, { id }) => {
      void client.invalidateQueries({ queryKey: ["inventory-cycle-plan", tenantId], refetchType: "none" });
      void client.invalidateQueries({ queryKey: ["inventory-campaign", tenantId] });
      void client.invalidateQueries({ queryKey: ["inventory-campaign-catalog", tenantId] });
      setParams((previous) => campaignTabTarget(previous, "campaigns", { warehouse: id, campaign: data.id }).slice(1));
    },
  });
  const rows = plan.data?.lines ?? [];
  const columns: MobileTableColumn[] = [{ label: tr("inventory:cycle.item"), kind: "primary" }, { label: tr("inventory:cycle.unit") }, { label: tr("inventory:cycle.class") },
    { label: tr("inventory:cycle.last_validation") }, { label: tr("inventory:cycle.due_date") }];
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const shownPage = Math.min(page, pages);

  return <Card>
    <CardHeader><CardTitle className="text-base">{tr("inventory:cycle.prepare_an_abc_cycle_count")}</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {tr("inventory:cycle.items_that_are_due_are_proposed")}
      </p>
      <div className="space-y-1">
        <Label htmlFor="cycle-depot">{tr("inventory:cycle.cycle_count_warehouse")}</Label>
        <select id="cycle-depot" className="min-w-0 max-w-full block h-9 rounded-md border border-input bg-background px-2"
          value={warehouse} disabled={open.isPending} onChange={(event) => {
            const next = new URLSearchParams(params);
            next.set("depot", event.target.value);
            setParams(next, { replace: true });
            setPage(1);
            open.reset();
          }}>
          <option value="">{tr("inventory:cycle.choose_a_warehouse")}</option>
          {(warehouses.data ?? []).map((w) => <option key={w.id} value={w.id}>{w.code} — {w.name}</option>)}
        </select>
      </div>
      {warehouses.isError && <p role="alert">{tr("inventory:cycle.warehouses_could_not_be_loaded")}</p>}
      {warehouses.isSuccess && requestedDepot && !warehouse &&
        <p role="alert">{tr("inventory:cycle.this_warehouse_is_not_available_in")}</p>}
      {plan.isFetching && <p role="status">{tr("inventory:cycle.computing_the_count_plan")}</p>}
      {(plan.isError || open.isError) && <div role="alert" className="space-y-1 text-sm text-destructive">
        <p>{open.error?.message ?? plan.error?.message}</p>
        <Link className="underline" to="/inventory/settings?tab=inventaires">{tr("inventory:cycle.inventory_count_settings")}</Link>
      </div>}
      {warehouse && <Button size="sm" variant="outline" disabled={plan.isFetching || open.isPending}
        onClick={() => { open.reset(); void plan.refetch(); }}>{tr("inventory:cycle.refresh_the_proposal")}</Button>}
      {plan.data?.active_campaign && <div className="space-y-2">
        <p className="text-sm">{tr("inventory:cycle.a_campaign_is_already_active_for")}</p>
        <Button asChild size="sm" variant="outline"><Link to={campaignTabTarget(params, "campaigns", {
          warehouse, campaign: plan.data.active_campaign,
        })}>{tr("inventory:cycle.resume_the_active_campaign")}</Link></Button>
      </div>}
      {plan.isSuccess && !plan.data.active_campaign && <>
        <p className="text-sm">
          {tr("inventory:cycle.due_line", { due: plan.data.due_total, n: rows.length })}
          {plan.data.basis && tr("inventory:cycle.basis_line", { basis: CYCLE_BASIS_LABEL[plan.data.basis] })}
        </p>
        {!rows.length && <p className="text-sm text-muted-foreground">{tr("inventory:cycle.no_item_has_to_be_counted")}</p>}
        {!!rows.length && <Table aria-label={tr("inventory:cycle.cycle_count_planning")} mobileColumns={columns}>
          <TableHeader><TableRow>{columns.map(({ label }) => <TableHead key={label}>{label}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{rows.slice((shownPage - 1) * pageSize, shownPage * pageSize).map((line) => <TableRow key={line.item_id}>
            <TableCell>{line.code} — {line.name}</TableCell><TableCell>{line.unit}</TableCell>
            <TableCell><Badge variant="secondary">{line.class === "N" ? tr("inventory:cycle.no_value") : line.class}</Badge></TableCell>
            <TableCell>{dateLabel(line.last_validated, tr("inventory:cycle.never_validated"))}</TableCell>
            <TableCell>{dateLabel(line.due_date, tr("inventory:cycle.to_count"))}</TableCell>
          </TableRow>)}</TableBody>
        </Table>}
        {pages > 1 && <div className="flex items-center gap-2 flex-wrap">
          <Button size="sm" variant="outline" disabled={shownPage === 1} onClick={() => setPage(shownPage - 1)}>{tr("inventory:cycle.previous")}</Button>
          <span className="text-sm">{tr("inventory:cycle.page_of", { page: shownPage, pages })}</span>
          <Button size="sm" variant="outline" disabled={shownPage === pages} onClick={() => setPage(shownPage + 1)}>{tr("inventory:cycle.next")}</Button>
        </div>}
        {!!rows.length && plan.data.signature && <AlertDialog>
          <AlertDialogTrigger asChild><Button size="sm" disabled={open.isPending || plan.isFetching}>{tr("inventory:cycle.open_the_cycle_campaign")}</Button></AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader><AlertDialogTitle>{tr("inventory:cycle.freeze_the_warehouse_for_this_campaign")}</AlertDialogTitle>
              <AlertDialogDescription>{tr("inventory:cycle.freeze_text", { n: rows.length })}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter><AlertDialogCancel>{tr("inventory:cycle.back_to_the_proposal")}</AlertDialogCancel>
              <AlertDialogAction onClick={() => open.mutate({ id: warehouse, signature: plan.data.signature! })}>{tr("inventory:cycle.confirm_the_warehouse_freeze")}</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>}
      </>}
    </CardContent>
  </Card>;
}
