import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { drawFace, prepareCard, type CardStyle, type ReadyCard } from "@/lib/card-render";
import type { BusinessCard } from "@/lib/vcard";

/** Recto et verso tels qu'ils seront imprimés. Le parent garde la carte prête pour la télécharger. */
export function CardPreview({ card, style, onReady }: { card: BusinessCard; style: CardStyle; onReady?: (ready: ReadyCard | null) => void }) {
  const { t } = useTranslation("crm");
  const front = useRef<HTMLCanvasElement>(null);
  const back = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const key = JSON.stringify([card.full_name, card.company, card.position, card.phone, card.email, card.address, card.website, style.template, style.color, style.logo]);
  useEffect(() => {
    let stale = false;
    setFailed(false);
    onReady?.(null);
    prepareCard(card, style, t("cards.caption")).then((ready) => {
      if (stale || !front.current || !back.current) return;
      drawFace(front.current, ready.front, ready.logo, 10);
      drawFace(back.current, ready.back, ready.logo, 10);
      onReady?.(ready);
    }).catch(() => { if (!stale) setFailed(true); });
    return () => { stale = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, t]);
  if (failed) return <p role="alert" className="text-xs text-destructive">{t("cards.preview_failed")}</p>;
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="crm-card-preview">
      {([["front", front], ["back", back]] as const).map(([side, ref]) => (
        <figure key={side} className="space-y-1">
          <canvas ref={ref} width={850} height={550} role="img" aria-label={t(`cards.${side}_of`, { name: card.full_name })} className="aspect-[85/55] w-full rounded border shadow-sm" />
          <figcaption className="text-center text-[11px] text-muted-foreground">{t(`cards.${side}`)}</figcaption>
        </figure>
      ))}
    </div>
  );
}
