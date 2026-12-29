import type { QueryClient } from "@tanstack/react-query";
import { LIST_DELAY_MS, LIST_JITTER_MS, REPORT_DELAY_MS } from "@/lib/maintenance-refresh";

/**
 * Un collègue a changé un arrêt, un constat ou un quart. Même regroupement que la Maintenance : une relecture des listes pour
 * les gestes rapprochés, décalée par poste ; le calcul du rapport au plus une fois par minute.
 */
const REPORTS = new Set<unknown>(["report", "contributions", "official-preview"]);
const waiting = new WeakMap<QueryClient, { lists?: ReturnType<typeof setTimeout>; reports?: ReturnType<typeof setTimeout> }>();

export function refreshDowntime(client: QueryClient) {
  const timers = waiting.get(client) ?? {};
  waiting.set(client, timers);
  const again = (kind: "lists" | "reports", delay: number) => {
    timers[kind] ??= setTimeout(() => {
      timers[kind] = undefined;
      void client.invalidateQueries({ queryKey: ["downtime-stops"], predicate: (query) => REPORTS.has(query.queryKey[2]) === (kind === "reports") });
    }, delay);
  };
  again("lists", LIST_DELAY_MS + Math.random() * LIST_JITTER_MS);
  again("reports", REPORT_DELAY_MS);
}
