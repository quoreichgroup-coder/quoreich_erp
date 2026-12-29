/**
 * Calculatrice indicative de Smart Notes. Analyseur borné écrit à la main : aucun `eval`, aucune fonction, aucun nom.
 *
 * - Les calculs intermédiaires sont EXACTS (fractions d'entiers) ; seul le résultat final est arrondi, à 10 décimales,
 *   au plus proche et loin de zéro à égalité, et l'écran le signale (`rounded`).
 * - Une saisie qui peut se lire de deux façons est refusée : « 14.500 » en français, « 200 + 10 % ».
 * - La forme normalisée (« 12*14500 », point décimal) ne dépend pas de la langue : c'est elle qui est conservée.
 */
import { formatDecimalText, getFormatLocale, separators } from "@/lib/locale-format";

export const CALC_ERRORS = ["empty", "invalid", "too_long", "too_deep", "too_large", "division_by_zero", "ambiguous_number", "ambiguous_percent", "next_day_required"] as const;
export type CalcErrorCode = (typeof CALC_ERRORS)[number];
export class CalcError extends Error {
  constructor(readonly code: CalcErrorCode) { super(code); }
}

/** Texte saisi : assez pour relire l'affichage (espaces compris) de toute forme normalisée admise. */
export const EXPRESSION_MAX = 1000;
/** Forme normalisée : même limite que la base (V571). */
const CANONICAL_MAX = 500;
const DEPTH_MAX = 20;
const INTEGER_DIGITS_MAX = 40;
export const RESULT_DECIMALS = 10;

export interface CalcValue { value: string; rounded: boolean }

const OPERATORS: Record<string, string> = { "+": "+", "-": "-", "−": "-", "–": "-", "*": "*", "×": "*", "x": "*", "X": "*", "·": "*", "/": "/", "÷": "/", "(": "(", ")": ")", "%": "%" };

/** Saisie dans la langue de l'utilisateur → forme normalisée. */
export function normalizeExpression(text: string, locale: string = getFormatLocale()): string {
  if (!text.trim()) throw new CalcError("empty");
  if (text.length > EXPRESSION_MAX) throw new CalcError("too_long");
  // Cellules collées ou lignes différentes : deux nombres, jamais un séparateur de milliers.
  if (/\d\s*[\t\n\v\f\r]\s*\d/.test(text)) throw new CalcError("invalid");
  const comma = separators(locale).decimal === ",";
  const number = comma ? /^(\d{1,3}(?: \d{3})+(?!\d)|\d+)(?:[.,](\d+))?/ : /^(\d{1,3}(?:[, ]\d{3})+(?!\d)|\d+)(?:\.(\d+))?/;
  let rest = text.replace(/\s/g, " ");
  let out = "";
  while ((rest = rest.trimStart())) {
    const match = number.exec(rest);
    if (match) {
      // « 14.500 » : quatorze et demi, ou quatorze mille cinq cents ?
      if (comma && /^[1-9]\d{0,2}(?:\.\d{3})+(?![\d,])/.test(rest)) throw new CalcError("ambiguous_number");
      if (/^[.,\d]/.test(rest.slice(match[0].length)) || /[\d.%)]$/.test(out)) throw new CalcError("invalid");
      out += match[1].replace(/[, ]/g, "").replace(/^0+(?=\d)/, "") + (match[2] ? `.${match[2]}` : "");
      rest = rest.slice(match[0].length);
    } else {
      const operator = OPERATORS[rest[0]];
      if (!operator) throw new CalcError("invalid");
      out += operator;
      rest = rest.slice(1);
    }
  }
  if (out.length > CANONICAL_MAX) throw new CalcError("too_long");
  return out;
}

/** Un seul nombre, éventuellement négatif, normalisé et utilisable tel quel dans une expression. */
export function normalizeNumber(text: string, locale: string = getFormatLocale()): string {
  const value = normalizeExpression(text, locale);
  if (!/^-?\d+(\.\d+)?$/.test(value)) throw new CalcError("invalid");
  return value.startsWith("-") ? `(${value})` : value;
}

/** Touches du clavier affiché, quatre par ligne. */
export const keypad = (locale: string) => [..."()%÷789×456−123+0", separators(locale).decimal];

interface Fraction { n: bigint; d: bigint }
/** `percent` : ce n'est qu'un pourcentage (« 10 % », « (10 %) »), sans rien à quoi l'appliquer. */
interface Term { value: Fraction; percent: boolean }

