import { PaginationBar } from "@/components/DataTableControls";
import { useEffect, useId, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FieldSelect } from "@/components/maintenance/MaintenanceCommon";
import { maintenanceErrorMessage, useMaintenanceMutation, type MaintenanceListFilter } from "@/hooks/use-maintenance";
import { PRIORITY_LABEL, type MaintenanceWriteAction } from "@/lib/maintenance";
import { clearDialogError, notifyDone, notifyRefused } from "@/lib/maintenance-feedback";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";

export type Run = (action: MaintenanceWriteAction, data: Record<string, unknown>, done?: string) => Promise<boolean>;

export function useRun(tenantId: string): { run: Run; busy: boolean } {
  const mutation = useMaintenanceMutation(tenantId);
  const run: Run = async (action, data, done) => {
    clearDialogError();
    try {
      notifyDone(done, await mutation.mutateAsync({ action, data }));
      return true;
    } catch (error) {
      notifyRefused(maintenanceErrorMessage(error));
      return false;
    }
  };
  return { run, busy: mutation.isPending };
}


export const PRIORITIES = lazyValue(() => Object.entries(PRIORITY_LABEL).map(([value, label]) => ({ value, label })));

// ─── Listes bornées (audit M-12) : recherche et statut côté base, 15 lignes par page à l'écran ───

export const PAGE_SIZE = 15;

