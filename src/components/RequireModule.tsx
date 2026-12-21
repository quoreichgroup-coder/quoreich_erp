import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useActiveModules } from "@/hooks/use-active-modules";
import { useMyAccess } from "@/hooks/use-my-access";
import { isModuleActive, type ModuleName } from "@/lib/module-catalog";

/**
 * Some panels of a page read data owned by another module (e.g. GL statements read the report layouts of the
 * Reporting module). The database hides those rows when the module is inactive, which surfaced as a misleading
 * « modèle inconnu » error. Name the module to activate instead of mounting the panel.
 */
export function RequireModule({ module, children }: { module: ModuleName; children: ReactNode }) {
  const { t } = useTranslation();
  const modules = useActiveModules();
  const access = useMyAccess();
  if (modules.isPending) return <p role="status" className="p-4 text-sm text-muted-foreground">{t("workspace.checking")}</p>;
  if (!modules.isSuccess) return <Alert variant="destructive"><AlertTitle>{t("workspace.modulesError")}</AlertTitle>
    <Button variant="outline" onClick={() => void modules.refetch()}>{t("actions.retry")}</Button></Alert>;
  if (isModuleActive(module, modules.data)) return <>{children}</>;
  const name = t(`modules:catalog.${module}.label`);
  return <Alert data-testid="module-required">
    <AlertTitle>{t("workspace.moduleRequired", { module: name })}</AlertTitle>
    <AlertDescription className="flex flex-col items-start gap-3">
      <span>{t("workspace.moduleRequiredHint", { module: name })}</span>
      {access.data?.roles.includes("admin") && <Button asChild size="sm"><Link to="/admin/modules">{t("workspace.configureModules")}</Link></Button>}
    </AlertDescription>
  </Alert>;
}
