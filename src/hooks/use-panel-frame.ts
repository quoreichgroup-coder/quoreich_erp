import { useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent, type RefObject } from "react";
import { clampFrame, FLOATING_MIN_WIDTH, moveFrame, resizeFrame, setPanelPrefs, usePanelState, type Frame } from "@/lib/smart-notes-panel";

const subscribe = (notify: () => void) => { window.addEventListener("resize", notify); return () => { window.removeEventListener("resize", notify); }; };
const STEP = 24;
/** Marges haute et basse de la place d'origine : `sm:top-[4.5rem]` et `sm:bottom-4`. */
const HOME_MARGINS = 88;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] };

/** Déplacement et redimensionnement à la souris, au doigt et aux flèches. `frame` vide = place d'origine, à droite. */
export function usePanelFrame(panel: RefObject<HTMLElement | null>) {
  const width = useSyncExternalStore(subscribe, () => window.innerWidth);
  const height = useSyncExternalStore(subscribe, () => window.innerHeight);
  const { frame: saved, compact } = usePanelState();
  const [dragged, setDragged] = useState<Frame | null>(null);
  const gesture = useRef<{ x: number; y: number; from: Frame; last: Frame | null } | null>(null);
  const viewport = { width, height };
  const floating = width >= FLOATING_MIN_WIDTH;

  /** Réduit, le panneau garde la hauteur qu'il reprendra une fois déplié. */
  const measure = (): Frame => {
    const r = panel.current!.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: compact ? saved?.h ?? height - HOME_MARGINS : r.height };
  };

  const handlers = (apply: typeof moveFrame) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      const button = (event.target as Element).closest("button");
      // Un menu ouvert depuis l'en-tête est affiché ailleurs, mais React fait remonter ses clics jusqu'ici.
      if (!event.currentTarget.contains(event.target as Node)) return;
      if (!floating || event.button !== 0 || (button && !button.hasAttribute("data-handle"))) return;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      gesture.current = { x: event.clientX, y: event.clientY, from: measure(), last: null };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const g = gesture.current;
      if (!g) return;
      g.last = apply(g.from, event.clientX - g.x, event.clientY - g.y, viewport, compact);
      setDragged(g.last);
    },
    // Geste interrompu par le système : le panneau reste où il est.
    onLostPointerCapture: () => {
      const last = gesture.current?.last;
      gesture.current = null;
      setDragged(null);
      if (last) setPanelPrefs({ frame: last });
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      const arrow = ARROWS[event.key];
      if (!floating || !arrow || !(event.target as Element).hasAttribute("data-handle")) return;
      event.preventDefault();
      setPanelPrefs({ frame: apply(measure(), ...arrow, viewport, compact) });
    },
  });

  const current = dragged ?? saved;
  return { floating, frame: floating && current ? clampFrame(current, viewport, compact) : null, move: handlers(moveFrame), resize: handlers(resizeFrame) };
}
