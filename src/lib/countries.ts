import { i18n } from "@/i18n";

/** Pays ISO 3166-1 alpha-2. Le nom vient du navigateur, dans la langue de l'utilisateur : aucune liste de noms à tenir. */
const ALL = ("AD AE AF AG AL AM AO AR AT AU AZ BA BB BD BE BF BG BH BI BJ BN BO BR BS BT BW BY BZ CA CD CF CG CH CI CL CM CN CO CR CU CV CY CZ DE DJ DK DM DO DZ EC EE EG ER ES ET FI FJ FM FR GA GB GD GE GH GM GN GQ GR GT GW GY "
  + "HK HN HR HT HU ID IE IL IN IQ IR IS IT JM JO JP KE KG KH KI KM KN KP KR KW KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MG MH MK ML MM MN MO MR MT MU MV MW MX MY MZ NA NE NG NI NL NO NP NR NZ OM PA PE PG PH PK PL PS PT PW PY QA "
  + "RO RS RU RW SA SB SC SD SE SG SI SK SL SM SN SO SR SS ST SV SY SZ TD TG TH TJ TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC VE VN VU WS XK YE ZA ZM ZW").split(" ");
/** Zone CFA en tête : les pays les plus utilisés par les sociétés de l'application. */
const FIRST = ["BF", "CI", "SN", "ML", "TG", "BJ", "NE", "GW", "CM", "GA", "CG", "TD", "CF", "GQ"];

export function countryName(code: string | null | undefined): string {
  if (!code) return "—";
  try { return new Intl.DisplayNames([i18n.language || "fr"], { type: "region" }).of(code) ?? code; } catch { return code; }
}

export interface CountryOption { code: string; label: string }
/** Les pays proposés ; une valeur déjà enregistrée hors de la liste reste visible. */
export function countryOptions(current?: string | null): { first: CountryOption[]; others: CountryOption[] } {
  const option = (code: string) => ({ code, label: `${countryName(code)} (${code})` });
  const others = [...new Set([...ALL, ...(current ? [current] : [])])].filter((c) => !FIRST.includes(c)).map(option);
  return { first: FIRST.map(option), others: others.sort((a, b) => a.label.localeCompare(b.label, i18n.language || "fr")) };
}
