import { Suspense, lazy } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { ModuleAccessGate } from "@/components/ModuleAccessGate";
import { CompanySetupGate } from "@/components/CompanySetupGate";
import { useQuery } from "@tanstack/react-query";
import { ApiHttpError } from "@/api/client";
import { ownProfileQuery } from "@/lib/profile-query";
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

  const profileQuery = useQuery({ ...ownProfileQuery(user?.id), enabled: !!user && !recovery && !mustChangePassword });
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

  // Second facteur dû (V701), membre désactivé, session fermée ou inactive (V702) : aucune page n'est montée, et le serveur ne
  // rend rien. MfaScreen dit pourquoi.
  if (profile.mfa?.blocked || (profile.mfa?.enabled && profile.mfa.required && !profile.mfa.enrolled))
    return <Suspense fallback={null}><MfaScreen status={profile.mfa} /></Suspense>;

  // Redirect to onboarding if no tenant assigned
  if (!profileLoading && profile && !profile.tenant_id && location.pathname !== "/onboarding") {
    return <Navigate to="/onboarding" replace />;
  }

  if (location.pathname === "/onboarding") return <>{children}</>;
  // Sans délai d'inactivité, la garde sert encore au délai du fournisseur de l'entreprise (V780) : elle verrouille au lieu de vider la page.
  const idle = profile.mfa?.idle_minutes || (profile.mfa?.sso ? 525_600 : 0);
  return <><CompanySetupGate><ModuleAccessGate>{children}</ModuleAccessGate></CompanySetupGate>
    {idle ? <Suspense fallback={null}><MfaScreen status={profile.mfa!} idle={idle} /></Suspense> : null}</>;
}
