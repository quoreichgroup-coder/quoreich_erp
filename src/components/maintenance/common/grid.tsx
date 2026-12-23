import { cloneElement, useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronsUpDown, Filter } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TableCell, TableHead, TableRow, type MobileTableColumn } from "@/components/ui/table";
import { useOptionalAuth } from "@/contexts/AuthContext";
import { tr } from "@/i18n";
import {
  activeFilterCount, applyGrid, canMove, distinctValues, filterActive, mergeOrder, moveKey, moveKeyTo, readGridPrefs, writeGridPrefs,
  type GridColumnLogic, type GridFilter, type GridFilters, type GridSort,
} from "@/lib/maintenance-grid";
import { cn } from "@/lib/utils";

/**
 * Colonne d'une liste. L'en-tête, les cellules et les libellés des fiches du téléphone sortent tous de ce tableau :
 * déplacer une colonne ne peut donc pas décaler un libellé par rapport à sa valeur.
 */
export interface GridColumn<T> extends GridColumnLogic<T> {
  label: string;
  kind?: MobileTableColumn["kind"];
  wide?: boolean;
  headClassName?: string;
  cellClassName?: string;
  cell?: (row: T) => ReactNode;
  /** Cellule complète quand la colonne a son propre composant (case de sélection). */
  render?: (row: T) => ReactElement;
  /** Filtre porté par la base (statut des listes bornées) : l'en-tête pilote le filtre existant au lieu de filtrer à l'écran. */
  external?: { value: string; set: (value: string) => void; options: { value: string; label: string }[] };
}

export function useGrid<T>(id: string, columns: GridColumn<T>[], rows: readonly T[], options: { sortable?: boolean } = {}) {
  const userId = useOptionalAuth()?.user?.id;
  const sortable = options.sortable !== false;
  const [prefs, setPrefs] = useState(() => readGridPrefs(userId, id));
  // La session arrive parfois après le premier rendu : l'ordre enregistré de cet utilisateur est alors relu.
  const loadedFor = useRef(userId);
  useEffect(() => {
    if (loadedFor.current === userId) return;
    loadedFor.current = userId;
    setPrefs(readGridPrefs(userId, id));
  }, [userId, id]);
  const [filters, setFilters] = useState<GridFilters>({});

  const defaults = columns.map((c) => c.key).join("|");
  const order = useMemo(() => mergeOrder(columns, prefs.order), [defaults, prefs.order]); // eslint-disable-line react-hooks/exhaustive-deps
  const customized = order.join("|") !== defaults;
  const sort: GridSort = sortable && prefs.sort && columns.some((c) => c.key === prefs.sort!.key && (c.text || c.sort)) ? prefs.sort : null;

  const save = useCallback((next: { order?: string[] | null; sort?: GridSort }) => setPrefs((old) => {
    const merged = { order: next.order === undefined ? old.order : next.order ?? undefined, sort: next.sort === undefined ? old.sort ?? null : next.sort };
    writeGridPrefs(userId, id, { order: Array.isArray(merged.order) ? merged.order as string[] : null, sort: merged.sort });
    return merged;
  }), [userId, id]);

  const latest = useRef(columns);
  latest.current = columns;
  const ordered = order.map((key) => columns.find((c) => c.key === key)!).filter(Boolean);
  const filterKey = JSON.stringify(filters);
  // Pas de mémo : les textes des colonnes lisent aussi d'autres données (calendriers, emplacements) qui arrivent
  // après les lignes. Sans tri ni filtre, la liste est rendue telle quelle.
  const shown = sort || activeFilterCount(filters) > 0 ? applyGrid(rows, columns, sort, filters) : rows as T[];

  const dragging = useRef<string | null>(null);
  const grid = {
    id, columns: ordered, rows: shown, allRows: rows, sort, filters, sortable, customized,
    span: ordered.length,
    activeFilters: activeFilterCount(filters),
    /** Change à chaque modification d'un filtre de colonne : la sélection groupée s'y abonne pour se vider. */
    filterKey,
    /** Change avec le tri ou un filtre : la pagination s'y abonne pour revenir à la première page. */
    viewKey: `${sort?.key ?? ""}|${sort?.direction ?? ""}|${filterKey}`,
    setSort: (next: GridSort) => save({ sort: next }),
    setFilter: (key: string, filter: GridFilter) => setFilters((old) => {
      const next = { ...old };
      if (filterActive(filter)) next[key] = filter; else delete next[key];
      return next;
    }),
    clearFilters: () => setFilters({}),
    move: (key: string, delta: -1 | 1) => save({ order: moveKey(latest.current, order, key, delta) }),
    moveTo: (key: string, target: string) => save({ order: moveKeyTo(latest.current, order, key, target) }),
    canMove: (key: string, delta: -1 | 1) => canMove(latest.current, order, key, delta),
    reset: () => save({ order: null }),
    dragging,
    mobileColumns: ordered.map((c): MobileTableColumn => ({ label: c.label, kind: c.kind, wide: c.wide, sortable: hasMenu(c) || undefined })),
  };
  return {
    ...grid,
    /** Cellules d'en-tête, dans l'ordre choisi. `overrides` fournit une cellule entière (case « tout sélectionner »). */
    heads: (overrides: Record<string, ReactElement> = {}) => ordered.map((c) => overrides[c.key]
      ? cloneElement(overrides[c.key], { key: c.key })
      : <GridHead key={c.key} column={c} grid={grid} />),
    cells: (row: T) => ordered.map((c) => c.render
      ? cloneElement(c.render(row), { key: c.key })
      : <TableCell key={c.key} className={c.cellClassName}>{c.cell?.(row)}</TableCell>),
  };
}

