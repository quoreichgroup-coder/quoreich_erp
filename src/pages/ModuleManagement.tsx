import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Blocks, CheckCircle2, Loader2, RefreshCw, Settings } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/PageHeader";
import { PageShell } from "@/components/PageShell";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { MODULE_CATALOG, canonicalModule, type ModuleName } from "@/lib/module-catalog";
import { checkRemovalDependencies } from "@/lib/module-manager";
import { useTenantId } from "@/hooks/use-tenant";
import { useActivateModule, useDeactivateModule, usePreviewModuleActivation, useTenantModules, type ModuleActivationPreview } from "@/hooks/use-license-data";

type Selection = { module: ModuleName; action: "activate" | "deactivate"; tenantId: string };

export default function ModuleManagement() {
  const { t } = useTranslation("modules");
  const { data: tenantId } = useTenantId();
  const modules = useTenantModules();
  const activate = useActivateModule();
  const deactivate = useDeactivateModule();
  const previewActivation = usePreviewModuleActivation();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [selection, setSelection] = useState<Selection | null>(null);
  const [preview, setPreview] = useState<ModuleActivationPreview | null>(null);
  const [error, setError] = useState("");
  const [previewing, setPreviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const initiator = useRef<HTMLButtonElement | null>(null);
  const request = useRef(0);
  const searchId = useId();
  const statusId = useId();
  const label = (code: ModuleName) => t(`catalog.${code}.label`);

  useEffect(() => {
    request.current += 1;
    setSelection(null);
    setPreview(null);
    setError("");
    setPreviewing(false);
  }, [tenantId]);

  const active = useMemo(() => [...new Set((modules.data ?? []).flatMap((row) => {
    const code = canonicalModule(row.module_name);
    return row.status === "active" && code ? [code] : [];
  }))], [modules.data]);
  const known = Boolean(tenantId) && !modules.isPending && !modules.isError;
  const shown = MODULE_CATALOG.filter((module) => {
    const isActive = module.code === "Admin" || active.includes(module.code);
    const matchesSearch = `${label(module.code)} ${t(`catalog.${module.code}.description`)} ${module.code}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase());
    return matchesSearch && (status === "all" || (status === "active") === isActive);
  });
  const removal = selection?.action === "deactivate" ? checkRemovalDependencies(selection.module, active) : null;

  async function loadPreview(selected: Selection) {
    const id = ++request.current;
    setError("");
    setPreview(null);
    setPreviewing(true);
    try {
      const result = await previewActivation.mutateAsync({ moduleName: selected.module });
      if (id === request.current) setPreview(result);
    } catch (failure) {
      if (id === request.current) setError(failure && typeof failure === "object" && "message" in failure && typeof failure.message === "string" ? failure.message : t("errors.preview"));
    } finally {
      if (id === request.current) setPreviewing(false);
    }
  }

  function closeDialog() {
    request.current += 1;
    setSelection(null);
    setPreview(null);
    setError("");
    setPreviewing(false);
  }

  function openDialog(module: ModuleName, action: Selection["action"], button: HTMLButtonElement) {
    if (!tenantId || module === "Admin") return;
    initiator.current = button;
    const selected = { module, action, tenantId };
    setSelection(selected);
    setPreview(null);
    setError("");
    if (action === "activate") void loadPreview(selected);
  }

  async function confirmSelection() {
    if (!selection || selection.tenantId !== tenantId || saving) return;
    setError("");
    setSaving(true);
    try {
      if (selection.action === "activate") {
        if (!preview) return;
        await activate.mutateAsync({ moduleName: selection.module, modules: preview.modules });
        toast.success(t("feedback.activated", { module: label(selection.module) }));
      } else {
        if (!removal?.canRemove) return;
        await deactivate.mutateAsync({ moduleName: selection.module });
        toast.success(t("feedback.deactivated", { module: label(selection.module) }));
      }
      closeDialog();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : t("errors.activation"));
    } finally {
      setSaving(false);
    }
  }

  return <PageShell>
    <div className="space-y-6">
      <PageHeader title={t("title")} description={t("description")} actions={
        <Button variant="outline" onClick={() => void modules.refetch()} disabled={modules.isFetching}>
          <RefreshCw className="mr-2 size-4" />{t("actions.refresh")}
        </Button>
      } />
      <Card>
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
          <div className="flex items-center gap-3"><Blocks className="size-5 text-primary" /><div>
            <p className="font-medium">{t("overview.title")}</p>
            <p className="text-sm text-muted-foreground">{t("overview.active", { count: active.filter((code) => code !== "Admin").length, total: MODULE_CATALOG.length - 1 })}</p>
          </div></div>
          <p className="max-w-xl text-sm text-muted-foreground">{t("overview.guidance")}</p>
        </CardContent>
      </Card>
      {modules.isPending && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />{t("loading")}</p>}
      {modules.isError && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm">
        <p>{t("errors.load")}</p><p className="mt-1 text-muted-foreground">{modules.error instanceof Error ? modules.error.message : ""}</p>
        <Button className="mt-3" variant="outline" onClick={() => void modules.refetch()}>{t("actions.retry")}</Button>
      </div>}
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-56 flex-1"><label htmlFor={searchId} className="mb-1 block text-sm font-medium">{t("filters.search")}</label><Input id={searchId} value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("filters.placeholder")} /></div>
        <div><label htmlFor={statusId} className="mb-1 block text-sm font-medium">{t("filters.status")}</label><select id={statusId} value={status} onChange={(event) => setStatus(event.target.value)} className="h-10 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <option value="all">{t("filters.all")}</option><option value="active">{t("status.active")}</option><option value="inactive">{t("status.inactive")}</option>
        </select></div>
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {shown.map((module) => {
          const core = module.code === "Admin";
          const enabled = core || (known && active.includes(module.code));
          const controlPath = module.settingsPath.endsWith("/settings") ? module.settingsPath.replace(/\/settings$/, "/control") : null;
          return <Card key={module.code} role="article" aria-label={label(module.code)} className={enabled ? "border-primary/30" : ""}>
            <CardHeader className="pb-3"><div className="flex items-start justify-between gap-3">
              <CardTitle className="text-base">{label(module.code)}</CardTitle><Badge variant={enabled ? "default" : "secondary"}>{core ? t("status.core") : !known ? t("status.unknown") : enabled ? t("status.active") : t("status.inactive")}</Badge>
            </div></CardHeader>
            <CardContent className="space-y-4">
              <p className="text-sm text-muted-foreground">{t(`catalog.${module.code}.description`)}</p>
              {module.dependencies.length > 0 && <p className="text-xs text-muted-foreground">{t("dependencies.label")} {module.dependencies.map(label).join(", ")}</p>}
              {enabled && <div className="space-y-2">
                <p className="text-xs text-muted-foreground">{t("configuration.guidance")}</p>
                <div className="flex flex-wrap gap-2"><Button asChild variant="outline" size="sm" className="h-auto min-h-9 max-w-full whitespace-normal text-left"><Link to={module.settingsPath}><Settings className="mr-2 size-3.5" />{t("actions.settings")}</Link></Button>
                  {controlPath && <Button asChild variant="outline" size="sm" className="h-auto min-h-9 max-w-full whitespace-normal text-left"><Link to={controlPath}><CheckCircle2 className="mr-2 size-3.5" />{t("configuration.checklist")}</Link></Button>}
                </div>
              </div>}
              {core ? <p className="text-xs text-muted-foreground">{t("coreExplanation")}</p> : <Button variant={enabled ? "outline" : "default"} disabled={!known || saving} aria-label={t(enabled ? "actions.deactivateNamed" : "actions.activateNamed", { module: label(module.code) })} onClick={(event) => openDialog(module.code, enabled ? "deactivate" : "activate", event.currentTarget)}>
                {t(enabled ? "actions.deactivate" : "actions.activate")}
              </Button>}
            </CardContent>
          </Card>;
        })}
      </div>
      {shown.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">{t("empty")}</p>}
    </div>
    <Dialog open={Boolean(selection)} onOpenChange={(open) => { if (!open && !saving) closeDialog(); }}>
      <DialogContent returnFocusRef={initiator} onEscapeKeyDown={(event) => { if (saving) event.preventDefault(); }} onPointerDownOutside={(event) => { if (saving) event.preventDefault(); }}>
        <DialogHeader>
          <DialogTitle>{t(selection?.action === "deactivate" ? "confirmation.deactivateTitle" : "confirmation.activateTitle", { module: selection ? label(selection.module) : "" })}</DialogTitle>
          <DialogDescription>{t(selection?.action === "deactivate" ? "confirmation.deactivateDescription" : "confirmation.activateDescription")}</DialogDescription>
        </DialogHeader>
        {previewing && <p role="status" className="flex items-center gap-2 text-sm"><Loader2 className="size-4 animate-spin" />{t("confirmation.loading")}</p>}
        {selection?.action === "activate" && preview && <ul className="space-y-2 rounded-lg border p-3">
          {preview.modules.map((code) => <li key={code} className="flex items-center justify-between gap-3 text-sm"><span>{label(code)}</span><Badge variant="outline">{code === "Admin" ? t("status.core") : preview.already_active.includes(code) ? t("confirmation.alreadyActive") : t("confirmation.toActivate")}</Badge></li>)}
        </ul>}
        {removal && !removal.canRemove && <p role="alert" className="text-sm text-destructive">{t("confirmation.dependents", { modules: removal.dependents.map(label).join(", ") })}</p>}
        {error && <div role="alert" className="space-y-2 text-sm text-destructive"><p>{error}</p>{selection?.action === "activate" && !preview && <Button variant="outline" disabled={previewing} onClick={() => void loadPreview(selection)}>{t("actions.retry")}</Button>}</div>}
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={closeDialog}>{t("actions.cancel")}</Button>
          <Button disabled={saving || previewing || (selection?.action === "activate" ? !preview : !removal?.canRemove)} onClick={() => void confirmSelection()}>
            {saving && <Loader2 className="mr-2 size-4 animate-spin" />}{t(selection?.action === "deactivate" ? "confirmation.confirmDeactivation" : "confirmation.confirmActivation")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </PageShell>;
}
