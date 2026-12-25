import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { ProjectRolesPanel } from "@/components/ProjectRolesPanel";
import { Button } from "@/components/ui/button";

import { useMyAccess } from "@/hooks/use-my-access";
import { useAnalyticsSetup } from "@/hooks/use-analytics-setup";
import { useProjectSettings, useProjects, useSaveProjectSettings } from "@/hooks/use-projects";
import { openStatuses, type ProjectCloseControl } from "@/lib/projects";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";

/*
 * Projets → Paramètres : l'axe analytique dont chaque valeur est un projet (créée avec le projet), la prise en
 * compte des demandes d'achat dans l'engagé, les dates prévues, les statuts ouverts aux pièces, le contrôle des
 * pièces en cours à la clôture (V473), et les rôles. La comptabilisation est celle des pièces : un projet n'a
 * pas de compte propre, il est une section imputée sur les écritures.
 */
const tabs = lazyValue(() => [["general", tr("projects:settings.tab_general")], ["posting", tr("projects:settings.tab_posting")], ["roles", tr("projects:settings.tab_roles")]] as const);
const CLOSE_CONTROLS: ProjectCloseControl[] = ["off", "warn", "block"];

function General() {
  useTranslation("projects");
  const settings = useProjectSettings();
  const analytics = useAnalyticsSetup();
  const projects = useProjects();
  const save = useSaveProjectSettings();
  const { data: access } = useMyAccess();
  const can = (access?.permissions ?? []).includes("projects.settings");
  const [axis, setAxis] = useState("");
  const [pr, setPr] = useState(false);
  const [dates, setDates] = useState(false);
  const [planned, setPlanned] = useState(false);
  const [onHold, setOnHold] = useState(false);
  const [closeControl, setCloseControl] = useState<ProjectCloseControl>("warn");
  useEffect(() => {
    const s = settings.data;
    if (!s) return;
    setAxis(s.project_axis_id); setPr(s.include_requisitions_in_commitments); setDates(s.enforce_planned_dates);
    setPlanned(s.open_statuses.includes("planned")); setOnHold(s.open_statuses.includes("on_hold")); setCloseControl(s.close_control);
  }, [settings.data]);
  const axes = analytics.data?.axes ?? [];
  // La base refuse de changer d'axe dès qu'un projet existe (V473) : le sélecteur le montre avant l'enregistrement.
  const axisLocked = Boolean(settings.data) && (projects.data?.length ?? 0) > 0;
  const check = "flex items-center gap-2 text-xs min-h-11";
  return (
    <section className="bg-card border border-border rounded-lg p-5 space-y-4 max-w-2xl" data-testid="project-settings">
      <div className="space-y-1">
        <label htmlFor="project-axis" className="text-xs font-medium">{tr("projects:settings.axis_label")}</label>
        <select id="project-axis" className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs" disabled={!can || axisLocked} value={axis} onChange={(e) => setAxis(e.target.value)}>
          <option value="">{tr("projects:shared.choose")}</option>{axes.filter((a) => a.active || a.id === axis).map((a) => <option key={a.id} value={a.id}>{a.code} — {a.name}</option>)}
        </select>
        <p className="text-[11px] text-muted-foreground">{tr("projects:settings.axis_hint")}
          {axes.length === 0 && <> {tr("projects:settings.no_axis")} <Link className="text-primary underline" to="/settings?tab=analytics">{tr("projects:settings.analytics_link")}</Link>.</>}
          {axisLocked && <span data-testid="project-axis-locked"> {tr("projects:settings.axis_locked")}</span>}</p>
      </div>
      <label htmlFor="project-include-requisitions" className={check}><input id="project-include-requisitions" type="checkbox" disabled={!can} checked={pr} onChange={(e) => setPr(e.target.checked)} />
        {tr("projects:settings.include_requisitions")}</label>
      <label htmlFor="project-enforce-dates" className={check}><input id="project-enforce-dates" type="checkbox" disabled={!can} checked={dates} onChange={(e) => setDates(e.target.checked)} />
        {tr("projects:settings.enforce_dates")}</label>
      <fieldset className="space-y-1">
        <legend className="text-xs font-medium">{tr("projects:settings.open_statuses")}</legend>
        <p className="text-[11px] text-muted-foreground">{tr("projects:settings.open_statuses_hint")}</p>
        <label htmlFor="project-open-planned" className={check}><input id="project-open-planned" type="checkbox" disabled={!can} checked={planned} onChange={(e) => setPlanned(e.target.checked)} />
          {tr("projects:settings.open_planned")}</label>
        <label htmlFor="project-open-on-hold" className={check}><input id="project-open-on-hold" type="checkbox" disabled={!can} checked={onHold} onChange={(e) => setOnHold(e.target.checked)} />
          {tr("projects:settings.open_on_hold")}</label>
      </fieldset>
      <div className="space-y-1">
        <label htmlFor="project-close-control" className="text-xs font-medium">{tr("projects:settings.close_control")}</label>
        <select id="project-close-control" className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs" disabled={!can} value={closeControl}
          onChange={(e) => setCloseControl(e.target.value as ProjectCloseControl)} aria-describedby="project-close-control-hint">
          {CLOSE_CONTROLS.map((c) => <option key={c} value={c}>{tr(`projects:settings.close_${c}`)}</option>)}
        </select>
        <p id="project-close-control-hint" className="text-[11px] text-muted-foreground">{tr(`projects:settings.close_${closeControl}_hint`)}</p>
      </div>
      {can ? <Button size="sm" disabled={!axis || save.isPending} onClick={() => save.mutate({ project_axis_id: axis, include_requisitions_in_commitments: pr,
        enforce_planned_dates: dates, open_statuses: openStatuses(planned, onHold), close_control: closeControl })}>{tr("projects:shared.save")}</Button>
        : <p className="text-[11px] text-muted-foreground">{tr("projects:settings.reserved")}</p>}
    </section>
  );
}

export default function ProjectSettings() {
  useTranslation("projects");
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab");
  const tab = tabs.some(([k]) => k === asked) ? asked! : "general";
  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("projects:shared.finance") }, { label: tr("projects:shared.module"), href: "/projects" }, { label: tr("projects:settings.breadcrumb") }]} />
      <GuidanceBanner title={tr("projects:settings.guidance_title")} description={tr("projects:settings.guidance_desc")} />
      <PageHeader title={tr("projects:settings.title")} />
      <Tabs value={tab} onValueChange={(value) => setParams((p) => { p.set("tab", value as typeof tab); return p; }, { replace: true })}>
        <TabsList aria-label={tr("projects:settings.guidance_title")} className="mb-3">
        {tabs.map(([k, l]) => (
          <TabsTrigger key={k} value={k} className="gap-1.5">{l}</TabsTrigger>
        ))}
      </TabsList>
        <TabsContent value={tab}>
      {tab === "general" && <General />}
      {tab === "posting" && (
        <section className="bg-card border border-border rounded-lg p-5 text-xs text-muted-foreground max-w-2xl space-y-2">
          <p>{tr("projects:settings.posting_p1")}</p>
          <p>{tr("projects:settings.posting_p2")} <Link className="text-primary underline" to="/settings?tab=analytics">{tr("projects:settings.analytics_link")}</Link>.</p>
        </section>
      )}
      {tab === "roles" && <div className="max-w-4xl"><ProjectRolesPanel /></div>}
      </TabsContent>
      </Tabs>
    </PageShell>
  );
}
