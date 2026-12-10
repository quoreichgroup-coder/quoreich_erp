import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { useMyAccess } from "@/hooks/use-my-access";
import { canAccessPage } from "@/lib/module-access";
import { isPageModuleActive } from "@/lib/module-catalog";
import { useActiveModules } from "@/hooks/use-active-modules";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

/** Check access before mounting a business page, so its data queries never run on a refused URL. */
export function ModuleAccessGate({ children }: { children: ReactNode }) {
  const access = useMyAccess();
  const modules = useActiveModules();
  const { t } = useTranslation();
  const location = useLocation();
  if (access.isPending) return <p role="status" className="p-6">{t("workspace.checkingAccess")}</p>;
  if (!access.isSuccess) {
    return <main className="p-6"><Alert variant="destructive">
      <AlertTitle>{t("workspace.accessError")}</AlertTitle>
      <AlertDescription>{t("workspace.setupErrorHint")}</AlertDescription>
      <Button variant="outline" onClick={() => void access.refetch()}>{t("actions.retry")}</Button>
    </Alert></main>;
  }
  const target = `${location.pathname}${location.search}`;
  // Core pages remain reachable without business modules; business pages are never mounted
  // until a successful activation read, even when the caller is an administrator.
  if (!isPageModuleActive(target, [])) {
    if (modules.isPending) return <p role="status" className="p-6">{t("workspace.checking")}</p>;
    if (!modules.isSuccess) return <main className="p-6"><Alert variant="destructive">
      <AlertTitle>{t("workspace.modulesError")}</AlertTitle>
      <Button variant="outline" onClick={() => void modules.refetch()}>{t("actions.retry")}</Button>
    </Alert></main>;
    if (!isPageModuleActive(target, modules.data)) return <main className="mx-auto flex max-w-xl flex-col gap-4 p-6">
      <Alert><AlertTitle>{t("workspace.inactive")}</AlertTitle><AlertDescription>{t("workspace.inactiveHint")}</AlertDescription></Alert>
      {access.data.roles.includes("admin") && <Button asChild><Link to="/admin/modules">{t("workspace.configureModules")}</Link></Button>}
      <Button asChild variant="outline"><Link to="/">{t("workspace.home")}</Link></Button>
    </main>;
  }
  if (location.pathname === "/" || canAccessPage(target, access.data)) return <>{children}</>;
  return <main className="mx-auto flex max-w-xl flex-col gap-4 p-6">
    <Alert variant="destructive">
      <AlertTitle>{t("workspace.accessDenied")}</AlertTitle>
      <AlertDescription>{t("workspace.accessDeniedHint")}</AlertDescription>
    </Alert>
    <Button asChild variant="outline"><Link to="/">{t("workspace.home")}</Link></Button>
  </main>;
}
