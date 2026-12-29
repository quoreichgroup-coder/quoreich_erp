import type { StockWritedownRow } from "@/hooks/use-inventory-data";

/** Dernier jour d'une période AAAA-MM. */
export function periodEnd(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return `${period}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
}

/** Recherche par code ou nom ; « only » garde les articles dépréciés ou dont la dépréciation change. */
export function filterWritedown(rows: StockWritedownRow[], search: string, only: boolean): StockWritedownRow[] {
  const q = search.trim().toLowerCase();
  return rows.filter((r) => (!only || Number(r.required) !== 0 || Number(r.previous) !== 0) && (!q || `${r.code} ${r.name}`.toLowerCase().includes(q)));
}

/** Valeurs modifiées : virgule décimale acceptée ; un champ vidé retire la saisie. */
export function valuesToSave(rows: StockWritedownRow[], typed: Record<string, string>) {
  const out: { item_id: string; unit_value: string | null }[] = [];
  const invalid: string[] = [];
  for (const r of rows) {
    const raw = typed[r.item_id];
    if (raw === undefined) continue;
    const text = raw.replace(/\s/g, "").replace(",", ".");
    if (text === "") { if (r.basis === "manual") out.push({ item_id: r.item_id, unit_value: null }); continue; }
    if (!/^\d+(\.\d{1,6})?$/.test(text)) { invalid.push(r.code); continue; }
    if (r.unit_value === null || Number(text) !== Number(r.unit_value)) out.push({ item_id: r.item_id, unit_value: text });
  }
  return { rows: out, invalid };
}
