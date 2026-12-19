import { useState } from "react";
import { useTableFeatures } from "@/hooks/use-table-features";
import { FilterBar, PaginationBar } from "@/components/DataTableControls";

/* Listes RH (HRP-UI-02, HRP-UI-05) : même recherche multi-mots et même pagination par 15 sur tous les écrans RH. */
/* eslint-disable @typescript-eslint/no-explicit-any */
export type HrList<T extends Record<string, any>> = ReturnType<typeof useHrList<T>>;

/**
 * HRP-UI-02 : recherche avant pagination (15 lignes). Chaque mot doit figurer dans une des colonnes, si bien que
 * « EMP-00012 congé » trouve la ligne de ce salarié pour ce type, même si la liste compte un solde par salarié et type.
 */
export function useHrList<T extends Record<string, any>>(data: T[], keys: (keyof T)[]) {
  const [search, setSearchState] = useState("");
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const rows = words.length ? data.filter((row) => words.every((w) => keys.some((k) => String(row[k] ?? "").toLowerCase().includes(w)))) : data;
  const table = useTableFeatures<T>({ data: rows, pageSize: 15 });
  const setSearch = (value: string) => { setSearchState(value); table.setPage(0); };
  return { ...table, search, setSearch, clear: () => setSearch("") };
}

export function HrListSearch<T extends Record<string, any>>({ table, placeholder }: { table: HrList<T>; placeholder: string }) {
  return <div className="overflow-hidden rounded-md border border-border bg-card">
    <FilterBar search={table.search} onSearch={table.setSearch} filters={{}} onFilter={() => undefined} onClear={table.clear}
      filterConfigs={[]} activeCount={table.search ? 1 : 0} searchPlaceholder={placeholder} />
  </div>;
}

export function HrListPager<T extends Record<string, any>>({ table }: { table: HrList<T> }) {
  return <PaginationBar page={table.page} totalPages={table.totalPages} totalItems={table.totalItems} pageSize={table.pageSize} onPageChange={table.setPage} />;
}
