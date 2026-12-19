import { useAuth } from "@/contexts/AuthContext";
import { Link, Navigate, useLocation } from "react-router-dom";
import { ModuleAccessGate } from "@/components/ModuleAccessGate";
import { CompanySetupGate } from "@/components/CompanySetupGate";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { ApiHttpError, apiGet, isApiEnabled } from "@/api/client";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const location = useLocation();
  const { t } = useTranslation();

  const profileQuery = useQuery({
    queryKey: ["profile", user?.id],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<{ tenant_id: string | null } | null>("/api/v1/me");
      const { data, error } = await supabase.from("profiles").select("tenant_id").eq("id", user!.id).single();
      if (error) throw error;
      return data;
    },
    enabled: !!user,
    retry: false,
  });
  const { data: profile, isLoading: profileLoading } = profileQuery;
  const expired = profileQuery.error instanceof ApiHttpError && profileQuery.error.status === 401;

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
    return <Navigate to="/login" replace />;
  }
  if (!profileQuery.isSuccess || !profile) return <main className="mx-auto max-w-xl space-y-3 p-6">
    <p role="alert">{t(expired ? "workspace.sessionExpired" : "workspace.setupError")}</p>
    {expired ? <Button asChild><Link to="/login">{t("workspace.reconnect")}</Link></Button>
      : <Button variant="outline" onClick={() => void profileQuery.refetch()}>{t("actions.retry")}</Button>}
  </main>;

  // Redirect to onboarding if no tenant assigned
  if (!profileLoading && profile && !profile.tenant_id && location.pathname !== "/onboarding") {
    return <Navigate to="/onboarding" replace />;
  }

  if (location.pathname === "/onboarding") return <>{children}</>;
  return <CompanySetupGate><ModuleAccessGate>{children}</ModuleAccessGate></CompanySetupGate>;
}
