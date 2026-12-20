/*
 * Emplacements dans les dépôts (V342, STK-EMP) : génération en masse des codes, comme le modèle de génération des
 * emplacements SAP EWM (partie fixe + plages numériques avec un pas). La base valide chaque code (structure
 * warehouse_bin si elle est choisie) et refuse les doublons.
 */

export type BinType = "receiving" | "storage" | "picking" | "quarantine";
export const BIN_TYPES: BinType[] = ["receiving", "storage", "picking", "quarantine"];

export interface WarehouseBin {
  id: string; warehouse_id: string; code: string; bin_type: BinType; structure_id: string | null; active: boolean;
  /** Quantité totale en stock dans l'emplacement (texte exact de la base). */
  quantity?: string;
}

export interface BinStockRow {
  item_id: string; warehouse_id: string; bin_id: string; quantity: string; first_in_at: string | null;
  item?: { code: string; name: string; unit: string | null } | null;
  bin?: { code: string; bin_type: BinType } | null;
}

export interface BinGeneration {
  prefix: string;
  aisleFrom: number; aisleTo: number; aisleDigits: number;
  levelFrom: number; levelTo: number; levelDigits: number;
  separator: string;
}

const pad = (n: number, digits: number) => String(n).padStart(Math.max(1, digits), "0");

/** Codes générés : préfixe + allée (+ séparateur + niveau). Sans niveau (De = À = 0), un code par allée. */
export function generateBinCodes(g: BinGeneration): string[] {
  const codes: string[] = [];
  const prefix = g.prefix.trim().toUpperCase();
  const levels = g.levelFrom > 0 || g.levelTo > 0;
  for (let a = g.aisleFrom; a <= g.aisleTo; a += 1) {
    if (!levels) { codes.push(`${prefix}${pad(a, g.aisleDigits)}`); continue; }
    for (let l = g.levelFrom; l <= g.levelTo; l += 1) codes.push(`${prefix}${pad(a, g.aisleDigits)}${g.separator}${pad(l, g.levelDigits)}`);
  }
  return codes;
}

/** Motif de refus de la génération (clé common:inventoryBins.issues.*), ou null. */
export type GenerationIssue = "range" | "tooMany" | "code";
export function generationIssue(g: BinGeneration, max = 500): GenerationIssue | null {
  if (!Number.isInteger(g.aisleFrom) || !Number.isInteger(g.aisleTo) || g.aisleFrom < 0 || g.aisleTo < g.aisleFrom
      || !Number.isInteger(g.levelFrom) || !Number.isInteger(g.levelTo) || g.levelFrom < 0 || g.levelTo < g.levelFrom) return "range";
  const codes = generateBinCodes(g);
  if (codes.length === 0 || codes.length > max) return "tooMany";
  if (codes.some((c) => !/^[A-Z0-9][A-Z0-9.\-/_=+;:]{0,39}$/.test(c))) return "code";
  return null;
}
