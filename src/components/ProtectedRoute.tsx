import { Suspense, lazy } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { ModuleAccessGate } from "@/components/ModuleAccessGate";
import { CompanySetupGate } from "@/components/CompanySetupGate";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { ApiHttpError, apiGet, isApiEnabled } from "@/api/client";
import type { MfaStatus } from "@/lib/mfa";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

// Chargé à la demande : écran rare, hors du premier chargement.
const MfaScreen = lazy(() => import("@/components/MfaScreen"));
const ProvisionalPasswordScreen = lazy(() => import("@/components/ProvisionalPasswordScreen"));

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading, recovery, mustChangePassword, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useTranslation();

  const profileQuery = useQuery({
    queryKey: ["profile", user?.id],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<{ tenant_id: string | null; mfa?: MfaStatus | null } | null>("/api/v1/me");
      const [{ data, error }, mfa] = await Promise.all([
        supabase.from("profiles").select("tenant_id").eq("id", user!.id).single(),
        supabase.rpc("mfa_status" as never),
      ]);
      // PGRST202 : base pas encore à jour. Le serveur décide de toute façon ; l'écran ne fait que guider.
      if (error || (mfa.error && mfa.error.code !== "PGRST202")) throw error ?? mfa.error;
      return { ...data, mfa: mfa.data as MfaStatus | null };
    },
    enabled: !!user && !recovery && !mustChangePassword,
    retry: false,
  });
  const { data: profile, isLoading: profileLoading } = profileQuery;
  const expired = profileQuery.error instanceof ApiHttpError && profileQuery.error.status === 401;

  // Le serveur ne reconnaît plus la session : l'effacer ici aussi, sinon l'écran de connexion la croirait valable.
  const reconnect = async () => {
    await signOut("local");
    navigate("/login", { replace: true, state: { from: `${location.pathname}${location.search}` } });
  };

  if (loading || (user && profileLoading)) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
          <span className="text-sm text-muted-foreground">{t("workspace.checkingSetup")}</span>
        </div>
      </div>
    );
  }

  if (!user) {
    // La page demandée est rouverte après la connexion.
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  }
  if (recovery) return <Navigate to="/reset-password" replace />;
  if (mustChangePassword) return <Suspense fallback={null}><ProvisionalPasswordScreen /></Suspense>;
  if (!profileQuery.isSuccess || !profile) return <main className="mx-auto max-w-xl space-y-3 p-6">
    <p role="alert">{t(expired ? "workspace.sessionExpired" : "workspace.setupError")}</p>
    {expired ? <Button onClick={reconnect}>{t("workspace.reconnect")}</Button>
      : <Button variant="outline" onClick={() => void profileQuery.refetch()}>{t("actions.retry")}</Button>}
  </main>;

  // Second facteur dû : aucune page n'est montée, et le serveur ne rend rien (V701).
  if (profile.mfa?.blocked || (profile.mfa?.enabled && profile.mfa.required && !profile.mfa.enrolled))
    return <Suspense fallback={null}><MfaScreen status={profile.mfa} /></Suspense>;

  // Redirect to onboarding if no tenant assigned
  if (!profileLoading && profile && !profile.tenant_id && location.pathname !== "/onboarding") {
    return <Navigate to="/onboarding" replace />;
  }

  if (location.pathname === "/onboarding") return <>{children}</>;
  return <CompanySetupGate><ModuleAccessGate>{children}</ModuleAccessGate></CompanySetupGate>;
}
