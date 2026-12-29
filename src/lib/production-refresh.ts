import type { QueryClient } from "@tanstack/react-query";
import { LIST_DELAY_MS, LIST_JITTER_MS, REPORT_DELAY_MS } from "@/lib/maintenance-refresh";

/**
 * Un collègue a changé un ordre, un en-cours ou une fiche technique. Même regroupement que la Maintenance : une relecture des
 * ordres et des listes pour les gestes rapprochés, décalée par poste ; le tableau de bord au plus une fois par minute.
 * Les fiches techniques ouvertes et les référentiels ne sont pas relus : une saisie en cours reste intacte.
 */
const waiting = new WeakMap<QueryClient, { lists?: ReturnType<typeof setTimeout>; reports?: ReturnType<typeof setTimeout> }>();
const LISTS = new Set<unknown>(["list", "routings", "versions"]);

/** Clés : ["production", société, domaine, lecture…]. */
export function productionRefreshKind(key: readonly unknown[]): "lists" | "reports" | null {
  if (key[2] === "dashboard") return "reports";
  if (key[2] === "orders") return key[3] === "context" ? null : "lists";
  return LISTS.has(key[2]) && (key[2] === "list" || key[3] === "list") ? "lists" : null;
}

export function refreshProduction(client: QueryClient) {
  const timers = waiting.get(client) ?? {};
  waiting.set(client, timers);
  const again = (kind: "lists" | "reports", delay: number) => {
    timers[kind] ??= setTimeout(() => {
      timers[kind] = undefined;
      void client.invalidateQueries({ queryKey: ["production"], predicate: query => productionRefreshKind(query.queryKey) === kind });
    }, delay);
  };
  again("lists", LIST_DELAY_MS + Math.random() * LIST_JITTER_MS);
  again("reports", REPORT_DELAY_MS);
}
