// Lecture d'une source de suivi (V656), jumelle de ShipmentTracker (API Java sur site). Aucune dépendance Deno : testée par Vitest.
export type Job = {
  id: string; lease: string; provider: string; protocol: string; reference_type: string; reference: string; external_id: string | null; base_url: string; token_url: string | null;
  key_header: string; secret_header: string | null; api_key: string; api_secret: string | null;
};
export type Answer = { outcome: string; external_id?: string; message?: string; payload?: unknown };
type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const MAX_PAGES = 20;
const failure = (outcome: string, message: string, external_id?: string): Answer => ({ outcome, message, ...(external_id ? { external_id } : {}) });

function refusal(status: number, id?: string): Answer {
  switch (status) {
    case 401: return failure("refused", "Clé refusée par la source", id);
    case 402: return failure("no_credit", "Crédit épuisé chez le prestataire", id);
    // Clé acceptée mais expédition d'un autre client : les autres dossiers de la société continuent.
    case 403: return failure("not_found", "La source refuse l'accès à cette référence", id);
    case 404: return failure("not_found", "Référence inconnue de la source", id);
    case 429: return failure("error", "Trop de demandes, nouvel essai plus tard", id);
    default: return failure("error", `Réponse ${status} de la source`, id);
  }
}

// Aucune redirection : les en-têtes portent la clé de la société, elle ne part que vers l'adresse de référence.
const init = (job: Job, extra: RequestInit = {}): RequestInit => ({
  ...extra, redirect: "manual", signal: AbortSignal.timeout(20_000),
  headers: { Accept: "application/json", [job.key_header]: job.api_key, ...(job.secret_header ? { [job.secret_header]: job.api_secret ?? "" } : {}), ...(extra.headers as Record<string, string> ?? {}) },
});

/** Track & Trace DCSA 2.2 : une liste d'événements, paginée par un curseur donné dans l'en-tête Next-Page. */
async function dcsa(job: Job, get: Fetch): Promise<Answer> {
  let headers: Record<string, string> = {};
  if (job.token_url) {
    const body = new URLSearchParams({ grant_type: "client_credentials", client_id: job.api_key, client_secret: job.api_secret ?? "" }).toString();
    const t = await get(job.token_url, init(job, { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded" } }));
    if (t.status === 400) return failure("refused", "Clé refusée par la source");
    if (t.status !== 200) return refusal(t.status);
    headers = { Authorization: `Bearer ${(await t.json()).access_token}` };
  }
  // Maersk numérote ses connaissements sans le préfixe de la compagnie, que le document papier affiche.
  const reference = job.provider === "maersk" && /^MAEU[A-Z0-9]{9}$/.test(job.reference) ? job.reference.slice(4) : job.reference;
  const url = `${job.base_url}?${job.reference_type === "container" ? "equipmentReference" : "transportDocumentReference"}=${encodeURIComponent(reference)}&limit=100`;
  const events: unknown[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const r: Response = await get(cursor ? `${url}&cursor=${cursor}` : url, init(job, { headers }));
    if (r.status === 204) break;
    if (r.status !== 200) return refusal(r.status);
    const body: unknown = await r.json();
    const list = Array.isArray(body) ? body : (body as { events?: unknown }).events;
    if (!Array.isArray(list)) return failure("error", "Réponse illisible");
    events.push(...list);
    const next: string | undefined = /[?&]cursor=([^&>\s"]+)/.exec(r.headers.get("Next-Page") ?? "")?.[1];
    if (!next || next === cursor) break;
    cursor = next;
    // Une liste tronquée effacerait des étapes connues : mieux vaut ne rien enregistrer.
    if (page === MAX_PAGES - 1) return failure("error", "Réponse trop longue");
  }
  return events.length === 0 ? failure("not_found", "Référence inconnue de la source") : { outcome: "ok", payload: { events } };
}

/** ShipsGo v2 : une inscription (un crédit) au premier passage, puis des lectures gratuites. */
async function shipsgo(job: Job, get: Fetch): Promise<Answer> {
  let id = job.external_id;
  if (!id) {
    const body = JSON.stringify({ reference: `QERP-${job.id}`, [job.reference_type === "container" ? "container_number" : "booking_number"]: job.reference });
    const r = await get(job.base_url, init(job, { method: "POST", body, headers: { "Content-Type": "application/json" } }));
    if (r.status === 422) return failure("not_found", "Référence refusée par le prestataire");
    // 409 : déjà inscrit, la réponse donne l'inscription existante et rien n'est facturé.
    if (r.status !== 200 && r.status !== 409) return refusal(r.status);
    const created = (await r.json())?.shipment?.id;
    if (created == null) return failure("error", "Réponse illisible");
    id = String(created);
  }
  const r = await get(`${job.base_url}/${encodeURIComponent(id)}`, init(job));
  if (r.status !== 200) return refusal(r.status, id);
  const payload = await r.json();
  if (payload?.shipment?.status === "UNTRACKED") return failure("not_found", "Référence inconnue de la source", id);
  return { outcome: "ok", external_id: id, payload };
}

export async function readSource(job: Job, get: Fetch = fetch): Promise<Answer> {
  try {
    return job.protocol === "shipsgo" ? await shipsgo(job, get) : await dcsa(job, get);
  } catch (e) {
    return failure("error", e instanceof SyntaxError ? "Réponse illisible" : "Source injoignable");
  }
}
