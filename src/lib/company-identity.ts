import { apiGet, isApiEnabled } from "@/api/client";
import { supabase } from "@/integrations/supabase/client";
import { fetchTenantId } from "@/hooks/use-tenant";
import { queryClient } from "@/lib/query-client";
import type { CompanyIdentity } from "@/lib/document-pdf";

/** Durée pendant laquelle l'identité (logo compris, jusqu'à 400 000 caractères) est réutilisée sans être relue. */
export const COMPANY_IDENTITY_STALE_MS = 5 * 60_000;

/**
 * Clé de l'identité imprimée. Elle commence par « company-identity » : l'enregistrement de l'identité
 * (`CompanyIdentityPanel`, assistant de création) invalide ce préfixe, donc la pièce suivante relit le nouveau logo.
 */
export const companyIdentityKey = (tenantId: string | undefined) => ["company-identity", tenantId, "print"] as const;

/** Lit l'identité légale de la société (V47) et son logo (V331), sur site par l'API, dans le nuage par Supabase. */
export async function loadCompanyIdentity(tenantId: string): Promise<CompanyIdentity | null> {
  if (isApiEnabled()) return await apiGet<CompanyIdentity | null>("/api/v1/company/identity");
  const { data, error } = await (supabase as any).from("tenants")
    .select("name, legal_name, address, phone, email, rccm, tax_id, tax_regime, tax_office, bank_details, logo").eq("id", tenantId).single();
  if (error) throw error;
  return (data as CompanyIdentity) ?? null;
}

/**
 * Identité pour l'en-tête imprimé, gardée en cache : une série d'impressions ne relit pas le logo à chaque pièce.
 * Une lecture refusée donne `null` (mentions « à renseigner ») sans bloquer l'impression.
 */
export async function companyIdentityForPrint(): Promise<CompanyIdentity | null> {
  try {
    const tenantId = await queryClient.fetchQuery({ queryKey: ["tenant-id"], queryFn: fetchTenantId, staleTime: Infinity });
    return await queryClient.fetchQuery({
      queryKey: companyIdentityKey(tenantId),
      queryFn: () => loadCompanyIdentity(tenantId),
      staleTime: COMPANY_IDENTITY_STALE_MS,
    });
  } catch {
    return null;
  }
}
