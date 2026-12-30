/*
 * Unités alternatives (V348, STK-UOM) : 1 unité alternative = numérateur / dénominateur unités de base.
 * Miroir de item_unit_to_base : une conversion qui dépasse la précision de l'unité de base est refusée (null).
 */
export type ItemUnitRow = {
  id?: string;
  unit_id: string;
  numerator: string | number;
  denominator: string | number;
  purchase_default: boolean;
  sales_default: boolean;
  active: boolean;
  unit?: { code: string; name: string; precision?: number } | null;
};

export function unitFactor(row: Pick<ItemUnitRow, "numerator" | "denominator">): number {
  return Number(row.numerator) / Number(row.denominator || 1);
}

/** Quantité en unité de base, ou null si elle ne tombe pas juste à la précision de l'unité de base. */
export function toBaseQuantity(quantity: number, factor: number, precision = 2): number | null {
  if (!Number.isFinite(quantity) || !Number.isFinite(factor) || factor <= 0) return null;
  const raw = quantity * factor;
  const scale = 10 ** precision;
  const rounded = Math.round(raw * scale) / scale;
  return Math.abs(raw - rounded) < 1e-9 ? rounded : null;
}

/** Libellé « 1 CT = 12 U ». */
export function factorLabel(row: { numerator: string | number; denominator: string | number; unit?: { code: string } | null }, baseCode: string): string {
  const num = Number(row.numerator), den = Number(row.denominator || 1);
  const code = row.unit?.code ?? "?";
  return den === 1 ? `1 ${code} = ${num} ${baseCode}` : `${den} ${code} = ${num} ${baseCode}`;
}
