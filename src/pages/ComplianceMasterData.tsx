import { useTranslation } from "react-i18next";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useState } from "react";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Plus } from "lucide-react";
import { useControls, useFrameworks, useGrcPerms, useSaveControl, useSaveFramework, type Control } from "@/hooks/use-grc";
import { CONTROL_STATUS, FREQUENCY, SEVERITY, type RiskLevel } from "@/lib/grc";

/* Conformité → Données de base : référentiels (contrôle interne, AUDCIF, fiscalité, procédures…) et leurs contrôles ; aucun n'est pré-rempli. */
const sel = "h-8 rounded-md border border-input bg-background px-2 text-xs";

function ControlDialog({ control, frameworkId, onClose }: { control: Control | null; frameworkId: string; onClose: () => void }) {
  const { t } = useTranslation("grc");
  const save = useSaveControl();
  const [f, setF] = useState({ control_code: control?.control_code ?? "", title: control?.title ?? "", description: control?.description ?? "", category: control?.category ?? "",
    owner: control?.owner ?? "", risk_level: (control?.risk_level ?? "medium") as RiskLevel, frequency: control?.frequency ?? "", test_procedure: control?.test_procedure ?? "",
    next_review_at: control?.next_review_at ?? "", is_active: control?.is_active ?? true });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle className="text-sm">{control ? t("compliance_master.control_title", { code: control.control_code }) : t("compliance_master.new_control")}</DialogTitle>
          <DialogDescription className="text-xs">{t("compliance_master.control_hint")}</DialogDescription></DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1"><label htmlFor="c-code" className="text-xs font-medium">{t("shared.code_required")}</label>
            <Input id="c-code" className="h-8 text-xs" disabled={Boolean(control)} value={f.control_code} onChange={(e) => setF({ ...f, control_code: e.target.value.toUpperCase() })} /></div>
          <div className="space-y-1"><label htmlFor="c-cat" className="text-xs font-medium">{t("compliance_master.process_category")}</label>
            <Input id="c-cat" className="h-8 text-xs" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} /></div>
          <div className="space-y-1 col-span-1 sm:col-span-2"><label htmlFor="c-title" className="text-xs font-medium">{t("shared.title_required")}</label>
            <Input id="c-title" className="h-8 text-xs" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
          <div className="space-y-1 col-span-1 sm:col-span-2"><label htmlFor="c-proc" className="text-xs font-medium">{t("compliance_master.procedure")}</label>
            <Input id="c-proc" className="h-8 text-xs" value={f.test_procedure} onChange={(e) => setF({ ...f, test_procedure: e.target.value })} /></div>
          <div className="space-y-1"><label htmlFor="c-owner" className="text-xs font-medium">{t("shared.owner")}</label>
            <Input id="c-owner" className="h-8 text-xs" value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} /></div>
          <div className="space-y-1"><label htmlFor="c-level" className="text-xs font-medium">{t("compliance_master.risk_level")}</label>
            <select id="c-level" className={`${sel} w-full`} value={f.risk_level} onChange={(e) => setF({ ...f, risk_level: e.target.value as RiskLevel })}>
              {(["low", "medium", "high", "critical"] as RiskLevel[]).map((s) => <option key={s} value={s}>{SEVERITY[s][1]}</option>)}</select></div>
          <div className="space-y-1"><label htmlFor="c-freq" className="text-xs font-medium">{t("compliance_master.frequency")}</label>
            <select id="c-freq" className={`${sel} w-full`} value={f.frequency} onChange={(e) => setF({ ...f, frequency: e.target.value })}>
              <option value="">{t("frequency.one_off")}</option>{Object.entries(FREQUENCY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <div className="space-y-1"><label htmlFor="c-next" className="text-xs font-medium">{t("compliance_master.first_test")}</label>
            <Input id="c-next" type="date" className="h-8 text-xs" value={f.next_review_at} onChange={(e) => setF({ ...f, next_review_at: e.target.value })} /></div>
          {control && <label className="flex items-center gap-2 text-xs min-h-11"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} /> {t("shared.active_control")}</label>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>{t("common:actions.cancel")}</Button>
          <Button size="sm" disabled={!f.control_code.trim() || !f.title.trim() || save.isPending}
            onClick={() => save.mutate({ ...control, ...f, framework_id: frameworkId }, { onSuccess: onClose })}>{t("common:actions.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default function ComplianceMasterData() {
  const { t } = useTranslation("grc");
  const perms = useGrcPerms();
  const { data: frameworks = [] } = useFrameworks();
  const { data: controls = [] } = useControls();
  const saveFw = useSaveFramework();
  const [fw, setFw] = useState({ name: "", version: "" });
  const [current, setCurrent] = useState<string>("");
  const [editing, setEditing] = useState<Control | "new" | null>(null);
  const selected = current || frameworks[0]?.id || "";
  const mine = controls.filter((c) => c.framework_id === selected);
  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("shared.governance") }, { label: t("shared.compliance"), href: "/compliance" }, { label: t("shared.master_data") }]} />
      <GuidanceBanner title={t("compliance_master.guidance_title")} description={t("compliance_master.guidance")} />
      <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{t("compliance_master.title")}</span>} />
      <section className="bg-card border border-border rounded-lg p-4 space-y-3" data-testid="compliance-frameworks">
        <h2 className="text-sm font-semibold">{t("compliance_master.frameworks")}</h2>
        <div className="flex flex-wrap gap-2">
          {frameworks.length === 0 && <p className="text-xs text-muted-foreground">{t("compliance_master.no_framework")}</p>}
          {frameworks.map((f) => (
            <Button type="button" variant="ghost" size="sm" key={f.id} data-testid="framework-tab" className={`px-3 py-1.5 rounded-md border text-xs ${f.id === selected ? "border-primary bg-primary/10" : "border-border"}`} onClick={() => setCurrent(f.id)}>
              {f.name}{f.version ? ` (${f.version})` : ""} · {f.compliant_controls}/{f.total_controls}{f.status === "archived" ? ` · ${t("compliance_master.archived")}` : ""}</Button>
          ))}
        </div>
        {perms.complianceManage && (
          <div className="flex flex-wrap items-end gap-2 border-t border-border pt-3">
            <div className="space-y-1"><label htmlFor="fw-name" className="text-[11px] text-muted-foreground">{t("compliance_master.framework_name")}</label>
              <Input id="fw-name" className="h-8 w-64 text-xs max-w-full" value={fw.name} onChange={(e) => setFw({ ...fw, name: e.target.value })} /></div>
            <div className="space-y-1"><label htmlFor="fw-version" className="text-[11px] text-muted-foreground">{t("shared.version")}</label>
              <Input id="fw-version" className="h-8 w-24 text-xs max-w-full" value={fw.version} onChange={(e) => setFw({ ...fw, version: e.target.value })} /></div>
            <Button size="sm" className="h-8 text-xs gap-1" disabled={!fw.name.trim() || saveFw.isPending} onClick={() => saveFw.mutate(fw, { onSuccess: () => setFw({ name: "", version: "" }) })}>
              <Plus className="w-3.5 h-3.5" /> {t("compliance_master.add_framework")}</Button>
            {selected && (() => { const f = frameworks.find((x) => x.id === selected)!; return (
              <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => saveFw.mutate({ ...f, status: f.status === "active" ? "archived" : "active" })}>
                {f.status === "active" ? t("compliance_master.archive") : t("compliance_master.reactivate")}</Button>); })()}
          </div>
        )}
      </section>
      {selected && (
        <section className="card-elevated overflow-x-auto" data-testid="compliance-controls">
          <div className="flex items-center justify-between p-2 flex-wrap">
            <h2 className="text-xs font-semibold">{t("compliance_master.controls")}</h2>
            {perms.complianceManage && <Button size="sm" className="h-7 text-xs gap-1" onClick={() => setEditing("new")}><Plus className="w-3.5 h-3.5" /> {t("compliance_master.new_control")}</Button>}
          </div>
          <Table aria-label={t("compliance_master.controls")} className="w-full text-xs min-w-[40rem]">
            <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{t("shared.code")}</th><th className="text-left">{t("shared.control_page")}</th><th className="text-left">{t("compliance.process")}</th><th className="text-left">{t("shared.owner")}</th>
              <th className="text-left">{t("compliance.frequency")}</th><th className="text-left">{t("compliance.level")}</th><th className="text-left">{t("shared.state")}</th></tr></thead>
            <tbody>
              {mine.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">{t("compliance.no_control")}</td></tr>}
              {mine.map((c) => (
                <tr key={c.id} className={`border-t border-border/50 ${perms.complianceManage ? "hover:bg-muted/30 cursor-pointer" : ""} ${c.is_active ? "" : "opacity-60"}`} data-testid="master-control-row"
                  onClick={() => perms.complianceManage && setEditing(c)}>
                  <td className="p-2 font-mono">{perms.complianceManage ? <Button type="button" variant="link" size="sm" className="h-auto justify-start whitespace-normal p-0 text-left" onClick={(event) => { event.stopPropagation(); if (perms.complianceManage) setEditing(c); }}>{c.control_code}</Button> : <>{c.control_code}</>}</td><td>{c.title}</td><td>{c.category ?? "—"}</td><td>{c.owner ?? "—"}</td><td>{c.frequency ? FREQUENCY[c.frequency] : t("frequency.one_off")}</td>
                  <td>{c.risk_level ? SEVERITY[c.risk_level][1] : "—"}</td>
                  <td><StatusBadge status={CONTROL_STATUS[c.status][0]} label={c.is_active ? CONTROL_STATUS[c.status][1] : t("shared.inactive_control")} /></td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>
      )}
      {editing && selected && <ControlDialog control={editing === "new" ? null : editing} frameworkId={selected} onClose={() => setEditing(null)} />}
    </PageShell>
  );
}
