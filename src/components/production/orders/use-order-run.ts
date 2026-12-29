import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { productionKeys } from "@/api/production";
import { productionOrderWrite } from "@/api/production-order-write";
import { clearDialogError, keepDialogError } from "@/lib/maintenance-feedback";
import type { ProductionOrder } from "@/lib/production-orders";

/** Au téléphone, le message s'affiche en haut : en bas, il recouvrait la barre d'actions et bloquait l'étape suivante. */
const place = () => window.matchMedia?.("(max-width: 767px)").matches ? { position: "top-center" as const } : {};

/** Écriture d'un ordre : le refus de la base reste dans la fenêtre ouverte et sur la fiche ; la réponse est rendue. */
export function useOrderRun(tenant: string) {
  const client = useQueryClient();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function run(action: string, data: Record<string, unknown>, done?: string) {
    setPending(true); setError(""); clearDialogError();
    try {
      const result = await productionOrderWrite<ProductionOrder>(tenant, action, data);
      if (done) toast.success(done, { description: result.number, ...place() });
      for (const key of ["stock-movements", "items"]) void client.invalidateQueries({ queryKey: [key] });
      await client.invalidateQueries({ queryKey: [...productionKeys.scope(tenant), "orders"] });
      return result;
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : String(failure);
      setError(message); keepDialogError(message); toast.error(message, place());
      return null;
    } finally { setPending(false); }
  }
  return { run, pending, error };
}