/** Évalue une forme normalisée. */
export function evaluate(expression: string): CalcValue {
  if (!expression) throw new CalcError("empty");
  if (expression.length > CANONICAL_MAX) throw new CalcError("too_long");
  let at = 0;
  let depth = 0;

  const primary = (): Term => {
    if (++depth > DEPTH_MAX) throw new CalcError("too_deep");
    let value: Fraction;
    let percent = false;
    const sign = expression[at];
    if (sign === "-" || sign === "+") {
      at += 1;
      ({ value, percent } = primary());
      if (sign === "-") value = { n: -value.n, d: value.d };
    } else if (sign === "(") {
      at += 1;
      ({ value, percent } = sum());
      if (expression[at] !== ")") throw new CalcError("invalid");
      at += 1;
    } else {
      const match = /^(\d+)(?:\.(\d+))?/.exec(expression.slice(at));
      if (!match) throw new CalcError("invalid");
      at += match[0].length;
      value = { n: BigInt(match[1] + (match[2] ?? "")), d: 10n ** BigInt(match[2]?.length ?? 0) };
    }
    if (expression[at] === "%") { at += 1; value = { n: value.n, d: value.d * 100n }; percent = true; }
    depth -= 1;
    return { value, percent };
  };

  const product = (): Term => {
    let { value, percent } = primary();
    while (expression[at] === "*" || expression[at] === "/") {
      const operator = expression[at++];
      const { value: right } = primary();
      percent = false;
      if (operator === "*") value = { n: value.n * right.n, d: value.d * right.d };
      else if (right.n === 0n) throw new CalcError("division_by_zero");
      else value = right.n < 0n ? { n: -value.n * right.d, d: value.d * -right.n } : { n: value.n * right.d, d: value.d * right.n };
    }
    return { value, percent };
  };

  const sum = (): Term => {
    let { value, percent } = product();
    while (expression[at] === "+" || expression[at] === "-") {
      const operator = expression[at++];
      const right = product();
      // « 200 + 10 % » : 200,1 ou 220 ? On demande d'écrire « 200 × 110 % » ou « 200 + 200 × 10 % ».
      if (right.percent && !percent) throw new CalcError("ambiguous_percent");
      percent = right.percent;
      const n = right.value.n * value.d;
      value = { n: value.n * right.value.d + (operator === "+" ? n : -n), d: value.d * right.value.d };
    }
    return { value, percent };
  };

  const { n, d } = sum().value;
  if (at !== expression.length) throw new CalcError("invalid");
  const scaled = (n < 0n ? -n : n) * 10n ** BigInt(RESULT_DECIMALS);
  const units = (scaled * 2n + d) / (d * 2n);
  const digits = units.toString().padStart(RESULT_DECIMALS + 1, "0");
  const integer = digits.slice(0, -RESULT_DECIMALS);
  if (integer.length > INTEGER_DIGITS_MAX) throw new CalcError("too_large");
  const fraction = digits.slice(-RESULT_DECIMALS).replace(/0+$/, "");
  return { value: `${n < 0n && units > 0n ? "-" : ""}${integer}${fraction && `.${fraction}`}`, rounded: scaled % d !== 0n };
}

