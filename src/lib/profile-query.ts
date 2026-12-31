import { supabase } from "@/integrations/supabase/client";
import { apiGet, isApiEnabled } from "@/api/client";
import type { MfaStatus } from "@/lib/mfa";

export interface OwnProfile { tenant_id: string | null; mfa?: MfaStatus | null }

/** Société et second facteur de l'utilisateur : une seule lecture, partagée par la garde des pages et l'accueil. */
export const ownProfileQuery = (userId: string | undefined) => ({
  queryKey: ["profile", userId],
  queryFn: async (): Promise<OwnProfile | null> => {
    if (isApiEnabled()) return apiGet<OwnProfile | null>("/api/v1/me");
    const [{ data, error }, mfa] = await Promise.all([
      supabase.from("profiles").select("tenant_id").eq("id", userId!).single(),
      supabase.rpc("mfa_status" as never),
    ]);
    // PGRST202 : base pas encore à jour. Le serveur décide de toute façon ; l'écran ne fait que guider.
    if (error || (mfa.error && mfa.error.code !== "PGRST202")) throw error ?? mfa.error;
    return { ...data, mfa: mfa.data as MfaStatus | null };
  },
  retry: false as const,
});
