import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { apiPost, isApiEnabled } from "@/api/client";
import { supabase } from "@/integrations/supabase/client";

export interface LandedCostInput {
  supplier_id: string;
  lines: { item_id: string | null; description: string; quantity: number; unit_cost: number }[];
  currency: string | null;
  exchange_rate: number | null;
  date: string;
  transport_mode: string | null;
  incoterm: string | null;
}

export interface LandedCost {
  base_currency: string; currency: string; rate: number | null; transport_mode: string | null; incoterm: string | null; country: string | null; supply_type: string;
  goods_value?: number; cif_value?: number; landed_value?: number; expensed_value?: number; recoverable_tax?: number;
  costs: { code: string; label: string; source: "rule" | "tariff"; rate: number | null; tec: number | null; amount: number; included: boolean; capitalize: boolean; is_validated: boolean | null }[];
  lines: { n: number; label: string; quantity: number; goods_value: number; costs: number; landed_value: number; unit_cost: number; landed_unit_cost: number }[];
  gaps: { code: string; detail: string | null }[];
  complete: boolean;
}

/** Coût rendu estimé (V623), calculé par la base ; la frappe est regroupée pour ne pas l'interroger à chaque touche. */
export function useLandedCost(input: LandedCostInput, enabled: boolean) {
  const wanted = JSON.stringify(input);
  const [key, setKey] = useState(wanted);
  useEffect(() => { const timer = setTimeout(() => setKey(wanted), 400); return () => clearTimeout(timer); }, [wanted]);
  const query = useQuery({
    // Jamais une saisie déjà dépassée : sans fournisseur au moment de la frappe, la base refuserait.
    queryKey: ["landed-cost-estimate", key], enabled: enabled && key === wanted, retry: false, placeholderData: keepPreviousData,
    queryFn: async (): Promise<LandedCost> => {
      const body: LandedCostInput = JSON.parse(key);
      if (isApiEnabled()) return apiPost<LandedCost>("/api/v1/procurement/landed-cost-estimate", body);
      const { data, error } = await (supabase as any).rpc("landed_cost_estimate", {
        _supplier: body.supplier_id, _lines: body.lines, _currency: body.currency, _rate: body.exchange_rate, _date: body.date, _transport_mode: body.transport_mode, _incoterm: body.incoterm,
      });
      if (error) throw error;
      return data;
    },
  });
  // Le chiffre affiché ne correspond pas encore à la saisie : l'écran le dit au lieu de le laisser passer pour à jour.
  return { ...query, stale: key !== wanted || query.isPlaceholderData };
}
