import { Suspense, lazy, type ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useCompanySetup } from "@/hooks/use-company-setup";
import { ApiHttpError } from "@/api/client";

// Chargé à la demande : écran rare, hors du premier chargement.
const CompanySetupNotice = lazy(() => import("@/components/CompanySetupNotice"));

export function CompanySetupGate({ children }: { children: ReactNode }) {
  const setup = useCompanySetup();
  const { pathname } = useLocation();
  const { t } = useTranslation();
  if (pathname === "/docs") return <>{children}</>;
  const pending = <p role="status" className="p-6">{t("workspace.checkingSetup")}</p>;
  if (setup.isPending) return pending;
  const notice = (reason: "expired" | "error" | "waiting") =>
    <Suspense fallback={pending}><CompanySetupNotice reason={reason} onRetry={() => void setup.refetch()} /></Suspense>;
  if (!setup.isSuccess || !setup.data) return notice(setup.error instanceof ApiHttpError && setup.error.status === 401 ? "expired" : "error");
  if (setup.data.status !== "complete") return setup.data.is_admin ? <Navigate to="/onboarding" replace /> : notice("waiting");
  return <>{children}</>;
}
