import type { ReactNode } from "react";

/** Le guidage reste à l'écran : il ne fait pas partie du document imprimé. */
export function BusinessProcessGuide({ status, next, action, related }: {
  status: string;
  next: string;
  action?: ReactNode;
  related?: ReactNode;
}) {
  return <section aria-label="Parcours de la pièce" className="min-w-0 space-y-3 rounded-lg border border-primary/20 bg-primary/5 p-3 print:hidden">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1 space-y-1">
        <p className="text-xs font-medium text-foreground">Statut actuel : {status}</p>
        <p className="text-xs font-semibold text-foreground">Prochaine étape</p>
        <p className="break-words text-xs text-muted-foreground">{next}</p>
      </div>
      {action && <div className="flex max-w-full flex-wrap items-center gap-2 [&_button]:h-auto [&_button]:min-h-9 [&_button]:whitespace-normal [&_button]:text-xs">{action}</div>}
    </div>
    {related && <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-primary/15 pt-2 text-xs [&_button]:h-auto [&_button]:whitespace-normal [&_a]:whitespace-normal">{related}</div>}
  </section>;
}
