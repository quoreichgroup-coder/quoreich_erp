import { Card } from "@/components/ui/card";

/** Place des graphes d'évolution pendant leur chargement : ce qui suit ne descend pas quand ils arrivent. */
export function TrendsWait({ cards, title = false }: { cards: number; title?: boolean }) {
  return <div className="space-y-3" aria-hidden>
    {title && <div className="h-14" />}
    <div className={cards > 1 ? "grid gap-3 md:grid-cols-2" : "grid gap-3"}>{Array.from({ length: cards }, (_, i) => <Card key={i} className="h-[22rem]" />)}</div>
  </div>;
}
