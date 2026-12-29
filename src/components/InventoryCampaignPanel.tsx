import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useWarehouses } from "@/hooks/use-inventory-data";
import { supabase } from "@/integrations/supabase/client";
import { CAMPAIGN_SCOPE_LABEL, parseInventoryCount, previewCampaignScope, saveInventoryCampaignCounts,
  type CampaignCountEntry, type CampaignItemScope, type InventoryCampaignItem } from "@/lib/inventory-campaign";
import { InventoryCampaignRecount } from "@/components/InventoryCampaignRecount";
import { InventoryCampaignSheet } from "@/components/InventoryCampaignSheet";
import { InventoryCampaignBinCount } from "@/components/InventoryCampaignBinCount";
import { invAudit, invRpc } from "@/lib/inventory-api";

type Campaign = {
  id: string;
  reference: string | null;
  item_scope: CampaignItemScope;
  state: "counting" | "submitted" | "cancelled";
  can_cancel: boolean;
  lines: (InventoryCampaignItem & { counted: number | null; is_counted: boolean; can_edit: boolean })[];
};
type Action = "active" | "open" | "count" | "submit" | "cancel";

async function campaignAction(action: Action, id: string, item?: string, quantity?: number, reason?: string) {
  const { data, error } = await invRpc("inventory_campaign", {
    _action: action, _id: id, ...(item ? { _item: item, _quantity: quantity } : {}), ...(reason ? { _reason: reason } : {}),
  } as never);
  if (action === "open" && error?.code === "23505" && error.message.includes("inventory_campaign_active_depot")) {
    throw new Error(tr("inventory:campaign.a_campaign_is_already_open_for"));
  }
  if (action === "open" && error?.code === "23505" && error.message.includes("inventory_campaign_document_reference")) {
    throw new Error(tr("inventory:campaign.the_next_reference_already_exists_check"));
  }
  if (error) throw new Error(error.message);
  return data as Campaign | null;
}

