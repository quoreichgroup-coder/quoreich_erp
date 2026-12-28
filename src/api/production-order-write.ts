import { productionOrderRequest } from "@/api/production";
import { RequestIds, requestKey } from "@/lib/maintenance-audit";

const orderRequestIds = new RequestIds();
/**
 * Écriture d'un ordre : la même saisie garde son request_id jusqu'à sa réussite. Un double clic ou un nouvel essai après
 * une coupure réseau rend donc la réponse déjà enregistrée, au lieu de refaire une sortie, un pointage ou une entrée.
 */
export async function productionOrderWrite<T>(tenant: string, action: string, data: Record<string, unknown>): Promise<T> {
  const key = requestKey(action, { ...data, expected_tenant: tenant });
  const reply = await productionOrderRequest<T>(tenant, action, { ...data, request_id: orderRequestIds.idFor(key) });
  orderRequestIds.done(key);
  return reply;
}
