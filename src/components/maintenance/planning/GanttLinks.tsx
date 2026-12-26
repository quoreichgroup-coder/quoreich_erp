import { useCallback, useLayoutEffect, useState, type RefObject } from "react";
import { linkPath, type Box, type OrderLink } from "@/lib/maintenance-order-links";
import { linkText } from "@/components/maintenance/orders/OrderLinks";

const barOf = (root: HTMLElement, id: string) => root.querySelector<HTMLElement>(`[data-order-bar="${id}"]`);

/**
 * Flèches des relations, sous les barres. Les positions sont lues sur les barres affichées : lignes dépliées, loupe,
 * largeur du tableau et défilement sont ainsi suivis sans calcul parallèle. Une relation dont un ordre est hors de la
 * fenêtre n'est pas tracée ; elle reste dans la fiche de l'ordre.
 */
export function GanttLinks({ frame, links, draft, layout }: {
  frame: RefObject<HTMLDivElement>; links: OrderLink[]; layout: string;
  /** Trait en cours de tracé, en coordonnées du cadre. */
  draft: { x1: number; y1: number; x2: number; y2: number } | null;
}) {
  const [paths, setPaths] = useState<{ link: OrderLink; d: string }[]>([]);
  const measure = useCallback(() => {
    const root = frame.current;
    if (!root) return;
    const origin = root.getBoundingClientRect();
    const box = (id: string): Box | null => { const b = barOf(root, id)?.getBoundingClientRect();
      return b ? { left: b.left - origin.left, right: b.right - origin.left, y: b.top - origin.top + b.height / 2 } : null; };
    setPaths(links.flatMap((link) => { const from = box(link.predecessor.id), to = box(link.successor.id); return from && to ? [{ link, d: linkPath(link.kind, from, to) }] : []; }));
  }, [frame, links]);
  useLayoutEffect(() => {
    measure();
    if (!frame.current || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(measure);
    watch.observe(frame.current);
    return () => watch.disconnect();
  }, [measure, frame, layout]);
  return <svg className="pointer-events-none absolute inset-0 z-[1] h-full w-full overflow-visible" role="group" data-testid="eam-gantt-links">
    <defs>{[["ok", "hsl(var(--foreground))"], ["late", "hsl(var(--destructive))"]].map(([id, color]) =>
      <marker key={id} id={`eam-arrow-${id}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill={color} /></marker>)}</defs>
    {paths.map(({ link, d }) => <path key={link.id} d={d} fill="none" strokeWidth={1.5} data-conflict={link.conflict || undefined} role="img"
      aria-label={`${link.predecessor.number} → ${link.successor.number}, ${linkText(link)}`}
      className={link.conflict ? "stroke-destructive" : "stroke-foreground/60"} strokeDasharray={link.conflict ? "4 3" : undefined} markerEnd={`url(#eam-arrow-${link.conflict ? "late" : "ok"})`} />)}
    {draft && <path d={`M${draft.x1},${draft.y1} L${draft.x2},${draft.y2}`} fill="none" strokeWidth={2} className="stroke-primary" markerEnd="url(#eam-arrow-ok)" />}
  </svg>;
}
