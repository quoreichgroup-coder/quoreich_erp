import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CardDialog } from "@/components/crm/CardDialog";
import { useMyCard, useSaveMyCard, type MyCard } from "@/hooks/use-crm-data";
import { useLeave } from "@/hooks/use-leave";

const EDITABLE = ["position", "phone", "email"] as const;
const TYPES = { position: "text", phone: "tel", email: "email" } as const;

/** Ma carte de visite : le système remplit ce qu'il connaît, je ne corrige que ma fonction, mon téléphone et mon e-mail. */
export function MyCardDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation("crm");
  const { data: card, error } = useMyCard();
  const save = useSaveMyCard();
  const [draft, setDraft] = useState<Partial<Pick<MyCard, (typeof EDITABLE)[number]>>>({});
  const changed = EDITABLE.some((k) => draft[k] !== undefined && draft[k] !== (card?.[k] ?? ""));
  const leave = useLeave(changed);
  const fields = EDITABLE.filter((k) => card?.fields.includes(k));

  return (
    <CardDialog title={t("cards.mine")} card={card?.full_name ? { ...card, full_name: card.full_name } : null} style={card && { template: card.template, color: card.color, logo: card.logo }} canDownload onClose={() => void leave(onClose)}>
      {error && <p role="alert" className="text-xs text-destructive">{error.message}</p>}
      {!card && !error && <p role="status" className="text-xs text-muted-foreground">{t("shared.loading")}</p>}
      {card && !card.full_name && <p role="alert" className="text-xs text-destructive">{t("cards.no_name")}</p>}
      {card && fields.length > 0 && (
        <form className="space-y-2 text-xs" onSubmit={(e) => { e.preventDefault(); save.mutate(Object.fromEntries(fields.map((k) => [k, draft[k] ?? card[k] ?? ""])), { onSuccess: () => setDraft({}) }); }}>
          {!card.saved && <p role="status" className="text-warning">{t("cards.check")}</p>}
          {fields.map((key) => (
            <div key={key} className="space-y-1">
              <Label htmlFor={`crm-card-${key}`} className="text-[11px]">{t(`cards.${key}`)}</Label>
              <Input id={`crm-card-${key}`} type={TYPES[key]} value={draft[key] ?? card[key] ?? ""} maxLength={key === "position" ? 120 : key === "phone" ? 40 : 200}
                onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))} className="h-8 text-xs max-md:h-11" />
            </div>
          ))}
          <p className="text-[11px] text-muted-foreground">{t("cards.origin")}</p>
          <Button type="submit" size="sm" className="h-8 text-xs max-md:min-h-11" disabled={(!changed && card.saved) || save.isPending}>{t("cards.save")}</Button>
        </form>
      )}
    </CardDialog>
  );
}
