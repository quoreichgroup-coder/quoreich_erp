const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Recherche sans accent ni casse : chaque mot saisi doit se trouver dans l'une des valeurs. */
export function matchesText(query: string, values: (string | null | undefined)[]): boolean {
  const words = norm(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = norm(values.filter(Boolean).join(" "));
  return words.every((word) => text.includes(word));
}
