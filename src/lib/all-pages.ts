const PAGE = 1000;

/**
 * Lit toutes les pages d'une requête PostgREST : Supabase coupe une lecture à 1 000 lignes, sans erreur.
 * La requête doit avoir un ordre total (finir par « id »), sinon deux pages peuvent se chevaucher.
 */
export async function allPages<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}
