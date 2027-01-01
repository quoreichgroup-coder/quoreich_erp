import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CardPreview } from "@/components/crm/CardPreview";
import { CARD_TEMPLATES, type CardTemplate } from "@/lib/card-design";
import { CARD_FIELDS, useCrmSettings, useMyCard, useSaveCrmSettings, type CrmSettings } from "@/hooks/use-crm-data";

/** Cartes de visite de la société : proposées ou non, et ce qu'elles montrent (crm_settings, V714). */
export function CrmCardsCard() {
  const { t } = useTranslation("crm");
  const { data: saved } = useCrmSettings();
  const { data: mine } = useMyCard();
  const save = useSaveCrmSettings();
  const [draft, setDraft] = useState<Partial<Pick<CrmSettings, "cards_enabled" | "card_fields" | "card_website" | "card_template" | "card_color">>>({});
  if (!saved) return null; // l'échec de lecture est annoncé par la carte des règles
  const now = { ...saved, ...draft };
  const site = now.card_website ?? "";
  const changed = now.cards_enabled !== saved.cards_enabled || now.card_template !== saved.card_template || now.card_color !== saved.card_color || site.trim() !== (saved.card_website ?? "") || CARD_FIELDS.some((f) => now.card_fields.includes(f) !== saved.card_fields.includes(f));
  return (
    <Card data-testid="crm-cards-settings">
      <CardHeader className="py-2"><CardTitle className="text-xs">{t("cards.settings")}</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-xs">
        <div className="flex items-start justify-between gap-3 border-b border-border/50 pb-2">
          <div className="min-w-0">
            <Label htmlFor="crm-cards-enabled" className="text-xs">{t("cards.enabled")}</Label>
            <p className="text-[11px] text-muted-foreground">{t("cards.enabled_help")}</p>
          </div>
          <Switch id="crm-cards-enabled" checked={now.cards_enabled} onCheckedChange={(cards_enabled) => setDraft((d) => ({ ...d, cards_enabled }))} />
        </div>
        <fieldset disabled={!now.cards_enabled} className="space-y-3">
          <legend className="mb-1">{t("cards.fields")}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {CARD_FIELDS.map((f) => (
              <div key={f} className="flex items-center gap-2 max-md:min-h-9">
                <Checkbox id={`crm-card-field-${f}`} checked={now.card_fields.includes(f)}
                  onCheckedChange={(on) => setDraft((d) => ({ ...d, card_fields: CARD_FIELDS.filter((x) => (x === f ? on === true : now.card_fields.includes(x))) }))} />
                <Label htmlFor={`crm-card-field-${f}`} className="text-xs font-normal">{t(`cards.${f}`)}</Label>
              </div>
            ))}
          </div>
          <div className="space-y-1">
            <Label htmlFor="crm-card-website" className="text-xs">{t("cards.company_website")}</Label>
            <Input id="crm-card-website" type="text" inputMode="url" maxLength={200} value={site} placeholder="www.exemple.com" onChange={(e) => setDraft((d) => ({ ...d, card_website: e.target.value }))} className="h-8 max-w-sm text-xs" />
          </div>
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-1">
              <Label htmlFor="crm-card-template" className="text-xs">{t("cards.template")}</Label>
              <Select value={now.card_template} disabled={!now.cards_enabled} onValueChange={(v) => setDraft((d) => ({ ...d, card_template: v as CardTemplate }))}>
                <SelectTrigger id="crm-card-template" className="h-8 w-44 text-xs max-md:h-11"><SelectValue /></SelectTrigger>
                <SelectContent>{CARD_TEMPLATES.map((v) => <SelectItem key={v} value={v}>{t(`cards.template_${v}`)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="crm-card-color" className="text-xs">{t("cards.color")}</Label>
              <Input id="crm-card-color" type="color" value={now.card_color} onChange={(e) => setDraft((d) => ({ ...d, card_color: e.target.value }))} className="h-8 w-20 cursor-pointer p-1 max-md:h-11" />
            </div>
          </div>
          <p className="text-[11px] text-muted-foreground">{t("cards.logo_help")}</p>
        </fieldset>
        {now.cards_enabled && mine && (
          <div className="max-w-2xl space-y-1">
            <p>{t("cards.preview")}</p>
            <CardPreview style={{ template: now.card_template, color: now.card_color, logo: mine.logo }}
              card={{ ...Object.fromEntries(now.card_fields.map((f) => [f, f === "website" ? site.trim() : mine[f]])), full_name: mine.full_name ?? t("cards.sample_name"), company: mine.company }} />
          </div>
        )}
        <Button size="sm" className="h-8 text-xs" disabled={!changed || save.isPending} onClick={() => save.mutate(draft, { onSuccess: () => setDraft({}) })}>{t("cards.save_settings")}</Button>
      </CardContent>
    </Card>
  );
}
