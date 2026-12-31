/** Catégorie TEC des articles (V205) : celle de l'article, sinon celle de sa catégorie. */
export const TEC = [0, 5, 10, 20, 35];

export interface CustomsRow { kind: "category" | "item"; id: string; code: string; name: string; category_id: string | null; customs_tec: number | string | null }

/** Catégorie héritée par un article (celle de sa catégorie), pour l'option « comme la catégorie ». */
export function inheritedTec(row: CustomsRow, rows: CustomsRow[]): number | null {
  const tec = rows.find((r) => r.kind === "category" && r.id === row.category_id)?.customs_tec;
  return row.kind === "item" && tec != null ? Number(tec) : null;
}

/** Sans recherche : seulement les articles classés à part ; avec recherche : les articles dont le code ou le nom correspond. */
export function visibleItems(rows: CustomsRow[], search: string, max = 15): CustomsRow[] {
  const q = search.trim().toLowerCase();
  return rows.filter((r) => r.kind === "item" && (q ? `${r.code} ${r.name}`.toLowerCase().includes(q) : r.customs_tec != null)).slice(0, max);
}
