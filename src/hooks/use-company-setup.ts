import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiGet, apiPost, apiPut, isApiEnabled } from "@/api/client";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { companyIdentityKey, loadCompanyIdentity } from "@/lib/company-identity";

export type CompanySetupStep = 1 | 2 | 3 | 4;
export type CompanySetup = {
  tenant_id: string;
  is_admin: boolean;
  status: "in_progress" | "complete";
  step: CompanySetupStep;
  version: 1;
  company: {
    name: string;
    legal_name: string | null;
    address: string | null;
    phone: string | null;
    email: string | null;
    rccm: string | null;
    tax_id: string | null;
    bank_details: string | null;
    currency: string;
  };
  regional: {
    language: string;
    locale: string;
    timezone: string | null;
    languages: string[];
  };
};

// The migration adds these RPCs before the generated Supabase client is refreshed.
const setupDb = supabase as unknown as {
  rpc: (name: string, values?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};
const source = () => isApiEnabled() ? "api" : "supabase";
const setupKey = (tenantId: string | undefined) => ["company-setup", tenantId, source()] as const;

async function setupRpc(name: string, values?: Record<string, unknown>): Promise<CompanySetup> {
  const { data, error } = values === undefined ? await setupDb.rpc(name) : await setupDb.rpc(name, values);
  if (error) throw error;
  if (!data) throw new Error("Company setup is unavailable");
  return data as CompanySetup;
}

export function fetchCompanySetup(): Promise<CompanySetup> {
  return isApiEnabled()
    ? apiGet<CompanySetup>("/api/v1/company/setup")
    : setupRpc("company_setup_state");
}

export function useCompanySetup() {
  const tenant = useTenantId();
  const tenantId = tenant.data;
  const setup = useQuery({
    queryKey: setupKey(tenantId),
    queryFn: fetchCompanySetup,
    enabled: Boolean(tenantId),
    retry: false,
  });
  return {
    ...setup,
    isPending: Boolean(tenant.isPending) || (Boolean(tenantId) && setup.isPending && !tenant.isError),
    isError: tenant.isError || setup.isError,
    isSuccess: !tenant.isError && setup.isSuccess,
    error: tenant.error ?? setup.error,
    refetch: async () => {
      // A disabled setup query cannot repair a failed tenant lookup. Resolve that first;
      // the tenant-scoped setup query then starts automatically with the recovered key.
      if (tenant.isError || !tenantId) { await tenant.refetch(); return; }
      await setup.refetch();
    },
  };
}

export function useSaveCompanySetupStep() {
  const client = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: ({ step, values }: { step: CompanySetupStep; values: Record<string, unknown> }): Promise<CompanySetup> =>
      isApiEnabled()
        ? apiPut<CompanySetup>(`/api/v1/company/setup/steps/${step}`, values)
        : setupRpc("save_company_setup_step", { _step: step, _values: values }),
    onSuccess: (saved, { step }) => {
      client.setQueryData(setupKey(saved.tenant_id), saved);
      // L'étape 2 écrit l'identité et le logo : l'en-tête imprimé et l'assistant les relisent.
      if (step === 2) void client.invalidateQueries({ queryKey: ["company-identity"] });
    },
  });
}

/** Logo déjà enregistré (V331), pour l'afficher quand l'assistant revient à l'étape 2 ; `null` si absent ou illisible. */
export function useSavedCompanyLogo(tenantId: string | undefined): string | null {
  const identity = useQuery({
    queryKey: companyIdentityKey(tenantId),
    queryFn: () => loadCompanyIdentity(tenantId!),
    enabled: Boolean(tenantId),
    retry: false,
  });
  return identity.data?.logo ?? null;
}

export function useCompleteCompanySetup() {
  const client = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: (): Promise<CompanySetup> => isApiEnabled()
      ? apiPost<CompanySetup>("/api/v1/company/setup/complete", {})
      : setupRpc("finish_company_setup"),
    onSuccess: async (saved) => {
      client.setQueryData(setupKey(saved.tenant_id), saved);
      await Promise.all(["profile", "tenant-info", "base-currency", "language-context"].map((key) =>
        client.invalidateQueries({ queryKey: [key] }),
      ));
    },
  });
}
