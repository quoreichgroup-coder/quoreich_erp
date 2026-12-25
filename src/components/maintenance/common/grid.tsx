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
  activeFilterCount, applyGrid, canMove, columnKind, distinctValues, filterActive, mergeOrder, moveKey, moveKeyTo, ORDER_OPS, readGridPrefs, TEXT_OPS,
  toggleSort, writeGridPrefs,
  type GridColumnLogic, type GridFilter, type GridFilters, type GridOp, type GridSort, type GridSortLevel,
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
  // Niveaux de tri, dans l'ordre : un niveau dont la colonne a disparu ou n'est plus triable est ignoré.
  const sortsKey = JSON.stringify(prefs.sorts ?? (prefs.sort ? [prefs.sort] : []));
  const sorts: GridSortLevel[] = useMemo(() => (sortable ? JSON.parse(sortsKey) as GridSortLevel[] : [])
    .filter((s) => columns.some((c) => c.key === s.key && (c.text || c.sort))), [sortable, sortsKey, defaults]); // eslint-disable-line react-hooks/exhaustive-deps
  const sort: GridSort = sorts[0] ?? null;

  const save = useCallback((next: { order?: string[] | null; sorts?: GridSortLevel[] }) => setPrefs((old) => {
    const kept = next.sorts ?? old.sorts ?? (old.sort ? [old.sort] : []);
    const merged = { order: next.order === undefined ? old.order : next.order ?? undefined, sort: kept[0] ?? null, sorts: kept };
    writeGridPrefs(userId, id, { order: Array.isArray(merged.order) ? merged.order as string[] : null, sort: merged.sort, sorts: kept });
    return merged;
  }), [userId, id]);

  const latest = useRef(columns);
  latest.current = columns;
  const ordered = order.map((key) => columns.find((c) => c.key === key)!).filter(Boolean);
  // Seuls les filtres qui écartent des lignes comptent : choisir une condition sans valeur ne vide pas la sélection.
  const filterKey = JSON.stringify(Object.fromEntries(Object.entries(filters).filter(([, f]) => filterActive(f))));
  // Pas de mémo : les textes des colonnes lisent aussi d'autres données (calendriers, emplacements) qui arrivent
  // après les lignes. Sans tri ni filtre, la liste est rendue telle quelle.
  const shown = sorts.length > 0 || activeFilterCount(filters) > 0 ? applyGrid(rows, columns, sorts, filters) : rows as T[];

  const dragging = useRef<string | null>(null);
  const grid = {
    id, columns: ordered, rows: shown, allRows: rows, sort, sorts, filters, sortable, customized,
    span: ordered.length,
    activeFilters: activeFilterCount(filters),
    /** Change à chaque modification d'un filtre de colonne : la sélection groupée s'y abonne pour se vider. */
    filterKey,
    /** Change avec le tri ou un filtre : la pagination s'y abonne pour revenir à la première page. */
    viewKey: `${sortsKey}|${filterKey}`,
    /** `add` : la colonne devient le niveau de tri suivant au lieu de remplacer le tri. */
    setSort: (key: string, direction: "asc" | "desc", add = false) => save({ sorts: toggleSort(sorts, key, direction, add) }),
    setFilter: (key: string, filter: GridFilter) => setFilters((old) => {
      const next = { ...old };
      // Une condition choisie avant sa valeur est gardée : sinon le menu reviendrait à « contient » dès le choix.
      if (filterActive(filter) || filter.op || filter.op2 || filter.join) next[key] = filter; else delete next[key];
      return next;
    }),
    clearFilters: () => setFilters({}),
    move: (key: string, delta: -1 | 1) => save({ order: moveKey(latest.current, order, key, delta) }),
    moveTo: (key: string, target: string) => save({ order: moveKeyTo(latest.current, order, key, target) }),
    canMove: (key: string, delta: -1 | 1) => canMove(latest.current, order, key, delta),
    reset: () => save({ order: null }),
    /** Filtres de colonne, tri et ordre des colonnes d'un coup. La recherche et le statut de la liste ne sont pas touchés. */
    resetAll: () => { setFilters({}); save({ order: null, sorts: [] }); },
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
  const rank = grid.sorts.findIndex((s) => s.key === column.key);
  const direction = rank >= 0 ? grid.sorts[rank].direction : null;
  // Une autre colonne est déjà triée : celle-ci peut s'ajouter à la suite.
  const canAdd = rank < 0 && grid.sorts.length > 0;
  const canSort = grid.sortable && Boolean(column.text || column.sort);
  const filter = grid.filters[column.key];
  const filtered = column.external ? column.external.value !== "" : filterActive(filter);
  const Icon = direction === "asc" ? ArrowUp : direction === "desc" ? ArrowDown : ChevronsUpDown;
  const pick = (next: "asc" | "desc", add = false) => grid.setSort(column.key, next, add);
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
          {direction && grid.sorts.length > 1 && <span className="text-[10px] font-semibold text-primary" data-testid={`grid-rank-${grid.id}-${column.key}`}>
            <span className="sr-only">{tr("maintenance:grid.sort_rank")} </span>{rank + 1}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 max-w-[calc(100vw-2rem)] space-y-3 p-3 text-sm font-normal text-foreground" data-testid={`grid-menu-${grid.id}-${column.key}`}>
        {canSort && <div className="grid grid-cols-2 gap-2">
          <Button type="button" size="sm" variant={direction === "asc" ? "default" : "outline"} aria-pressed={direction === "asc"} onClick={() => pick("asc")}>
            <ArrowUp className="h-3 w-3" aria-hidden />{tr("maintenance:grid.sort_asc")}</Button>
          <Button type="button" size="sm" variant={direction === "desc" ? "default" : "outline"} aria-pressed={direction === "desc"} onClick={() => pick("desc")}>
            <ArrowDown className="h-3 w-3" aria-hidden />{tr("maintenance:grid.sort_desc")}</Button>
        </div>}
        {canSort && canAdd && <div className="space-y-1">
          <p className="text-xs text-muted-foreground">{tr("maintenance:grid.sort_then")}</p>
          <div className="grid grid-cols-2 gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => pick("asc", true)}>
              <ArrowUp className="h-3 w-3" aria-hidden />{tr("maintenance:grid.sort_then_asc")}</Button>
            <Button type="button" size="sm" variant="outline" onClick={() => pick("desc", true)}>
              <ArrowDown className="h-3 w-3" aria-hidden />{tr("maintenance:grid.sort_then_desc")}</Button>
          </div>
        </div>}
        {column.external
          ? <Choices label={tr("maintenance:grid.filter")} all={tr("maintenance:grid.all")} single
            options={column.external.options} chosen={column.external.value ? [column.external.value] : []}
            onChange={(values) => column.external!.set(values[0] ?? "")} />
          : column.text && (column.filter === "values"
            ? <Choices label={tr("maintenance:grid.filter")} all={tr("maintenance:grid.all")}
              options={distinctValues(grid.allRows, column).map((value) => ({ value, label: value }))} chosen={filter?.values ?? []}
              onChange={(values) => grid.setFilter(column.key, { values })} />
            : <Conditions id={`grid-filter-${grid.id}-${column.key}`} kind={columnKind(grid.allRows, column)} filter={filter ?? {}}
              onChange={(next) => grid.setFilter(column.key, next)} />)}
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

const OP_LABEL: Record<GridOp, string> = {
  contains: "maintenance:grid.filter_contains", not_contains: "maintenance:grid.filter_not_contains", equals: "maintenance:grid.filter_equals",
  starts: "maintenance:grid.filter_starts", gt: "maintenance:grid.filter_gt", lt: "maintenance:grid.filter_lt",
};

/**
 * Filtre à conditions d'une colonne : une condition, puis une seconde liée par « et » ou « ou ». Les conditions d'ordre
 * (plus grand, plus petit) ne sont proposées que pour un nombre ou une date. La seconde condition n'apparaît qu'une
 * fois la première remplie : le menu reste court pour le cas courant.
 */
function Conditions({ id, kind, filter, onChange }: { id: string; kind: "text" | "number" | "date"; filter: GridFilter; onChange: (next: GridFilter) => void }) {
  const ops = kind === "text" ? TEXT_OPS : ORDER_OPS;
  const op = filter.op ?? "contains", op2 = filter.op2 ?? "contains";
  // Une date se saisit au calendrier pour « égal », « plus grand », « plus petit » ; « contient » garde la saisie libre.
  const dated = (o: GridOp) => kind === "date" && (o === "equals" || o === "gt" || o === "lt");
  const second = Boolean(filter.text?.trim()) || Boolean(filter.text2?.trim());
  const select = "flex h-9 w-full rounded-md border border-input bg-background px-2 text-sm";
  return <div className="space-y-2">
    <div className="space-y-1">
      <label htmlFor={`${id}-op`} className="text-sm font-medium">{tr("maintenance:grid.condition")}</label>
      <select id={`${id}-op`} className={select} value={op} onChange={(e) => onChange({ ...filter, op: e.target.value as GridOp, text: "" })}>
        {ops.map((o) => <option key={o} value={o}>{tr(OP_LABEL[o])}</option>)}
      </select>
      <Label htmlFor={id} className="sr-only">{tr("maintenance:grid.filter_label", { op: tr(OP_LABEL[op]) })}</Label>
      <Input id={id} type={dated(op) ? "date" : "search"} maxLength={100} value={filter.text ?? ""} inputMode={kind === "number" && op !== "contains" ? "decimal" : undefined}
        onChange={(e) => onChange({ ...filter, text: e.target.value })} />
    </div>
    {second && <div className="space-y-1 border-t pt-2">
      <fieldset className="flex gap-4">
        <legend className="sr-only">{tr("maintenance:grid.join")}</legend>
        {(["and", "or"] as const).map((j) => <label key={j} className="flex min-h-8 cursor-pointer items-center gap-2">
          <input type="radio" name={`${id}-join`} checked={(filter.join ?? "and") === j} onChange={() => onChange({ ...filter, join: j })} />
          {tr(`maintenance:grid.join_${j}`)}</label>)}
      </fieldset>
      <label htmlFor={`${id}-op2`} className="sr-only">{tr("maintenance:grid.condition2")}</label>
      <select id={`${id}-op2`} className={select} value={op2} onChange={(e) => onChange({ ...filter, op2: e.target.value as GridOp, text2: "" })}>
        {ops.map((o) => <option key={o} value={o}>{tr(OP_LABEL[o])}</option>)}
      </select>
      <Label htmlFor={`${id}-2`} className="sr-only">{tr("maintenance:grid.filter_label2", { op: tr(OP_LABEL[op2]) })}</Label>
      <Input id={`${id}-2`} type={dated(op2) ? "date" : "search"} maxLength={100} value={filter.text2 ?? ""} inputMode={kind === "number" && op2 !== "contains" ? "decimal" : undefined}
        onChange={(e) => onChange({ ...filter, text2: e.target.value })} />
    </div>}
  </div>;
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
  // « Tout réinitialiser » n'apparaît que s'il remplace au moins deux gestes : filtres, tri, ordre des colonnes.
  const kinds = Number(grid.activeFilters > 0) + Number(grid.sorts.length > 0) + Number(grid.customized);
  if (!partial && grid.activeFilters === 0 && !grid.customized && grid.sorts.length < 2) return null;
  return <div className={cn("mb-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground", className)} data-testid={`grid-status-${grid.id}`}>
    {grid.activeFilters > 0 && <Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={grid.clearFilters}>
      {tr("maintenance:grid.clear_filters", { n: grid.activeFilters })}</Button>}
    {grid.customized && <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={grid.reset}>{tr("maintenance:grid.reset_columns")}</Button>}
    {grid.sorts.length > 1 && <span data-testid={`grid-sorts-${grid.id}`}>{tr("maintenance:grid.sorted_by", {
      columns: grid.sorts.map((s) => grid.columns.find((c) => c.key === s.key)?.label ?? s.key).join(", ") })}</span>}
    {(kinds > 1 || grid.sorts.length > 1) && <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={grid.resetAll}>{tr("maintenance:grid.reset_all")}</Button>}
    {partial && <span role="status">{tr("maintenance:grid.loaded_only", { shown: grid.allRows.length, total })}</span>}
  </div>;
}

/** Ligne « aucun résultat » quand ce sont les filtres de colonne qui vident une liste non vide. */
export function GridNoMatch<T>({ grid }: { grid: Grid<T> }) {
  if (grid.allRows.length === 0 || grid.rows.length > 0) return null;
  return <TableRow><TableCell colSpan={grid.span} className="text-center text-muted-foreground">{tr("maintenance:grid.no_match")}</TableCell></TableRow>;
}
