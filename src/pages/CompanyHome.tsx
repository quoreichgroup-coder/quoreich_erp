import { lazy, Suspense } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { PageShell } from "@/components/PageShell";
import { PageHeader } from "@/components/PageHeader";
import { Button } from "@/components/ui/button";
import { Alert, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useActiveModules } from "@/hooks/use-active-modules";
import { useMyAccess } from "@/hooks/use-my-access";
import { canAccessPage } from "@/lib/module-access";
import { MODULE_CATALOG, isModuleActive } from "@/lib/module-catalog";
import { NAV_SECTIONS } from "@/lib/navigation";

const FinancialHome = lazy(() => import("@/pages/Index"));

/** No finance widgets are mounted while only a subset of modules is active. */
export default function CompanyHome() {
  const modules = useActiveModules();
  const access = useMyAccess();
  const { t } = useTranslation(["common", "modules"]);
  if (modules.isPending) return <PageShell><p role="status">{t("workspace.checking")}</p></PageShell>;
  if (!modules.isSuccess) return <PageShell>
    <Alert variant="destructive"><AlertTitle>{t("workspace.modulesError")}</AlertTitle></Alert>
    <Button variant="outline" onClick={() => void modules.refetch()}>{t("actions.retry")}</Button>
  </PageShell>;
  const admin = access.data?.roles.includes("admin") ?? false;
  const canSeeFinancialHome = modules.isSuccess && access.isSuccess && canAccessPage("/", access.data)
    && MODULE_CATALOG.filter(module => module.code !== "Admin").every(module => isModuleActive(module.code, modules.data));
  if (canSeeFinancialHome) return <Suspense fallback={<p role="status" className="p-6">{t("workspace.checking")}</p>}><FinancialHome /></Suspense>;
  const cards = NAV_SECTIONS.flatMap(section => section.modules ?? []).filter(module =>
    module.moduleKey && isModuleActive(module.moduleKey, modules.data) && canAccessPage(module.basePath, access.data));
  const showReports = isModuleActive("Reporting", modules.data) && canAccessPage("/reports", access.data);
  return <PageShell>
    <PageHeader title={t("workspace.welcome")} description={t(admin ? "workspace.welcomeHint" : "workspace.memberHint")}
      actions={admin ? <Button asChild><Link to="/admin/modules">{t("workspace.configureModules")}</Link></Button> : undefined} />
    {cards.length === 0 && <p className="text-sm text-muted-foreground">{t("workspace.noModules")}</p>}
    <div className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-3">{cards.map(module => <Card key={module.basePath}>
      <CardHeader><CardTitle className="text-base">{t(`modules:catalog.${module.moduleKey}.label`, { defaultValue: module.title })}</CardTitle></CardHeader>
      <CardContent><Button asChild variant="outline"><Link to={module.basePath}
        aria-label={`${t("workspace.open")} ${t(`modules:catalog.${module.moduleKey}.label`, { defaultValue: module.title })}`}>{t("workspace.open")}</Link></Button></CardContent>
    </Card>)}</div>
    {showReports && <Button asChild variant="outline"><Link to="/reports">{t("workspace.reports")}</Link></Button>}
  </PageShell>;
}
