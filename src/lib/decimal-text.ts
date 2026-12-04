function parseDecimal(text: string) {
  const match = /^([+-]?)([0-9]+)(?:\.([0-9]+))?$/.exec(text);
  if (!match) return null;
  const [, sign, integer, fraction = ""] = match;
  return { units: BigInt(sign + integer + fraction), scale: fraction.length };
}

function decimalText(units: bigint, inputScale: number, scale = inputScale) {
  const magnitude = units < 0n ? -units : units;
  const shift = inputScale - scale;
  let rounded: bigint;
  if (shift > 0) {
    const divisor = 10n ** BigInt(shift);
    rounded = (magnitude + divisor / 2n) / divisor;
  } else {
    rounded = magnitude * 10n ** BigInt(-shift);
  }
  const sign = rounded > 0n && units < 0n ? "-" : "";
  const digits = rounded.toString().padStart(scale + 1, "0");
  return scale ? `${sign}${digits.slice(0, -scale)}.${digits.slice(-scale)}` : sign + digits;
}

/** Multiply decimal text exactly, optionally rounding once (half away from zero). */
export function multiplyDecimalText(left: string, right: string, scale?: number, ...factors: string[]): string {
  let units = 1n;
  let inputScale = 0;
  for (const value of [left, right, ...factors]) {
    const parsed = parseDecimal(value);
    if (!parsed) return "";
    units *= parsed.units;
    inputScale += parsed.scale;
  }
  return decimalText(units, inputScale, scale);
}

/** Add decimal amounts at their original scales, then apply PostgreSQL numeric ROUND. */
export function sumDecimalText(values: string[], scale: number): string {
  let units = 0n;
  let inputScale = scale;
  for (const value of values) {
    const parsed = parseDecimal(value);
    if (!parsed) return "";
    const commonScale = Math.max(inputScale, parsed.scale);
    units = units * 10n ** BigInt(commonScale - inputScale)
      + parsed.units * 10n ** BigInt(commonScale - parsed.scale);
    inputScale = commonScale;
  }
  return decimalText(units, inputScale, scale);
}

/** Expand the exponent of a number's shortest JSON representation. */
export function numberDecimalText(value: number): string {
  const [coefficient, exponent] = String(value).split("e");
  if (exponent === undefined) return coefficient;
  const sign = coefficient.startsWith("-") ? "-" : "";
  const [integer, fraction = ""] = coefficient.slice(sign.length).split(".");
  const digits = integer + fraction;
  const point = integer.length + Number(exponent);
  if (point <= 0) return `${sign}0.${"0".repeat(-point)}${digits}`;
  if (point >= digits.length) return sign + digits.padEnd(point, "0");
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
}

export function storedDecimal(exact: string | null | undefined, legacy: string | number | null | undefined) {
  return exact ?? (legacy == null ? null : String(legacy));
}
