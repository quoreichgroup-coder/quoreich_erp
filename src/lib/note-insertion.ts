/**
 * Champs QERP où un résultat de Smart Notes peut être inséré (F08). Un champ absent d'ici n'est pas compatible.
 * L'insertion ne modifie que le formulaire ouvert : elle n'enregistre, ne libère et ne valide jamais rien.
 */
import type { ModuleName } from "@/lib/module-catalog";

export interface InsertTarget {
  module: ModuleName;
  /** Unité du champ ; vide = le champ dépend de l'article, donc seul un résultat sans unité convient. */
  unit: "h" | null;
  decimals: number;
  max: number;
  zero: boolean;
  /** Le signe a un sens dans ce champ (excédent ou manquant) ; `max` borne alors la valeur sans son signe. */
  signed?: boolean;
}

/** Bornes de la base (V265) : planned_hours numeric(10,2) de 0 à 10 000 ; planned_quantity numeric(18,2) supérieure à 0. */
export const INSERT_TARGETS = {
  "eam.order.planned_hours": { module: "Maintenance", unit: "h", decimals: 2, max: 10_000, zero: true },
  "eam.order.planned_quantity": { module: "Maintenance", unit: null, decimals: 2, max: 1_000_000_000, zero: false },
  // Demande d'achat en brouillon : la base n'y limite rien ; l'article peut imposer sa propre précision de quantité.
  "procurement.requisition.quantity": { module: "Procurement", unit: null, decimals: 2, max: 1_000_000_000, zero: false },
  "procurement.requisition.unit_price": { module: "Procurement", unit: null, decimals: 2, max: 1_000_000_000_000, zero: true },
  // Ajustement de stock pas encore enregistré : la base refuse seulement zéro ; négatif = manquant.
  "inventory.adjustment.quantity": { module: "Inventory", unit: null, decimals: 2, max: 1_000_000_000, zero: false, signed: true },
  // Écriture manuelle encore en saisie (V5 : numeric(18,2)). Un montant négatif se porte de l'autre côté, un zéro ne sert à rien.
  "gl.entry.debit": { module: "GL", unit: null, decimals: 2, max: 1_000_000_000_000, zero: false },
  "gl.entry.credit": { module: "GL", unit: null, decimals: 2, max: 1_000_000_000_000, zero: false },
} as const satisfies Record<string, InsertTarget>;
export type InsertField = keyof typeof INSERT_TARGETS;

/** Arrondi exact au plus proche, une moitié s'éloigne de zéro : le texte décimal ne passe jamais par un nombre flottant. */
export function roundText(value: string, decimals: number): string {
  const [, sign, whole, fraction = ""] = /^(-?)(\d+)(?:\.(\d+))?$/.exec(value) ?? [];
  if (whole === undefined) return value;
  const digits = BigInt(whole + fraction.slice(0, decimals).padEnd(decimals, "0")) + (Number(fraction[decimals] ?? 0) >= 5 ? 1n : 0n);
  const text = digits.toString().padStart(decimals + 1, "0");
  const cut = text.length - decimals;
  const plain = decimals ? `${text.slice(0, cut)}.${text.slice(cut)}`.replace(/\.?0+$/, "") : text;
  return plain === "0" ? "0" : sign + plain;
}

export type InsertRefusal = "unit" | "negative" | "zero" | "too_large";
export type Fit = { value: string; rounded: boolean } | { refusal: InsertRefusal };

/** Le résultat tel que le champ le recevra, ou la raison du refus. */
export function fitResult(result: { value: string; unit: string | null }, target: InsertTarget): Fit {
  if (result.unit !== null && result.unit !== target.unit) return { refusal: "unit" };
  if (result.value.startsWith("-") && !target.signed) return { refusal: "negative" };
  const value = roundText(result.value, target.decimals);
  if (value === "0" && (!target.zero || result.value !== "0")) return { refusal: "zero" };
  if (Math.abs(Number(value)) > target.max) return { refusal: "too_large" };
  return { value, rounded: value !== result.value };
}

/** Champs de texte ouverts à une note (décision du propriétaire, 29 déc. 2026). `max` = longueur admise par l'écran et la base. */
export const TEXT_TARGETS = {
  "eam.order.description": { module: "Maintenance", max: 4000 },
} as const satisfies Record<string, { module: ModuleName; max: number }>;
export type TextField = keyof typeof TEXT_TARGETS;

/** La note s'ajoute après le texte en place, qui n'est jamais remplacé. */
export const appendText = (current: string, added: string) => (current.trim() ? `${current.trimEnd()}\n\n${added}` : added);