export type Grid<T> = ReturnType<typeof useGrid<T>>;
type GridCore<T> = Omit<Grid<T>, "heads" | "cells">;

const hasMenu = <T,>(column: GridColumn<T>) => !column.pin;

function GridHead<T>({ column, grid }: { column: GridColumn<T>; grid: GridCore<T> }) {
  const [open, setOpen] = useState(false);
  if (!hasMenu(column)) return <TableHead scope="col" className={column.headClassName}>{column.label}</TableHead>;
  const direction = grid.sort?.key === column.key ? grid.sort.direction : null;
  const canSort = grid.sortable && Boolean(column.text || column.sort);
  const filter = grid.filters[column.key];
  const filtered = column.external ? column.external.value !== "" : filterActive(filter);
  const Icon = direction === "asc" ? ArrowUp : direction === "desc" ? ArrowDown : ChevronsUpDown;
  const pick = (next: "asc" | "desc") => grid.setSort(direction === next ? null : { key: column.key, direction: next });
  return <TableHead scope="col" aria-sort={direction === "asc" ? "ascending" : direction === "desc" ? "descending" : undefined}
    className={cn("md:cursor-grab", column.headClassName)} draggable
    onDragStart={(e) => {
      // Les événements du menu (rendu ailleurs dans la page) remontent ici par React : seul l'en-tête se déplace.
      if (!e.currentTarget.contains(e.target as Node)) return;
      grid.dragging.current = column.key; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", column.key);
    }}
    onDragEnd={() => { grid.dragging.current = null; }}
    onDragOver={(e) => { if (grid.dragging.current && grid.dragging.current !== column.key) e.preventDefault(); }}
    onDrop={(e) => { e.preventDefault(); if (grid.dragging.current) grid.moveTo(grid.dragging.current, column.key); grid.dragging.current = null; }}>
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="compact" data-testid={`grid-head-${grid.id}-${column.key}`}
          className="-mx-2 h-8 max-w-full gap-1 px-2 font-medium text-muted-foreground data-[state=open]:bg-muted">
          <span className="truncate">{column.label}</span>
          {filtered && <><Filter className="h-3 w-3 shrink-0 text-primary" aria-hidden /><span className="sr-only">{tr("maintenance:grid.filtered")}</span></>}
          <Icon className={cn("h-3 w-3 shrink-0", direction ? "text-primary" : "text-muted-foreground/50")} aria-hidden />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 max-w-[calc(100vw-2rem)] space-y-3 p-3 text-sm font-normal text-foreground" data-testid={`grid-menu-${grid.id}-${column.key}`}>
        {canSort && <div className="grid grid-cols-2 gap-2">
          <Button type="button" size="sm" variant={direction === "asc" ? "default" : "outline"} aria-pressed={direction === "asc"} onClick={() => pick("asc")}>
            <ArrowUp className="h-3 w-3" aria-hidden />{tr("maintenance:grid.sort_asc")}</Button>
          <Button type="button" size="sm" variant={direction === "desc" ? "default" : "outline"} aria-pressed={direction === "desc"} onClick={() => pick("desc")}>
            <ArrowDown className="h-3 w-3" aria-hidden />{tr("maintenance:grid.sort_desc")}</Button>
        </div>}
        {column.external
          ? <Choices label={tr("maintenance:grid.filter")} all={tr("maintenance:grid.all")} single
            options={column.external.options} chosen={column.external.value ? [column.external.value] : []}
            onChange={(values) => column.external!.set(values[0] ?? "")} />
          : column.text && (column.filter === "values"
            ? <Choices label={tr("maintenance:grid.filter")} all={tr("maintenance:grid.all")}
              options={distinctValues(grid.allRows, column).map((value) => ({ value, label: value }))} chosen={filter?.values ?? []}
              onChange={(values) => grid.setFilter(column.key, { values })} />
            : <div className="space-y-1"><Label htmlFor={`grid-filter-${grid.id}-${column.key}`}>{tr("maintenance:grid.filter_contains")}</Label>
              <Input id={`grid-filter-${grid.id}-${column.key}`} type="search" maxLength={100} value={filter?.text ?? ""}
                onChange={(e) => grid.setFilter(column.key, { text: e.target.value })} /></div>)}
        <div className="grid grid-cols-2 gap-2 border-t pt-3">
          <Button type="button" size="sm" variant="outline" disabled={!grid.canMove(column.key, -1)} onClick={() => grid.move(column.key, -1)}>
            <ArrowLeft className="h-3 w-3 max-md:hidden" aria-hidden /><ArrowUp className="h-3 w-3 md:hidden" aria-hidden />
            <span className="max-md:hidden">{tr("maintenance:grid.move_left")}</span><span className="md:hidden">{tr("maintenance:grid.move_up")}</span></Button>
          <Button type="button" size="sm" variant="outline" disabled={!grid.canMove(column.key, 1)} onClick={() => grid.move(column.key, 1)}>
            <span className="max-md:hidden">{tr("maintenance:grid.move_right")}</span><span className="md:hidden">{tr("maintenance:grid.move_down")}</span>
            <ArrowRight className="h-3 w-3 max-md:hidden" aria-hidden /><ArrowDown className="h-3 w-3 md:hidden" aria-hidden /></Button>
        </div>
        <p className="text-xs text-muted-foreground max-md:hidden">{tr("maintenance:grid.drag_hint")}</p>
      </PopoverContent>
    </Popover>
  </TableHead>;
}

