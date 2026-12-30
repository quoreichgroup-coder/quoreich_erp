import { useAuth } from "@/contexts/AuthContext";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { ModuleAccessGate } from "@/components/ModuleAccessGate";
import { CompanySetupGate } from "@/components/CompanySetupGate";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { ApiHttpError, apiGet, isApiEnabled } from "@/api/client";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { AuthShell } from "@/components/AuthShell";
import { ChangePasswordForm } from "@/components/ChangePasswordForm";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading, recovery, mustChangePassword, signOut } = useAuth();
  const navigate = useNavigate();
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
  // Mot de passe provisoire (sur site) : le serveur refuse toute donnée tant qu'il n'est pas remplacé.
  if (mustChangePassword) return <AuthShell><Card>
    <CardHeader className="p-6 sm:p-8"><h1 className="text-2xl font-semibold">{t("auth:change.required_title")}</h1><CardDescription>{t("auth:change.required_description")}</CardDescription></CardHeader>
    <CardContent className="grid gap-3 px-6 pb-6 sm:px-8 sm:pb-8">
      <ChangePasswordForm provisional onDone={() => toast.success(t("password.updated"))} />
      <Button type="button" variant="ghost" className="min-h-11" onClick={() => void signOut()}>{t("workspace.signOut")}</Button>
    </CardContent>
  </Card></AuthShell>;
  if (!profileQuery.isSuccess || !profile) return <main className="mx-auto max-w-xl space-y-3 p-6">
    <p role="alert">{t(expired ? "workspace.sessionExpired" : "workspace.setupError")}</p>
    {expired ? <Button onClick={reconnect}>{t("workspace.reconnect")}</Button>
      : <Button variant="outline" onClick={() => void profileQuery.refetch()}>{t("actions.retry")}</Button>}
  </main>;

  // Redirect to onboarding if no tenant assigned
  if (!profileLoading && profile && !profile.tenant_id && location.pathname !== "/onboarding") {
    return <Navigate to="/onboarding" replace />;
  }

  if (location.pathname === "/onboarding") return <>{children}</>;
  return <CompanySetupGate><ModuleAccessGate>{children}</ModuleAccessGate></CompanySetupGate>;
}