/** Forme normalisée → affichage dans la langue de l'utilisateur, relisible par `normalizeExpression`. */
export function formatExpression(expression: string, locale: string = getFormatLocale()): string {
  return expression.replace(/\d+(?:\.\d+)?|[-+*/%]/g, (token, index: number) => {
    if (/\d/.test(token)) return formatDecimalText(token, locale);
    if (token === "%") return " %";
    const unary = index === 0 || /[-+*/(]/.test(expression[index - 1]);
    const sign = { "+": "+", "-": "−", "*": "×", "/": "÷" }[token];
    return unary ? sign! : ` ${sign} `;
  });
}

/** « = 0,25 », ou « ≈ 0,6666666667 » quand le résultat a été arrondi. */
export const formatResult = (result: CalcValue, locale: string = getFormatLocale()) => `${result.rounded ? "≈" : "="} ${formatDecimalText(result.value, locale)}`;

/** Texte à coller dans un champ de saisie : séparateur décimal de la langue, sans séparateur de milliers. */
export const plainResult = (value: string, locale: string = getFormatLocale()) => value.replace(".", separators(locale).decimal);

// ------------------------------------------------------------------------------------------------ Modes guidés

export const CALC_MODES = ["standard", "commercial", "percent", "time", "conversion"] as const;
export type CalcMode = (typeof CALC_MODES)[number];

export interface CommercialInput { quantity: string; price: string; discount: string; tax: string }
/** Hors taxe, taxe et TTC. Le taux est toujours saisi ; vide = aucune remise, aucune taxe. */
export function commercialExpressions({ quantity, price, discount, tax }: CommercialInput, locale?: string) {
  const optional = (text: string) => (text.trim() ? normalizeNumber(text, locale) : null);
  const reduction = optional(discount);
  const rate = optional(tax);
  const net = `${normalizeNumber(quantity, locale)}*${normalizeNumber(price, locale)}${reduction ? `*(1-${reduction}/100)` : ""}`;
  return { net, tax: rate ? `${net}*${rate}/100` : null, total: rate ? `${net}*(1+${rate}/100)` : net };
}

export const PERCENT_KINDS = ["of", "share", "change"] as const;
export type PercentKind = (typeof PERCENT_KINDS)[number];
/** `of` : a % de b · `share` : a en % de b · `change` : évolution de a vers b, en %. */
export function percentExpression(kind: PercentKind, first: string, second: string, locale?: string): string {
  const a = normalizeNumber(first, locale);
  const b = normalizeNumber(second, locale);
  return { of: `${a}%*${b}`, share: `${a}/${b}*100`, change: `(${b}-${a})/${a}*100` }[kind];
}

/** Durée en heures entre deux heures « HH:MM ». Le passage de minuit est toujours déclaré, jamais deviné. */
export function timeExpression(start: string, end: string, nextDay: boolean): string {
  const read = (text: string) => {
    const match = /^([01]\d|2[0-3]):([0-5]\d)/.exec(text);
    if (!match) throw new CalcError(text ? "invalid" : "empty");
    return { h: Number(match[1]), m: Number(match[2]) };
  };
  const a = read(start);
  const b = read(end);
  if (!nextDay && b.h * 60 + b.m < a.h * 60 + a.m) throw new CalcError("next_day_required");
  const hours = (t: { h: number; m: number }) => (t.m ? `(${t.h}+${t.m}/60)` : `${t.h}`);
  return `${hours(b)}${nextDay ? "+24" : ""}-${hours(a)}`;
}

/** Unités à rapport fixe et exact, en multiples de la plus petite. Ni devises, ni unités d'articles : elles viennent de QERP. */
export const UNITS = {
  mass: { g: 1, kg: 1000, t: 1_000_000 },
  length: { mm: 1, cm: 10, m: 1000, km: 1_000_000 },
  volume: { mL: 1, L: 1000, m3: 1_000_000 },
  duration: { s: 1, min: 60, h: 3600, d: 86_400 },
} as const satisfies Record<string, Record<string, number>>;
export type Dimension = keyof typeof UNITS;
export const DIMENSIONS = Object.keys(UNITS) as Dimension[];

export function conversionExpression(value: string, dimension: Dimension, from: string, to: string, locale?: string): string {
  const factors: Record<string, number> = UNITS[dimension];
  if (![from, to].every((unit) => Object.keys(factors).includes(unit))) throw new CalcError("invalid");
  return `${normalizeNumber(value, locale)}*${factors[from]}/${factors[to]}`;
}

// ------------------------------------------------------------------------------------------------ Dans une note

/** Ancien résultat après le calcul : « = 1 500,25 ». Ce qui le suit (unité, commentaire) appartient à la personne. */
const OLD_RESULT = /^[=≈](?:\s*[-−–]?(?:\d{1,3}(?:[\s,]\d{3})+(?!\d)|\d+)(?:[.,]\d+)?)?/;

/**
 * Le calcul visé dans un texte : la sélection, sinon la ligne du curseur. `start` et `end` ne couvrent que le calcul et son
 * ancien « = résultat », seuls remplacés. Une sélection de plusieurs lignes est refusée.
 */
export function expressionAt(text: string, selectionStart: number, selectionEnd: number) {
  let start = selectionStart;
  let end = selectionEnd;
  if (start === end) {
    start = text.lastIndexOf("\n", start - 1) + 1;
    if (selectionStart === 0) start = 0;
    const next = text.indexOf("\n", end);
    end = next < 0 ? text.length : next;
  }
  const picked = text.slice(start, end);
  const trimmed = picked.trim();
  if (trimmed.includes("\n")) throw new CalcError("invalid");
  start += picked.length - picked.trimStart().length;
  const equals = trimmed.search(/[=≈]/);
  const length = equals < 0 ? trimmed.length : equals + OLD_RESULT.exec(trimmed.slice(equals))![0].length;
  return { start, end: start + length, source: (equals < 0 ? trimmed : trimmed.slice(0, equals)).trim() };
}
