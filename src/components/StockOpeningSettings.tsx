import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { useInventorySettings, useUpdateInventorySettings } from "@/hooks/use-inventory-data";
import { useGLAccounts } from "@/hooks/use-journal-data";

const t = (key: string) => tr(`inventory:opening.${key}`);
const field = "block h-11 w-full min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-base sm:h-9 sm:text-sm";

/** V571 : contrepartie et contrôle de concordance de la reprise du stock de départ. */
export function StockOpeningSettings({ disabled }: { disabled: boolean }) {
  useTranslation("inventory");
  const settings = useInventorySettings();
  const update = useUpdateInventorySettings();
  const accounts = useGLAccounts();
  const [draft, setDraft] = useState<{ opening_counterpart_account_id?: string | null; opening_concordance?: string }>({});
  const account = "opening_counterpart_account_id" in draft ? draft.opening_counterpart_account_id : (settings.data?.opening_counterpart_account_id as string | null | undefined);
  const control = draft.opening_concordance ?? String(settings.data?.opening_concordance ?? "warn");
  const usable = (accounts.data ?? []).filter((a) => ["asset", "liability", "equity"].includes(a.account_type) && a.is_active && !a.is_header && a.posting_mode !== "blocked");
  const off = disabled || update.isPending;

  return <Card>
    <CardHeader><CardTitle className="text-sm">{t("title")}</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor="stock-opening-account">{t("set_account")}</Label>
        <select id="stock-opening-account" className={field} value={account ?? ""} disabled={off || !accounts.isSuccess}
          onChange={(e) => setDraft({ ...draft, opening_counterpart_account_id: e.target.value || null })}>
          <option value="">{t("set_no_account")}</option>
          {usable.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
        </select>
        <p className="text-xs text-muted-foreground">{t("set_account_help")}</p>
        {accounts.isError && <p role="alert" className="text-xs text-destructive">{accounts.error.message}</p>}
      </div>
      <div className="space-y-1">
        <Label htmlFor="stock-opening-control">{t("set_control")}</Label>
        <select id="stock-opening-control" className={field} value={control} disabled={off} onChange={(e) => setDraft({ ...draft, opening_concordance: e.target.value })}>
          {["off", "warn", "block"].map((v) => <option key={v} value={v}>{t(`set_${v}`)}</option>)}
        </select>
      </div>
      <Button size="sm" disabled={off || !Object.keys(draft).length} onClick={() => update.mutate(draft, { onSuccess: () => setDraft({}) })}>{t("set_save")}</Button>
      <p className="text-sm"><Link className="text-primary underline" to="/inventory/transactions?tab=opening">{t("open")}</Link></p>
    </CardContent>
  </Card>;
}