/** Cases à cocher d'un filtre ; `single` : une seule valeur à la fois (filtre porté par la base). */
function Choices({ label, all, options, chosen, single, onChange }: {
  label: string; all: string; options: { value: string; label: string }[]; chosen: string[]; single?: boolean; onChange: (values: string[]) => void;
}) {
  const toggle = (value: string) => onChange(single ? (chosen.includes(value) ? [] : [value])
    : chosen.includes(value) ? chosen.filter((v) => v !== value) : [...chosen, value]);
  return <fieldset className="space-y-1">
    <legend className="mb-1 text-sm font-medium">{label}</legend>
    <div className="max-h-48 space-y-1 overflow-y-auto pr-1">
      <label className="flex min-h-8 cursor-pointer items-center gap-2"><input type={single ? "radio" : "checkbox"} className="rounded border-input"
        checked={chosen.length === 0} onChange={() => onChange([])} />{all}</label>
      {options.map((o) => <label key={o.value} className="flex min-h-8 cursor-pointer items-center gap-2">
        <input type={single ? "radio" : "checkbox"} className="rounded border-input" checked={chosen.includes(o.value)} onChange={() => toggle(o.value)} />
        <span className="min-w-0 break-words">{o.label}</span></label>)}
    </div>
  </fieldset>;
}

/**
 * Ligne d'état de la liste : filtres de colonne actifs, ordre modifié, et l'avertissement quand la liste est bornée
 * par la base (le tri et les filtres des colonnes ne voient alors que les lignes chargées).
 */
export function GridStatus<T>({ grid, total, className }: { grid: Grid<T>; total?: number; className?: string }) {
  const partial = total !== undefined && total > grid.allRows.length && (grid.activeFilters > 0 || grid.sort !== null);
  if (!partial && grid.activeFilters === 0 && !grid.customized) return null;
  return <div className={cn("mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground", className)} data-testid={`grid-status-${grid.id}`}>
    {grid.activeFilters > 0 && <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={grid.clearFilters}>
      {tr("maintenance:grid.clear_filters", { n: grid.activeFilters })}</Button>}
    {grid.customized && <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={grid.reset}>{tr("maintenance:grid.reset_columns")}</Button>}
    {partial && <span role="status">{tr("maintenance:grid.loaded_only", { shown: grid.allRows.length, total })}</span>}
  </div>;
}

/** Ligne « aucun résultat » quand ce sont les filtres de colonne qui vident une liste non vide. */
export function GridNoMatch<T>({ grid }: { grid: Grid<T> }) {
  if (grid.allRows.length === 0 || grid.rows.length > 0) return null;
  return <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">{tr("maintenance:grid.no_match")}</TableCell></TableRow>;
}