export function InventoryCampaignPanel({ tenantId, defaultWarehouseId, initialWarehouseId, expectedCampaignId, catalogueHref }: {
  tenantId: string; defaultWarehouseId?: string; initialWarehouseId?: string; expectedCampaignId?: string; catalogueHref?: string;
}) {
  useTranslation("inventory");
  const warehouses = useWarehouses();
  const [chosenWarehouse, setWarehouse] = useState<string>();
  const warehouse = chosenWarehouse ?? initialWarehouseId ?? defaultWarehouseId ?? "";
  const selectedWarehouse = warehouses.data?.find((entry) => entry.id === warehouse);
  const warehouseLabel = selectedWarehouse ? `${selectedWarehouse.code} — ${selectedWarehouse.name}` : undefined;
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [search, setSearch] = useState("");
  const [unrecorded, setUnrecorded] = useState(false);
  const [page, setPage] = useState(1);
  const client = useQueryClient();
  const key = ["inventory-campaign", tenantId, warehouse];
  const active = useQuery({
    queryKey: key, enabled: Boolean(warehouse), retry: false,
    queryFn: () => campaignAction("active", warehouse),
  });
  const preview = useQuery({
    queryKey: ["inventory-campaign-preview", tenantId, warehouse],
    enabled: Boolean(warehouse) && active.isSuccess && !active.data, retry: false, staleTime: 30_000,
    queryFn: () => previewCampaignScope(tenantId, warehouse),
  });
  const action = useMutation({
    mutationFn: (input: { action: Action; id: string; item?: string; quantity?: number; reason?: string }) =>
      campaignAction(input.action, input.id, input.item, input.quantity, input.reason),
    onError: (_error, input) => {
      if (input.action === "open") void client.invalidateQueries({ queryKey: key });
    },
    onSuccess: (result, input) => {
      client.setQueryData(key, result?.state === "cancelled" ? null : result);
      void client.invalidateQueries({ queryKey: ["inventory-campaign-catalog", tenantId] });
      if (input.action === "submit" || input.action === "cancel") {
        void client.invalidateQueries({ queryKey: ["inventory-campaign-review-active", tenantId] });
      }
      if (input.action === "open" || input.action === "cancel") {
        void client.invalidateQueries({ queryKey: ["inventory-cycle-plan", tenantId] });
      }
      if (input.item) setDraft((values) => {
        const next = { ...values };
        delete next[input.item!];
        return next;
      });
      setConfirmCancel(false);
      setCancelReason("");
    },
  });
  const bulk = useMutation({
    mutationFn: ({ id, entries }: { id: string; entries: CampaignCountEntry[] }) =>
      saveInventoryCampaignCounts<Campaign>(id, "first", entries),
    onSuccess: (result, { entries }) => {
      client.setQueryData(key, result);
      void client.invalidateQueries({ queryKey: ["inventory-campaign-catalog", tenantId] });
      setDraft((previous) => {
        const next = { ...previous };
        for (const entry of entries) delete next[entry.item_id];
        return next;
      });
    },
  });
  const isDifferentCampaign = Boolean(expectedCampaignId && chosenWarehouse === undefined && active.isSuccess
    && active.data?.id !== expectedCampaignId);
  const campaign = isDifferentCampaign ? null : active.data;
  const locked = action.isPending || active.isFetching || bulk.isPending;
  const visibleLines = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    return (campaign?.lines ?? []).filter((line) => (!unrecorded || !line.is_counted)
      && (!term || `${line.code} ${line.name}`.toLocaleLowerCase().includes(term)));
  }, [campaign, search, unrecorded]);
  const pages = Math.max(1, Math.ceil(visibleLines.length / 50));
  const shownPage = Math.min(page, pages);
  const manualEntries = campaign?.lines.flatMap((line) => {
    const quantity = parseInventoryCount(draft[line.item_id] ?? "");
    return quantity === null || !line.can_edit ? [] : [{ item_id: line.item_id, quantity }];
  }) ?? [];
  const draftSize = Object.keys(draft).length;
  const labels = { counting: tr("inventory:campaign.counting_in_progress"), submitted: tr("inventory:campaign.count_submitted_warehouse_frozen"), cancelled: tr("inventory:campaign.cancelled") };

  return (
    <Card>
      <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
        <CardTitle className="text-base">{tr("inventory:campaign.physical_inventory")}</CardTitle>
        {catalogueHref && <Button asChild size="sm" variant="outline"><Link to={catalogueHref}>{tr("inventory:campaign.back_to_the_catalogue")}</Link></Button>}
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1">
          <Label htmlFor="campaign-warehouse">{tr("inventory:campaign.warehouse_to_count")}</Label>
          <select id="campaign-warehouse" className="min-w-0 max-w-full block h-9 rounded-md border border-input bg-background px-2"
            value={warehouse} disabled={action.isPending || bulk.isPending}
            onChange={(e) => {
              setWarehouse(e.target.value); setDraft({}); setConfirmCancel(false); setCancelReason("");
              setSearch(""); setUnrecorded(false); setPage(1); action.reset(); bulk.reset();
            }}>
            <option value="">{tr("inventory:campaign.choose_a_warehouse")}</option>
            {(warehouses.data ?? []).map((w) => <option value={w.id} key={w.id}>{w.code} — {w.name}</option>)}
          </select>
        </div>
        {warehouses.isError && <p role="alert">{tr("inventory:campaign.warehouses_could_not_be_loaded")}</p>}
        {active.isFetching && <p role="status">{tr("inventory:campaign.looking_for_the_campaign")}</p>}
        {active.isError && <div role="alert">{active.error.message}{" "}
          <Button size="sm" variant="outline" onClick={() => void active.refetch()}>{tr("inventory:campaign.retry")}</Button></div>}
        {action.isError && <p role="alert" className="text-destructive">{action.error.message}</p>}
        {bulk.isError && <p role="alert" className="text-destructive">{bulk.error.message}</p>}
        {isDifferentCampaign && <div role="status" className="space-y-2">
          <p>{tr("inventory:campaign.the_selected_campaign_is_no_longer")}</p>
          <Button size="sm" variant="outline" onClick={() => setWarehouse(warehouse)}>{tr("inventory:campaign.show_the_current_situation_of_the")}</Button>
        </div>}
        {warehouse && active.isSuccess && !campaign && !isDifferentCampaign && <>
          <p className="text-sm text-muted-foreground">{tr("inventory:campaign.opening_blocks_this_warehouse_s_movements")}</p>
          {preview.isFetching && <p role="status">{tr("inventory:campaign.preparing_the_scope")}</p>}
          {preview.isError && <div role="alert">{preview.error.message}{" "}
            <Button size="sm" variant="outline" onClick={() => void preview.refetch()}>{tr("inventory:campaign.reload_the_scope")}</Button></div>}
          {preview.data && <p className="text-sm">{tr("inventory:campaign.scope_articles", { scope: CAMPAIGN_SCOPE_LABEL[preview.data.item_scope], n: preview.data.articles })}</p>}
          <Button disabled={locked || !preview.isSuccess || !preview.data.articles}
            onClick={() => action.mutate({ action: "open", id: warehouse })}>{tr("inventory:campaign.open_and_freeze_the_warehouse")}</Button>
        </>}
        {campaign && <>
          <p role="status">{labels[campaign.state]}</p>
          {campaign.reference && <p className="text-sm">{tr("inventory:campaign.reference")} <span className="font-mono">{campaign.reference}</span></p>}
          {campaign.item_scope && <p className="text-sm text-muted-foreground">{CAMPAIGN_SCOPE_LABEL[campaign.item_scope]}</p>}
          {campaign.state === "counting" && <InventoryCampaignSheet key={campaign.id} campaignId={campaign.id}
            reference={campaign.reference ?? null} stage="first" items={campaign.lines.filter((line) => line.can_edit)} disabled={locked} warehouseLabel={warehouseLabel}
            onImport={async (entries) => { await bulk.mutateAsync({ id: campaign.id, entries }); }} />}
          {campaign.state === "counting" && <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor="campaign-item-search">{tr("inventory:campaign.search_for_an_item")}</Label>
              <Input id="campaign-item-search" type="search" placeholder={tr("inventory:campaign.code_or_name")} value={search}
                onChange={(event) => { setSearch(event.target.value); setPage(1); }} />
            </div>
            <Label className="flex h-9 items-center gap-2">
              <input type="checkbox" checked={unrecorded} onChange={(event) => { setUnrecorded(event.target.checked); setPage(1); }} />
              {tr("inventory:campaign.not_counted_only")}
            </Label>
          </div>}
          <ul className="divide-y">
            {visibleLines.slice((shownPage - 1) * 50, shownPage * 50).map((line) => {
              const value = draft[line.item_id] ?? String(line.counted ?? "");
              const quantity = parseInventoryCount(value);
              return <li className="flex flex-wrap items-center gap-2 py-2" key={line.item_id}>
                <Label className="min-w-28" htmlFor={`count-${line.item_id}`}>
                  {line.code} — {line.name} ({line.unit})
                </Label>
                <Input id={`count-${line.item_id}`} className="w-28" inputMode="decimal" value={value}
                  placeholder={line.is_counted && line.counted === null ? tr("inventory:campaign.already_counted") : undefined}
                  disabled={locked || !line.can_edit}
                  onChange={(e) => setDraft({ ...draft, [line.item_id]: e.target.value })} />
                {line.can_edit && <Button size="sm" variant="outline"
                  disabled={locked || quantity === null || draft[line.item_id] === undefined}
                  onClick={() => { if (quantity !== null) action.mutate({ action: "count", id: campaign.id, item: line.item_id, quantity }); }}>{tr("inventory:campaign.save")}</Button>}
                {line.can_edit && selectedWarehouse?.bin_managed && <InventoryCampaignBinCount campaignId={campaign.id} warehouseId={warehouse}
                  item={line} disabled={locked} onSaved={() => client.invalidateQueries({ queryKey: key })} />}
              </li>;
            })}
          </ul>
          {!visibleLines.length && <p className="text-sm text-muted-foreground">{tr("inventory:campaign.no_item_matches_the_search")}</p>}
          {pages > 1 && <div className="flex items-center gap-2 flex-wrap">
            <Button size="sm" variant="outline" disabled={shownPage === 1} onClick={() => setPage(shownPage - 1)}>{tr("inventory:campaign.previous")}</Button>
            <span className="text-sm">{tr("inventory:campaign.page_of", { page: shownPage, pages })}</span>
            <Button size="sm" variant="outline" disabled={shownPage === pages} onClick={() => setPage(shownPage + 1)}>{tr("inventory:campaign.next")}</Button>
          </div>}
          {campaign.state === "counting" && draftSize > 0 && <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled={locked || draftSize !== manualEntries.length || draftSize > 5000}
              onClick={() => bulk.mutate({ id: campaign.id, entries: manualEntries })}>{tr("inventory:campaign.save_all_entries")}</Button>
            <Button size="sm" variant="ghost" disabled={locked} onClick={() => setDraft({})}>{tr("inventory:campaign.discard_unsaved_changes")}</Button>
          </div>}
          {confirmCancel && <div className="space-y-1">
            <Label htmlFor="campaign-cancel-reason">{tr("inventory:campaign.cancellation_reason")}</Label>
            <Input id="campaign-cancel-reason" value={cancelReason} maxLength={1000} disabled={locked}
              onChange={(e) => setCancelReason(e.target.value)} />
          </div>}
          <div className="flex flex-wrap items-center gap-2">
            {campaign.state === "counting" && <Button
              disabled={locked || draftSize > 0 || campaign.lines.some((line) => !line.is_counted)}
              onClick={() => action.mutate({ action: "submit", id: campaign.id })}>{tr("inventory:campaign.submit_the_count")}</Button>}
            {campaign.can_cancel && <Button variant={confirmCancel ? "destructive" : "outline"}
              disabled={locked || (confirmCancel && !cancelReason.trim())}
              onClick={() => confirmCancel
                ? action.mutate({ action: "cancel", id: campaign.id, reason: cancelReason.trim() })
                : setConfirmCancel(true)}>
              {confirmCancel ? tr("inventory:campaign.confirm_cancellation_and_lift_the_freeze") : tr("inventory:campaign.cancel_the_campaign")}
            </Button>}
          </div>
          {campaign.state === "submitted" && <InventoryCampaignRecount key={campaign.id} tenantId={tenantId} campaignId={campaign.id}
            reference={campaign.reference ?? null} warehouseLabel={warehouseLabel} />}
        </>}
      </CardContent>
    </Card>
  );
}
