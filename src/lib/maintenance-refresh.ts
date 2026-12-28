import type { QueryClient } from "@tanstack/react-query";

/**
 * Rafraîchissement de la Maintenance quand un collègue modifie un ordre, un avis ou une alerte.
 *
 * Sans regroupement, chaque écriture de la société faisait relire à tous les postes connectés toutes les lectures
 * ouvertes, référentiel et rapports compris : la charge grandissait avec le carré du nombre d'utilisateurs.
 * - Listes et fiches : une seule relecture pour toutes les écritures rapprochées, avec un décalage propre à chaque poste.
 * - Indicateurs et rapports : au plus une relecture par minute.
 * - Référentiel (équipements, articles, réglages) : ces tables ne le changent pas, il n'est pas relu.
 * Les écritures de l'utilisateur lui-même rafraîchissent toujours son écran aussitôt (use-maintenance).
 */
export const LIST_DELAY_MS = 1_500;
export const LIST_JITTER_MS = 1_500;
export const REPORT_DELAY_MS = 60_000;

const REPORTS = new Set(["read_kpis", "read_work_kpis", "read_trends", "read_reliability", "read_costs", "read_equipment_costs", "read_simulation"]);
const isReport = (key: readonly unknown[]) => REPORTS.has(String(key[2]));

const waiting = new WeakMap<QueryClient, { lists?: ReturnType<typeof setTimeout>; reports?: ReturnType<typeof setTimeout> }>();

export function refreshMaintenance(client: QueryClient) {
  const timers = waiting.get(client) ?? {};
  waiting.set(client, timers);
  timers.lists ??= setTimeout(() => {
    timers.lists = undefined;
    void client.invalidateQueries({ queryKey: ["maintenance"], predicate: (q) => q.queryKey[2] !== "setup" && !isReport(q.queryKey) });
  }, LIST_DELAY_MS + Math.random() * LIST_JITTER_MS);
  timers.reports ??= setTimeout(() => {
    timers.reports = undefined;
    void client.invalidateQueries({ queryKey: ["maintenance"], predicate: (q) => isReport(q.queryKey) });
  }, REPORT_DELAY_MS);
}
