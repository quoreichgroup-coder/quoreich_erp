import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useState } from "react";
import { Attachments } from "@/components/Attachments";
import { Link } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { ExportButtons } from "@/components/ExportButtons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loader2, Plus } from "lucide-react";
import { useMyAccess } from "@/hooks/use-my-access";
import { useCustomers } from "@/hooks/use-ar-data";
import { useProjectSettings, useProjects, useSaveProject, type Project } from "@/hooks/use-projects";
import { PROJECT_STATUS } from "@/lib/projects";
import { normalizeSetCode } from "@/lib/account-sets";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { formatDate } from "@/lib/locale-format";

/* Projets → Données de base : fiches projet (code figé, client, responsable, dates). La section analytique naît avec le projet. */
export function ProjectDialog({ project, onClose }: { project: Project | null; onClose: () => void }) {
  useTranslation("projects");
  const { data: customers = [] } = useCustomers();
  const save = useSaveProject();
  const [f, setF] = useState({
    project_code: project?.project_code ?? "", name: project?.name ?? "", description: project?.description ?? "", customer_id: project?.customer_id ?? "",
    project_manager: project?.project_manager ?? "", department: project?.department ?? "", start_date: project?.start_date ?? "", end_date: project?.end_date ?? "",
    completion_pct: project?.completion_pct == null ? "" : String(project.completion_pct), status: "active",
  });
  const code = normalizeSetCode(f.project_code);
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="text-sm">{project ? tr("projects:master.dialog_title_edit", { code: project.project_code }) : tr("projects:master.new")}</DialogTitle>
          <DialogDescription className="text-xs">{tr("projects:master.dialog_desc")}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1"><label htmlFor="pj-code" className="text-xs font-medium">{tr("projects:master.code_label")}</label>
            <Input id="pj-code" className="h-8 text-xs" disabled={!!project} value={f.project_code} onChange={(e) => set("project_code", e.target.value)} placeholder={tr("projects:master.code_example")} /></div>
          <div className="space-y-1"><label htmlFor="pj-name" className="text-xs font-medium">{tr("projects:master.name_label")}</label>
            <Input id="pj-name" className="h-8 text-xs" value={f.name} onChange={(e) => set("name", e.target.value)} /></div>
          <div className="space-y-1 col-span-1 sm:col-span-2"><label htmlFor="pj-customer" className="text-xs font-medium">{tr("projects:shared.customer")}</label>
            <select id="pj-customer" className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs" value={f.customer_id} onChange={(e) => set("customer_id", e.target.value)}>
              <option value="">{tr("projects:master.internal")}</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
          <div className="space-y-1"><label htmlFor="pj-manager" className="text-xs font-medium">{tr("projects:shared.manager")}</label>
            <Input id="pj-manager" className="h-8 text-xs" value={f.project_manager} onChange={(e) => set("project_manager", e.target.value)} /></div>
          <div className="space-y-1"><label htmlFor="pj-dept" className="text-xs font-medium">{tr("projects:master.department")}</label>
            <Input id="pj-dept" className="h-8 text-xs" value={f.department} onChange={(e) => set("department", e.target.value)} /></div>
          <div className="space-y-1"><label htmlFor="pj-start" className="text-xs font-medium">{tr("projects:master.start")}</label>
            <Input id="pj-start" type="date" className="h-8 text-xs" value={f.start_date} onChange={(e) => set("start_date", e.target.value)} /></div>
          <div className="space-y-1"><label htmlFor="pj-end" className="text-xs font-medium">{tr("projects:master.end_planned")}</label>
            <Input id="pj-end" type="date" className="h-8 text-xs" value={f.end_date} onChange={(e) => set("end_date", e.target.value)} /></div>
          <div className="space-y-1"><label htmlFor="pj-pct" className="text-xs font-medium">{tr("projects:master.progress")}</label>
            <Input id="pj-pct" type="number" min={0} max={100} className="h-8 text-xs" value={f.completion_pct} onChange={(e) => set("completion_pct", e.target.value)} /></div>
          {!project && <div className="space-y-1"><label htmlFor="pj-status" className="text-xs font-medium">{tr("projects:master.initial_status")}</label>
            <select id="pj-status" className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs" value={f.status} onChange={(e) => set("status", e.target.value)}>
              <option value="active">{tr("projects:master.active_option")}</option><option value="planned">{tr("projects:status.planned")}</option></select></div>}
          <div className="space-y-1 col-span-1 sm:col-span-2"><label htmlFor="pj-desc" className="text-xs font-medium">{tr("projects:master.description")}</label>
            <Input id="pj-desc" className="h-8 text-xs" value={f.description} onChange={(e) => set("description", e.target.value)} /></div>
        </div>
        {f.project_code && !code && <p className="text-xs text-destructive">{tr("projects:master.code_invalid")}</p>}
        {project && <Attachments docType="project" docId={project.id} compact />}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>{tr("projects:shared.cancel")}</Button>
          <Button size="sm" disabled={!code || !f.name.trim() || save.isPending}
            onClick={() => save.mutate({ id: project?.id, project_code: code!, name: f.name, description: f.description || null, customer_id: f.customer_id || null,
              project_manager: f.project_manager || null, department: f.department || null, start_date: f.start_date || null, end_date: f.end_date || null,
              completion_pct: f.completion_pct === "" ? null : Number(f.completion_pct), status: f.status as Project["status"] }, { onSuccess: onClose })}>{tr("projects:shared.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function ProjectMasterData() {
  useTranslation("projects");
  const { data: projects = [], isLoading, error } = useProjects();
  const settings = useProjectSettings();
  const { data: access } = useMyAccess();
  const can = (access?.permissions ?? []).includes("projects.manage");
  const [open, setOpen] = useState<Project | null | "new">(null);
  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("projects:shared.finance") }, { label: tr("projects:shared.module"), href: "/projects" }, { label: tr("projects:master.breadcrumb") }]} />
      <GuidanceBanner title={tr("projects:shared.module")} description={tr("projects:master.guidance_desc")} />
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{tr("projects:master.title")}</span>} />
        <div className="flex gap-2 flex-wrap">
          <ExportButtons label={tr("projects:master.export")} rows={projects.map((p) => ({ code: p.project_code, intitule: p.name, client: p.customer?.name ?? "", responsable: p.project_manager ?? "",
            debut: p.start_date ?? "", fin: p.end_date ?? "", statut: PROJECT_STATUS[p.status][1], avancement: p.completion_pct ?? "" }))}
            columns={[{ key: "code", header: tr("projects:shared.code") }, { key: "intitule", header: tr("projects:shared.name") }, { key: "client", header: tr("projects:shared.customer") }, { key: "responsable", header: tr("projects:shared.manager") },
              { key: "debut", header: tr("projects:master.start") }, { key: "fin", header: tr("projects:master.end") }, { key: "statut", header: tr("projects:shared.status") }, { key: "avancement", header: tr("projects:master.progress") }]} filename="projets" />
          {can && <Button size="sm" className="gap-1.5" disabled={!settings.data} title={settings.data ? undefined : tr("projects:master.axis_first_title")} onClick={() => setOpen("new")}>
            <Plus className="w-3.5 h-3.5" /> {tr("projects:master.new")}</Button>}
        </div>
      </div>
      {!settings.isLoading && !settings.data && <p className="text-xs text-warning">{tr("projects:master.axis_first")} <Link className="text-primary underline" to="/projects/settings">{tr("projects:master.settings_link")}</Link>.</p>}
      {error && <p className="text-xs text-destructive" role="alert">{(error as Error).message}</p>}
      <div className="card-elevated overflow-x-auto">
        {isLoading ? <div className="flex justify-center py-10"><Loader2 className="w-5 h-5 animate-spin" /></div> : (
          <Table aria-label={tr("projects:shared.module")} className="w-full text-xs min-w-[40rem]" data-testid="projects">
            <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{tr("projects:shared.code")}</th><th className="text-left">{tr("projects:shared.name")}</th><th className="text-left">{tr("projects:shared.customer")}</th>
              <th className="text-left">{tr("projects:shared.manager")}</th><th className="text-left">{tr("projects:master.dates")}</th><th className="text-left pl-3">{tr("projects:shared.status")}</th></tr></thead>
            <tbody>
              {projects.length === 0 && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">{tr("projects:shared.none")}</td></tr>}
              {projects.map((p) => (
                <tr key={p.id} data-testid="project-row" className={`border-t border-border/50 ${can ? "cursor-pointer hover:bg-muted/30" : ""}`}
                  onClick={() => can && !["closed", "cancelled"].includes(p.status) && setOpen(p)}>
                  <td className="p-2 font-mono">{can && !["closed", "cancelled"].includes(p.status) ? <Button type="button" variant="link" size="sm" className="h-auto justify-start whitespace-normal p-0 text-left" onClick={(event) => { event.stopPropagation(); if (can && !["closed", "cancelled"].includes(p.status)) setOpen(p); }}>{p.project_code}</Button> : <>{p.project_code}</>}</td><td>{p.name}</td><td>{p.customer?.name ?? "—"}</td><td>{p.project_manager ?? "—"}</td>
                  <td className="tabular-nums">{formatDate(p.start_date)} → {formatDate(p.end_date)}</td>
                  <td className="pl-3"><StatusBadge status={PROJECT_STATUS[p.status][0]} label={PROJECT_STATUS[p.status][1]} /></td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </div>
      {open && <ProjectDialog project={open === "new" ? null : open} onClose={() => setOpen(null)} />}
    </PageShell>
  );
}
