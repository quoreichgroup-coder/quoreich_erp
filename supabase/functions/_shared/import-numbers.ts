export type ImportNumberFormat = "fr" | "en";

const canonical = /^[+-]?[0-9]+(?:\.[0-9]+)?$/;
const french = /^[+-]?(?:[0-9]+|[0-9]{1,3}(?:[ \u00a0\u202f][0-9]{3})+)(?:,[0-9]+)?$/;
const english = /^[+-]?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)(?:\.[0-9]+)?$/;
const maxSafeCoefficient = BigInt(Number.MAX_SAFE_INTEGER);

function safeNumberText(value: number): string {
  if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) {
    throw new Error("Nombre numérique non représentable exactement, utilisez une chaîne décimale");
  }

  const [coefficient, exponent] = String(Math.abs(value)).split("e");
  const [whole, fraction = ""] = coefficient.split(".");
  const digits = whole + fraction;
  if (BigInt(digits) > maxSafeCoefficient) {
    throw new Error("Nombre numérique non représentable exactement, utilisez une chaîne décimale");
  }

  const point = whole.length + Number(exponent ?? 0);
  const unsigned = point <= 0 ? "0." + "0".repeat(-point) + digits
    : point >= digits.length ? digits.padEnd(point, "0")
    : digits.slice(0, point) + "." + digits.slice(point);
  return value < 0 ? "-" + unsigned : unsigned;
}

/**
 * Normalizes a declared file format, or accepts only ungrouped canonical
 * decimals when API callers omit the format. Strings never pass through Number.
 */
export function normalizeImportDecimal(
  value: unknown,
  format: ImportNumberFormat | undefined,
  options: { optional?: boolean } = {},
): string | null {
  if (typeof value === "number") return safeNumberText(value);

  const trimmed = typeof value === "string" ? value.trim() : value;
  if (trimmed == null || trimmed === "") {
    if (options.optional) return null;
    throw new Error("Nombre requis");
  }

  const pattern = format === "fr" ? french : format === "en" ? english : canonical;
  if (typeof trimmed !== "string" || !pattern.test(trimmed)) {
    throw new Error("Format de nombre invalide");
  }

  const decimal = format === "fr" ? trimmed.replace(/[ \u00a0\u202f]/g, "").replace(",", ".")
    : format === "en" ? trimmed.replace(/,/g, "")
    : trimmed;
  const [whole, fraction] = decimal.replace(/^[+-]/, "").split(".");
  const integer = whole.replace(/^0+(?=[0-9])/, "");
  const negative = decimal.startsWith("-") && /[1-9]/.test(integer + (fraction ?? ""));
  return (negative ? "-" : "") + integer + (fraction === undefined ? "" : "." + fraction);
}
