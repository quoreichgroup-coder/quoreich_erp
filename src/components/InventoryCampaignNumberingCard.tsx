import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { inventoryCampaignNumbering, type CampaignNumbering } from "@/lib/inventory-campaign";

export function InventoryCampaignNumberingCard({ tenantId }: { tenantId: string }) {
  useTranslation("inventory");
  const client = useQueryClient();
  const key = ["inventory-campaign-numbering", tenantId];
  const current = useQuery({ queryKey: key, queryFn: () => inventoryCampaignNumbering(tenantId), retry: false });
  const [draft, setDraft] = useState<Record<string, string>>({});
  const prefixInput = draft.prefix ?? current.data?.prefix ?? "";
  const widthInput = draft.width ?? String(current.data?.width ?? "");
  const nextInput = draft.next ?? String(current.data?.next ?? "");
  const prefix = prefixInput.trim().toUpperCase();
  const width = Number(widthInput);
  const next = Number(nextInput);
  const valid = /^[A-Z0-9][A-Z0-9_-]{0,14}$/.test(prefix) && /^\d+$/.test(widthInput) &&
    width >= 1 && width <= 10 && /^\d+$/.test(nextInput) && next > 0 && next < 2_147_483_647 &&
    next >= (current.data?.next ?? 1);
  const save = useMutation({
    mutationFn: (series: CampaignNumbering) => inventoryCampaignNumbering(tenantId, series),
    onSuccess: (series) => { client.setQueryData(key, series); setDraft({}); },
  });

  return <Card>
    <CardHeader><CardTitle className="text-sm">{tr("inventory:campaign.inventory_campaign_references")}</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {tr("inventory:campaign.choose_the_series_used_for_the")}
      </p>
      {current.isPending && <p role="status">{tr("inventory:campaign.loading_the_series")}</p>}
      {current.isError && <div role="alert">{current.error.message}{" "}
        <Button size="sm" variant="outline" onClick={() => void current.refetch()}>{tr("inventory:campaign.retry")}</Button></div>}
      {current.isSuccess && <>
        {!current.data.prefix && <p className="text-sm">{tr("inventory:campaign.without_a_series_the_campaign_uses")}</p>}
        <div className="grid gap-3 sm:grid-cols-3">
          {([
            ["prefix", tr("inventory:campaign.prefix"), prefixInput, 15, "text"],
            ["width", tr("inventory:campaign.minimum_number_of_digits"), widthInput, 2, "numeric"],
            ["next", tr("inventory:campaign.next_number"), nextInput, 10, "numeric"],
          ] as const).map(([field, label, value, maxLength, mode]) => <div key={field} className="flex flex-col justify-end gap-1">
            <Label htmlFor={`inventory-number-${field}`}>{label}</Label>
            <Input id={`inventory-number-${field}`} inputMode={mode} value={value} maxLength={maxLength} disabled={save.isPending}
              onChange={(event) => { save.reset(); setDraft({ ...draft, [field]: event.target.value }); }} />
          </div>)}
        </div>
        {valid && <p className="text-sm">{tr("inventory:campaign.next_reference")} <span className="font-mono">{prefix + String(next).padStart(width, "0")}</span></p>}
        {Object.keys(draft).length > 0 && !valid && <p className="text-sm text-muted-foreground">
          {tr("inventory:campaign.enter_an_alphanumeric_prefix_a_length")}
        </p>}
        {save.isError && <p role="alert" className="text-destructive">{save.error.message}</p>}
        {save.isSuccess && <p role="status">{tr("inventory:campaign.series_saved_for_this_company")}</p>}
        <Button size="sm" disabled={save.isPending || !valid || !Object.keys(draft).length}
          onClick={() => save.mutate({ prefix, width, next })}>{tr("inventory:campaign.save_the_series")}</Button>
      </>}
    </CardContent>
  </Card>;
}
