import { Loader2 } from "lucide-react";
import type { ScopeTotal } from "@/lib/gl-entry-scope";
import { formatNumber } from "@/lib/locale-format";
import { tr } from "@/i18n";

const fmt = (n: number) => formatNumber(n, { maximumFractionDigits: 2 });

export interface ServerSearch { pending: boolean; error: Error | null; found: number; capped: boolean }

/**
 * Dit ce que la liste ne montre pas : rien n'est tronqué en silence. `total` est exact (base) ; null quand il n'est pas connu.
 * Une recherche lancée sur toute la société remplace la phrase : son résultat ne dépend plus de ce qui était chargé.
 */
export function EntryScopeNotice({ shown, total, currency, canPickMonth, search }: {
  shown: number; total: ScopeTotal | null; currency: string; canPickMonth: boolean; search: ServerSearch | null;
}) {
  return (
    <div role="status" data-testid="gl-scope-notice" className="space-y-1 rounded-md border border-border bg-muted/30 px-3 py-2 text-sm">
      {search ? <p className={search.error ? "text-destructive" : undefined}>
        {search.pending ? <><Loader2 aria-hidden="true" className="mr-1.5 inline h-3.5 w-3.5 animate-spin" />{tr("gl:scope.searching")}</>
          : search.error ? tr("gl:scope.search_failed", { message: search.error.message })
          : search.capped ? tr("gl:scope.search_capped", { found: fmt(search.found) }) : tr("gl:scope.search_done", { count: search.found })}
      </p> : <>
        <p><span className="font-medium">{total ? tr("gl:scope.partial", { shown: fmt(shown), total: fmt(total.count) }) : tr("gl:scope.partial_unknown", { shown: fmt(shown) })}</span>{" "}
          {tr(canPickMonth ? "gl:scope.pick_month" : "gl:scope.search_more")}</p>
        {total && <p className="tabular-nums text-muted-foreground">{tr("gl:scope.exact_total", { count: total.count, debit: fmt(total.debit), credit: fmt(total.credit), currency })}</p>}
        <p className="text-xs text-muted-foreground">{tr("gl:scope.partial_tools")}</p>
      </>}
    </div>
  );
}

/** Droit manquant en toutes lettres : une infobulle ne se lit pas sur un téléphone. */
export function MissingRight({ id }: { id?: string }) {
  return <span id={id} data-testid="gl-missing-post-right" className="text-xs text-muted-foreground">{tr("gl:scope.missing_post_right")}</span>;
}
