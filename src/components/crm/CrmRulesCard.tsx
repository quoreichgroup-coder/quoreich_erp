import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useCrmSettings, useSaveCrmSettings, type CrmSettings } from "@/hooks/use-crm-data";

const SWITCHES = ["win_on_order", "won_requires_quote", "lost_reason_required", "colleagues_visible", "unique_contact_email"] as const;

/** Règles de vente de la société : lues et appliquées par la base (crm_settings, V620). */
export function CrmRulesCard() {
  const { t } = useTranslation("crm");
  const { data: saved, isError } = useCrmSettings();
  const save = useSaveCrmSettings();
  const [draft, setDraft] = useState<Partial<CrmSettings>>({});
  const [days, setDays] = useState<string | null>(null);
  if (isError) return <p role="alert" className="text-xs text-destructive">{t("rules.unavailable")}</p>;
  if (!saved) return null;
  const current = { ...saved, ...draft };
  const daysText = days ?? String(saved.quote_validity_days);
  const validDays = /^\d+$/.test(daysText) && Number(daysText) >= 1 && Number(daysText) <= 365;
  const changed = SWITCHES.some((k) => current[k] !== saved[k]) || Number(daysText) !== saved.quote_validity_days;

  return (
    <Card data-testid="crm-rules">
      <CardHeader className="py-2"><CardTitle className="text-xs">{t("rules.title")}</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-xs">
        {SWITCHES.map((key) => (
          <div key={key} className="flex items-start justify-between gap-3 border-b border-border/50 pb-2">
            <div className="min-w-0">
              <Label htmlFor={`crm-rule-${key}`} className="text-xs">{t(`rules.${key}`)}</Label>
              <p className="text-[11px] text-muted-foreground">{t(`rules.${key}_help`)}</p>
            </div>
            <Switch id={`crm-rule-${key}`} checked={current[key]} onCheckedChange={(value) => setDraft((d) => ({ ...d, [key]: value }))} />
          </div>
        ))}
        <div className="space-y-1">
          <Label htmlFor="crm-rule-days" className="text-xs">{t("rules.quote_validity_days")}</Label>
          <Input id="crm-rule-days" type="number" min={1} max={365} value={daysText} aria-invalid={!validDays}
            onChange={(e) => setDays(e.target.value)} className="h-8 w-28 text-xs" />
          {!validDays && <p role="alert" className="text-[11px] text-destructive">{t("rules.days_range")}</p>}
        </div>
        <Button size="sm" className="h-8 text-xs" disabled={!changed || !validDays || save.isPending}
          onClick={() => save.mutate({ ...draft, quote_validity_days: Number(daysText) }, { onSuccess: () => { setDraft({}); setDays(null); } })}>
          {t("rules.save")}
        </Button>
      </CardContent>
    </Card>
  );
}
