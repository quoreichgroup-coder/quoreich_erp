import type { ReactNode } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useCompanySetup } from "@/hooks/use-company-setup";
import { Button } from "@/components/ui/button";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { useAuth } from "@/contexts/AuthContext";
import { ApiHttpError } from "@/api/client";

export function CompanySetupGate({ children }: { children: ReactNode }) {
  const setup = useCompanySetup();
  const { pathname } = useLocation();
  const { signOut } = useAuth();
  const { t } = useTranslation();
  const expired = setup.error instanceof ApiHttpError && setup.error.status === 401;
  if (pathname === "/docs") return <>{children}</>;
  if (setup.isPending) return <p role="status" className="p-6">{t("workspace.checkingSetup")}</p>;
  if (!setup.isSuccess || !setup.data) return <main className="mx-auto max-w-xl space-y-3 p-6">
    <Alert variant="destructive"><AlertTitle>{t(expired ? "workspace.sessionExpired" : "workspace.setupError")}</AlertTitle><AlertDescription>{t(expired ? "workspace.sessionExpiredHint" : "workspace.setupErrorHint")}</AlertDescription></Alert>
    {expired ? <Button asChild><Link to="/login">{t("workspace.reconnect")}</Link></Button>
      : <Button variant="outline" onClick={() => void setup.refetch()}>{t("actions.retry")}</Button>}
    <Button variant="ghost" onClick={() => void signOut()}>{t("workspace.signOut")}</Button>
  </main>;
  if (setup.data.status !== "complete") {
    if (setup.data.is_admin) return <Navigate to="/onboarding" replace />;
    return <main className="mx-auto max-w-xl space-y-3 p-6"><Alert>
      <AlertTitle>{t("workspace.waiting")}</AlertTitle><AlertDescription>{t("workspace.waitingHint")}</AlertDescription>
    </Alert><Button variant="outline" onClick={() => void setup.refetch()}>{t("actions.retry")}</Button>
      <Button variant="ghost" onClick={() => void signOut()}>{t("workspace.signOut")}</Button></main>;
  }
  return <>{children}</>;
}
