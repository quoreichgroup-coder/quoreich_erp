import { lazyValue } from "@/i18n/lazy-value";
import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { fetchCampaignTimeline, type CampaignEvent } from "@/lib/inventory-campaign";
import { formatCatalogDate } from "@/lib/inventory-campaign-workbook";

const labels: Record<CampaignEvent["event"], string> = lazyValue(() => ({
  opened: tr("inventory:campaign.campaign_opened"), submitted: tr("inventory:campaign.count_submitted"), validated: tr("inventory:campaign.campaign_validated"), cancelled: tr("inventory:campaign.campaign_cancelled"),
}));

export function InventoryCampaignTimeline({ tenantId, campaignId, reference }: {
  tenantId: string; campaignId: string; reference: string;
}) {
  useTranslation("inventory");
  const [open, setOpen] = useState(false);
  const history = useQuery({
    queryKey: ["inventory-campaign-timeline", tenantId, campaignId],
    enabled: open, retry: false, queryFn: () => fetchCampaignTimeline(tenantId, campaignId),
  });
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild><Button size="sm" variant="ghost" aria-label={tr("inventory:campaign.history_of", { reference })}>{tr("inventory:campaign.history")}</Button></DialogTrigger>
    <DialogContent>
      <DialogHeader><DialogTitle>{tr("inventory:campaign.campaign_history")}</DialogTitle>
        <DialogDescription className="font-mono">{reference}</DialogDescription>
      </DialogHeader>
      {history.isPending && <p role="status">{tr("inventory:campaign.loading_decisions")}</p>}
      {history.isError && <div role="alert">{history.error.message}{" "}
        <Button size="sm" variant="outline" onClick={() => void history.refetch()}>{tr("inventory:campaign.retry")}</Button></div>}
      {history.isSuccess && !history.data.length && <p>{tr("inventory:campaign.no_decision_recorded")}</p>}
      {history.isSuccess && !!history.data.length && <ol className="space-y-3">
        {history.data.map((entry) => <li key={entry.event} className="border-l-2 pl-3">
          <p className="font-medium">{labels[entry.event]}</p>
          <p className="text-sm text-muted-foreground">{formatCatalogDate(entry.date)} · {entry.actor}</p>
          {entry.reason && <p className="text-sm">{tr("inventory:campaign.reason_line", { reason: entry.reason })}</p>}
        </li>)}
      </ol>}
    </DialogContent>
  </Dialog>;
}
