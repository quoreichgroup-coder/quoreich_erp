/** Douane d'un dossier d'import (V650), telle que la base la calcule : l'écran n'y ajoute aucun taux. */
export interface CustomsLine { po_line_id: string; po_number: string; item_id: string | null; label: string; quantity: number; goods_value: number; customs_value: number;
  tec_category: number | null; tec_source: "line" | "item" | "file" | null; item_tec: number | null; duty_rate: number | null }
export interface CustomsDuty { tec: number; code: string; label: string; base_amount: number; rate: number; amount: number; capitalize: boolean; is_validated: boolean }
export interface CustomsGap { code: "no_country" | "no_tariff" | "unclassified" | "no_rate"; detail: string | null }
export interface FileCustoms { country: string | null; basis: "received" | "ordered"; customs_value: number; lines: CustomsLine[]; duties: CustomsDuty[]; gaps: CustomsGap[] }

export interface DutyTotal { code: string; label: string; rates: number[]; amount: number; capitalize: boolean; is_validated: boolean }

/** Un droit par code : le droit de douane réunit ses catégories, avec tous ses taux. */
export function dutyTotals(duties: CustomsDuty[]): DutyTotal[] {
  const totals = new Map<string, DutyTotal>();
  for (const d of duties) {
    const total = totals.get(d.code) ?? { code: d.code, label: d.label.replace(/ \(catégorie.*\)$/, ""), rates: [], amount: 0, capitalize: d.capitalize, is_validated: true };
    if (!total.rates.includes(Number(d.rate))) total.rates.push(Number(d.rate));
    total.amount += Number(d.amount);
    total.is_validated &&= d.is_validated;
    totals.set(d.code, total);
  }
  for (const total of totals.values()) total.rates.sort((a, b) => a - b);
  return [...totals.values()];
}
