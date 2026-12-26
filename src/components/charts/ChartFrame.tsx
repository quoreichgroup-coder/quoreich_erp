import type { ReactNode } from "react";

/** Cadre d'un graphe : son titre lu par les lecteurs d'écran, puis en toutes lettres ce qu'il dit ou ce qu'il a coupé. */
export function ChartFrame({ id, label, note, children }: { id: string; label: string; note?: ReactNode; children: ReactNode }) {
  return <figure className="min-w-0 space-y-1" data-testid={id} aria-label={label}>{children}
    {note && <figcaption className="text-xs text-muted-foreground">{note}</figcaption>}</figure>;
}
