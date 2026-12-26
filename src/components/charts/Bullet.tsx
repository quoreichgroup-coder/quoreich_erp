import { bulletPct } from "@/lib/charts";

/** Valeur contre seuil, dans une ligne de tableau : le trait du seuil est au milieu pour toutes les lignes. Le chiffre est écrit à côté. */
export function Bullet({ value, target, label }: { value: number; target: number | null; label: string }) {
  if (target == null || target <= 0) return null;
  return <div role="img" aria-label={label} className="relative h-2.5 w-28 rounded-sm bg-muted">
    <div className="h-full rounded-sm bg-[hsl(var(--chart-1))]" style={{ width: `${bulletPct(value, target)}%` }} />
    <div aria-hidden className="absolute -inset-y-0.5 left-1/2 w-0.5 bg-foreground" />
  </div>;
}
