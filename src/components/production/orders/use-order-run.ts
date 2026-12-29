import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { productionKeys } from "@/api/production";
import { productionOrderWrite } from "@/api/production-order-write";
import { clearDialogError, notifyDone, notifyRefused } from "@/lib/maintenance-feedback";
import type { ProductionOrder } from "@/lib/production-orders";

/** Écriture d'un ordre : le refus de la base reste dans la fenêtre ouverte et sur la fiche ; la réponse est rendue. */
export function useOrderRun(tenant: string) {
  const client = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function run(action: string, data: Record<string, unknown>, done?: string) {
    setPending(true); setError(""); clearDialogError();
    try {
      const result = await productionOrderWrite<ProductionOrder>(tenant, action, data);
      notifyDone(done, { order: { number: result.number } });
      for (const key of ["stock-movements", "items"]) void client.invalidateQueries({ queryKey: [key] });
      await client.invalidateQueries({ queryKey: [...productionKeys.scope(tenant), "orders"] });
      return result;
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : String(failure);
      setError(message); notifyRefused(message);
      return null;
    } finally { setPending(false); }
  }
  return { run, pending, error };
}