function useDebounced(value: string, ms = 300) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => { const t = setTimeout(() => setDebounced(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return debounced;
}

export function useListFilter(): [MaintenanceListFilter, { search: string; status: string; setSearch: (v: string) => void; setStatus: (v: string) => void }] {
  // Un lien du tableau de bord ou du contrôle ouvre la liste déjà filtrée (?status=…&search=…).
  const [params] = useSearchParams();
  const [search, setSearch] = useState(() => params.get("search") ?? "");
  const [status, setStatus] = useState(() => params.get("status") ?? "");
  const applied = useDebounced(search);
  return [{ search: applied, status }, { search, status, setSearch, setStatus }];
}

export function ListToolbar({ prefix, state, statuses, shown, total }: {
  prefix: string; state: ReturnType<typeof useListFilter>[1]; statuses: { value: string; label: string }[];
  shown: number; total: number;
}) {
  return <div className="mb-3 space-y-1">
    <div className="flex flex-wrap gap-2">
      <div className="min-w-0 flex-[2_1_14rem] space-y-1"><Label htmlFor={`${prefix}-search`}>{tr("maintenance:audit.search")}</Label>
        <Input id={`${prefix}-search`} value={state.search} maxLength={100} onChange={(e) => state.setSearch(e.target.value)} /></div>
      <div className="min-w-0 flex-[1_1_14rem]"><FieldSelect id={`${prefix}-status`} label={tr("maintenance:audit.status_filter")} value={state.status} onChange={state.setStatus}
        placeholder={tr("maintenance:audit.all_statuses")} options={statuses} /></div>
    </div>
    {total > shown && <p className="text-xs text-muted-foreground" data-testid={`${prefix}-truncated`}>
      {tr("maintenance:tpl.list_truncated", { shown, total })}</p>}
  </div>;
}

/** Texte d'une ligne pour la recherche : ses valeurs lisibles, sans les identifiants techniques ni les versions. */
function rowText(row: unknown): string {
  if (row === null || typeof row !== "object") return String(row ?? "");
  return Object.entries(row as Record<string, unknown>)
    .filter(([key, value]) => (typeof value === "string" || typeof value === "number") && !/(^|_)id$|version$/.test(key))
    .map(([, value]) => String(value)).join(" ").toLowerCase();
}

export const PAGE_SIZES = [15, 30, 50, 100] as const;
const PAGE_SIZE_KEY = "qerp.maintenance.page-size";

/** Préférence « lignes par page » de ce navigateur, bornée à 100 : au-delà, la recherche sert mieux que le défilement. */
function storedPageSize(): number {
  try {
    const stored = Number(window.localStorage.getItem(PAGE_SIZE_KEY));
    return (PAGE_SIZES as readonly number[]).includes(stored) ? stored : PAGE_SIZE;
  } catch { return PAGE_SIZE; }
}

/** Lignes par page : choix gardé dans ce navigateur, commun à toutes les listes de la Maintenance. */
export function usePageSize(): [number, (next: number) => void] {
  const [size, setSize] = useState(storedPageSize);
  return [size, (next) => {
    setSize(next);
    try { window.localStorage.setItem(PAGE_SIZE_KEY, String(next)); } catch { /* préférence non gardée : sans effet sur l'écran */ }
  }];
}

/** Pied de liste : nombre de lignes de la sélection et choix du nombre de lignes par page. */
export function PageSizeFooter({ id, total, size, onChange }: { id: string; total: number; size: number; onChange: (next: number) => void }) {
  return <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-xs text-muted-foreground" data-testid={`${id}-footer`}>
    <span aria-live="polite" data-testid={`${id}-count`}>{tr("maintenance:orders_list.count", { n: total })}</span>
    <span className="flex items-center gap-2">
      <label htmlFor={`${id}-size`}>{tr("maintenance:tpl.rows_per_page")}</label>
      <select id={`${id}-size`} value={size} className="h-11 rounded-md border border-input bg-background px-2 text-sm text-foreground sm:h-8"
        onChange={(e) => onChange(Number(e.target.value))}>
        {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
      </select>
    </span>
  </div>;
}

/**
 * Pagination à l'écran d'un tableau déjà chargé : 15 lignes par page par défaut. Quand tout tient en 15 lignes, ni barre
 * ni recherche. Au-delà : une recherche au-dessus du tableau (une ligne de la page 3 se retrouve sans feuilleter) et le
 * choix du nombre de lignes par page, gardé dans le navigateur. Les exports partent toujours de la liste entière.
 */
export function usePaged<T>(rows: readonly T[]) {
  const id = useId();
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState("");
  const [size, setSize] = useState(storedPageSize);
  const needle = query.trim().toLowerCase();
  const found = needle ? rows.filter((row) => rowText(row).includes(needle)) : rows;
  const pages = Math.max(1, Math.ceil(found.length / size));
  // La liste peut raccourcir (recherche, période) : la page demandée est ramenée à la dernière qui existe.
  const current = Math.min(page, pages - 1);
  const long = rows.length > PAGE_SIZE;
  return {
    rows: found.slice(current * size, (current + 1) * size),
    search: long ? <div className="mb-2 max-w-sm space-y-1" data-testid="eam-paged-search">
      <Label htmlFor={id}>{tr("maintenance:tpl.search_table")}</Label>
      <Input id={id} type="search" value={query} maxLength={100} onChange={(e) => { setQuery(e.target.value); setPage(0); }} />
      {needle && <p className="text-xs text-muted-foreground" aria-live="polite">{tr("maintenance:tpl.search_count", { found: found.length, total: rows.length })}</p>}
    </div> : null,
    bar: long ? <div data-testid="eam-paged-bar">
      <PaginationBar page={current} totalPages={pages} totalItems={found.length} pageSize={size} onPageChange={setPage} />
      <div className="flex items-center justify-end gap-2 px-4 py-2 text-xs text-muted-foreground">
        <label htmlFor={`${id}-size`}>{tr("maintenance:tpl.rows_per_page")}</label>
        <select id={`${id}-size`} value={size} className="h-11 rounded-md border border-input bg-background px-2 text-sm text-foreground sm:h-8"
          onChange={(e) => {
            const next = Number(e.target.value);
            setSize(next); setPage(0);
            try { window.localStorage.setItem(PAGE_SIZE_KEY, String(next)); } catch { /* préférence non gardée : sans effet sur l'écran */ }
          }}>
          {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </div>
    </div> : null,
  };
}
