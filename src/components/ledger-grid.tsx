import { useTranslation } from "react-i18next";
import { Fragment, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { GridNoMatch, useGrid, type Grid, type GridColumn } from "@/components/maintenance/common/grid";
import { PaginationBar } from "@/components/DataTableControls";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { dateFr } from "@/lib/document-pdf";
import { formatNumber } from "@/lib/locale-format";
import type { AccountTotal } from "@/lib/entry-lines";
import { tr } from "@/i18n";

/*
 * Tableaux comptables au standard commun : colonnes de `useGrid` (tri, filtres, ordre), 15 lignes par page, totaux sur
 * toutes les lignes filtrées. À fondre dans le socle commun quand il sera extrait de la Maintenance.
 */
const PAGE = 15;
const fmt = (n: number) => formatNumber(Number(n), { maximumFractionDigits: 2 });

/** Toutes les colonnes tiennent à l'écran d'un ordinateur, intitulés entiers. */
export const DENSE = "md:text-xs md:[&_td]:px-2 md:[&_td]:py-2 md:[&_th]:px-2 md:[&_th]:text-xs md:[&_th_button]:max-w-none md:[&_th_button]:text-xs md:[&_td_button]:text-xs";
export const RIGHT = { headClassName: "text-right", cellClassName: "text-right tabular-nums whitespace-nowrap" };
export const amount = <T,>(key: string, label: string, of: (row: T) => number, blankZero = false): GridColumn<T> =>
  ({ key, label, ...RIGHT, text: (row) => fmt(of(row)), sort: (row) => Number(of(row)), cell: (row) => (blankZero && !Number(of(row)) ? "" : fmt(of(row))) });
export const day = <T,>(key: string, label: string, of: (row: T) => string | null): GridColumn<T> =>
  ({ key, label, cellClassName: "tabular-nums md:whitespace-nowrap", text: (row) => dateFr(of(row) ?? ""), sort: (row) => of(row), cell: (row) => (of(row) ? dateFr(of(row)!) : "—") });

/** Quantité : toutes ses décimales, contrairement à un montant. */
export const quantity = <T,>(key: string, label: string, of: (row: T) => number | string, extra: Partial<GridColumn<T>> = {}): GridColumn<T> =>
  ({ key, label, ...RIGHT, text: (row) => formatNumber(Number(of(row)), { maximumFractionDigits: 6 }), sort: (row) => Number(of(row)), ...extra });

/** Texte simple ; une valeur absente s'affiche « — ». */
export const text = <T,>(key: string, label: string, of: (row: T) => string | null | undefined, extra: Partial<GridColumn<T>> = {}): GridColumn<T> =>
  ({ key, label, text: of, cell: (row) => of(row) || "—", ...extra });

/** Efface filtres, tri et ordre des colonnes ; absent tant que la liste est dans son état normal. */
export function ClearGrid<T>({ grid }: { grid: Grid<T> }) {
  if (grid.activeFilters === 0 && grid.sorts.length === 0) return null;
  return <Button type="button" size="sm" variant="ghost" className="text-xs" onClick={grid.resetAll}>{tr("common:ledger_grid.clear")}</Button>;
}

/** Pied de liste : hors du tableau, car les colonnes se déplacent. */
export function TotalBar({ testId, label, values, note }: { testId: string; label: string; values: [string, string][]; note?: string }) {
  return <div data-testid={testId} className="flex flex-wrap items-baseline justify-end gap-x-6 gap-y-1 border-t border-border bg-muted/30 px-4 py-3 text-sm">
    <span className="mr-auto font-semibold">{label}</span>
    <dl className="flex flex-wrap items-baseline justify-end gap-x-6 gap-y-1">
      {values.map(([k, v]) => <div key={k} className="flex items-baseline gap-2"><dt className="text-xs text-muted-foreground">{k}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>)}
    </dl>
    {note && <span className="text-xs text-muted-foreground">{note}</span>}
  </div>;
}

/** Page affichée d'une liste ; un tri, un filtre ou une autre recherche (`scope`) ramène à la première page. */
export function useLedgerPage<T>(grid: Grid<T>, scope = "", size = PAGE) {
  // Les libellés de la grille commune vivent dans « maintenance » : chaque liste les charge, quel que soit l'écran.
  useTranslation("maintenance");
  const [page, setPage] = useState(0);
  const key = `${grid.viewKey}|${scope}`;
  useEffect(() => { setPage(0); }, [key]);
  const pages = Math.max(1, Math.ceil(grid.rows.length / size));
  const current = Math.min(page, pages - 1);
  return { rows: grid.rows.slice(current * size, (current + 1) * size),
    bar: <PaginationBar page={current} totalPages={pages} totalItems={grid.rows.length} pageSize={size} onPageChange={setPage} /> };
}

type LedgerRows<T> = {
  label: string; empty: ReactNode; rowKey: (row: T) => string;
  testId?: string; rowTestId?: string | ((row: T) => string); onRow?: (row: T, trigger: HTMLButtonElement | null) => void; rowClass?: (row: T) => string | undefined;
  /** Cellules d'en-tête entières (case « tout sélectionner »). */
  heads?: Record<string, ReactElement>;
  /** Détail ouvert sous la ligne ; il garde la largeur visible même si la liste défile. */
  detail?: (row: T) => ReactNode;
};

export function LedgerTable<T>({ grid, page, label, empty, rowKey, testId, rowTestId, onRow, rowClass, heads, detail }: LedgerRows<T> & { grid: Grid<T>; page: ReturnType<typeof useLedgerPage<T>> }) {
  const idOfRow = (row: T) => (typeof rowTestId === "function" ? rowTestId(row) : rowTestId);
  return <div className="@container min-w-0">
    <div className="overflow-x-auto">
      <Table className={DENSE} mobileColumns={grid.mobileColumns} aria-label={label} data-testid={testId}>
        <TableHeader><TableRow>{grid.heads(heads)}</TableRow></TableHeader>
        <TableBody>
          {grid.allRows.length === 0 && <TableRow><TableCell colSpan={grid.span} className="py-8 text-center text-muted-foreground">{empty}</TableCell></TableRow>}
          <GridNoMatch grid={grid} />
          {page.rows.map((row) => {
            const open = detail?.(row);
            return <Fragment key={rowKey(row)}>
              <TableRow data-testid={idOfRow(row)} className={cn(onRow && "cursor-pointer", rowClass?.(row))} onClick={onRow && ((event) => onRow(row, event.currentTarget.querySelector("button")))}>{grid.cells(row)}</TableRow>
              {open && <TableRow data-testid={rowTestId && `${idOfRow(row)}-detail`} className="bg-muted/20 hover:bg-muted/20"><TableCell colSpan={grid.span} className="md:!px-0">
                <div className="md:sticky md:left-0 md:w-[100cqw] md:px-6">{open}</div></TableCell></TableRow>}
            </Fragment>;
          })}
        </TableBody>
      </Table>
    </div>
    {page.bar}
  </div>;
}

/**
 * Liste comptable complète : colonnes, tri, filtres et pages. `onFilter` : un filtre a changé, une sélection doit se vider.
 * `tools` (export, impression) et `total` reçoivent les lignes filtrées, toutes pages confondues.
 */
export function LedgerList<T>({ id, columns, rows, scope, onFilter, tools, total, sortable, pageSize, heads, inCard, ...table }: Omit<LedgerRows<T>, "heads"> & {
  id: string; columns: GridColumn<T>[]; rows: readonly T[]; scope?: string; onFilter?: () => void;
  tools?: (rows: T[]) => ReactNode; total?: (rows: T[]) => ReactNode;
  /** Faux quand l'ordre des lignes porte le sens (solde progressif). */
  sortable?: boolean; pageSize?: number;
  /** Liste posée dans une carte : les outils gardent la marge du bord. */
  inCard?: boolean;
  heads?: Record<string, ReactElement> | ((shown: T[], page: T[]) => Record<string, ReactElement>);
}) {
  const grid = useGrid<T>(id, columns, rows, { sortable });
  const page = useLedgerPage(grid, scope, pageSize);
  const latest = useRef(onFilter);
  latest.current = onFilter;
  useEffect(() => { latest.current?.(); }, [grid.filterKey]);
  return <><div className={cn("flex flex-wrap items-center justify-end gap-2 empty:hidden", inCard && "p-3")}><ClearGrid grid={grid} />{tools?.(grid.rows)}</div>
    <LedgerTable {...table} heads={typeof heads === "function" ? heads(grid.rows, page.rows) : heads} grid={grid} page={page} />
    {grid.rows.length > 0 && total?.(grid.rows)}</>;
}

/** Un total par compte : le résumé comptable d'un lot. */
export function AccountTotals({ accounts, total, note, testId }: { accounts: AccountTotal[]; total: { debit: number; credit: number }; note: string; testId: string }) {
  if (accounts.length === 0) return null;
  const title = tr("common:ledger_grid.by_account");
  return <section aria-label={title} className="card-elevated overflow-x-auto p-3">
    <h3 className="mb-2 text-sm font-semibold">{title}</h3>
    <Table aria-label={title} className="text-xs" data-testid={testId}>
      <thead className="border-b border-border text-muted-foreground"><tr>
        <th scope="col" className="p-2 text-left font-medium">{tr("documents:entry.account")}</th><th scope="col" className="p-2 text-right font-medium">{tr("common:ledger_grid.lines")}</th>
        <th scope="col" className="p-2 text-right font-medium">{tr("documents:entry.debit")}</th><th scope="col" className="p-2 text-right font-medium">{tr("documents:entry.credit")}</th></tr></thead>
      <tbody>{accounts.map((a) => <tr key={a.code} className="border-b border-border"><td className="p-2"><span className="font-mono font-medium">{a.code}</span> {a.name}</td>
        <td className="p-2 text-right tabular-nums">{fmt(a.lines)}</td><td className="whitespace-nowrap p-2 text-right tabular-nums">{a.debit ? fmt(a.debit) : ""}</td><td className="whitespace-nowrap p-2 text-right tabular-nums">{a.credit ? fmt(a.credit) : ""}</td></tr>)}</tbody>
      <tfoot className="font-semibold"><tr><td className="p-2">{tr("documents:entry.total")} ({note})</td><td className="p-2 text-right tabular-nums">{fmt(accounts.reduce((s, a) => s + a.lines, 0))}</td>
        <td className="whitespace-nowrap p-2 text-right tabular-nums">{fmt(total.debit)}</td><td className="whitespace-nowrap p-2 text-right tabular-nums">{fmt(total.credit)}</td></tr></tfoot>
    </Table>
  </section>;
}
