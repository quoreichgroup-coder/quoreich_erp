import { localIsoDate } from "@/lib/locale-format";
import { useTranslation } from "react-i18next";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import { Table } from "@/components/ui/table";
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Loader2, Plus } from "lucide-react";
import { Score } from "@/components/GrcWidgets";
import {
  useAssessRisk, useControls, useGrcPerms, useLinkRiskControl, useRiskActions, useRiskAssessments, useRiskCategories, useRiskControlLinks, useRisks,
  useRiskSettings, useSaveRisk, useSaveRiskAction, useSetRiskStatus, type Risk,
} from "@/hooks/use-grc";
import { useProjectChoices } from "@/hooks/use-projects";
import { CONTROL_STATUS, isOverdue, RISK_STATUS, TREATMENT, type RiskSettings, type Treatment } from "@/lib/grc";

/* Risques → Transactions : registre (création, évaluation datée, traitement, actions, contrôles qui le couvrent), actions, historique des évaluations. */
const today = () => localIsoDate();
const sel = "h-8 rounded-md border border-input bg-background px-2 text-xs";

function nextCode(risks: Risk[]) {
  const n = risks.map((r) => Number(/^R-(\d+)$/.exec(r.risk_code)?.[1] ?? 0)).reduce((a, b) => Math.max(a, b), 0);
  return `R-${String(n + 1).padStart(3, "0")}`;
}

function RiskDialog({ risk, risks, onClose }: { risk: Risk | null; risks: Risk[]; onClose: () => void }) {
  const { t } = useTranslation("grc");
  const { data: categories = [] } = useRiskCategories();
  const { data: projects = [] } = useProjectChoices();
  const save = useSaveRisk();
  const [f, setF] = useState({ risk_code: risk?.risk_code ?? nextCode(risks), title: risk?.title ?? "", description: risk?.description ?? "", category_id: risk?.category_id ?? "",
    owner: risk?.owner ?? "", mitigation_plan: risk?.mitigation_plan ?? "", review_date: risk?.review_date ?? "", project_id: risk?.project_id ?? "" });
  // Code proposé : recalculé quand la liste des risques arrive (ouverte avant le chargement, la boîte proposait
  // « R-001 », déjà pris), tant que l'utilisateur ne l'a pas saisi lui-même.
  const [codeTouched, setCodeTouched] = useState(false);
  useEffect(() => {
    if (!risk && !codeTouched) setF((prev) => ({ ...prev, risk_code: nextCode(risks) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [risks]);
  const cat = categories.find((c) => c.id === f.category_id);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle className="text-sm">{risk ? t("risk.dialog_title", { code: risk.risk_code }) : t("risk.new")}</DialogTitle>
          <DialogDescription className="text-xs">{t("risk.dialog_hint")}</DialogDescription></DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1"><label htmlFor="risk-code" className="text-xs font-medium">{t("shared.code_required")}</label>
            <Input id="risk-code" className="h-8 text-xs" disabled={Boolean(risk)} value={f.risk_code} onChange={(e) => { setCodeTouched(true); setF({ ...f, risk_code: e.target.value.toUpperCase() }); }} /></div>
          <div className="space-y-1"><label htmlFor="risk-cat" className="text-xs font-medium">{t("shared.category")}</label>
            <select id="risk-cat" className={`${sel} w-full`} value={f.category_id} onChange={(e) => setF({ ...f, category_id: e.target.value })}>
              <option value="">—</option>{categories.filter((c) => c.is_active || c.id === f.category_id).map((c) => <option key={c.id} value={c.id}>{c.code} — {c.name}</option>)}</select></div>
          <div className="space-y-1 col-span-1 sm:col-span-2"><label htmlFor="risk-title" className="text-xs font-medium">{t("shared.title_required")}</label>
            <Input id="risk-title" className="h-8 text-xs" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
          <div className="space-y-1 col-span-1 sm:col-span-2"><label htmlFor="risk-desc" className="text-xs font-medium">{t("risk.description")}</label>
            <Input id="risk-desc" className="h-8 text-xs" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
          <div className="space-y-1"><label htmlFor="risk-owner" className="text-xs font-medium">{t("shared.owner")}</label>
            <Input id="risk-owner" className="h-8 text-xs" value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} /></div>
          <div className="space-y-1"><label htmlFor="risk-review" className="text-xs font-medium">{t("risk.next_review")}</label>
            <Input id="risk-review" type="date" className="h-8 text-xs" value={f.review_date} onChange={(e) => setF({ ...f, review_date: e.target.value })} /></div>
          <div className="space-y-1 col-span-1 sm:col-span-2"><label htmlFor="risk-plan" className="text-xs font-medium">{t("risk.plan")}</label>
            <Input id="risk-plan" className="h-8 text-xs" value={f.mitigation_plan} onChange={(e) => setF({ ...f, mitigation_plan: e.target.value })} /></div>
          <div className="space-y-1 col-span-1 sm:col-span-2"><label htmlFor="risk-project" className="text-xs font-medium">{t("risk.project")}</label>
            <select id="risk-project" className={`${sel} w-full`} value={f.project_id} onChange={(e) => setF({ ...f, project_id: e.target.value })}>
              <option value="">—</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.project_code} — {p.name}</option>)}</select></div>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>{t("common:actions.cancel")}</Button>
          <Button size="sm" disabled={!f.risk_code.trim() || !f.title.trim() || save.isPending}
            onClick={() => save.mutate({ ...risk, ...f, category: cat?.name ?? risk?.category ?? "—" }, { onSuccess: onClose })}>{t("common:actions.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Scale({ id, label, value, onChange, max }: { id: string; label: string; value: string; onChange: (v: string) => void; max: number }) {
  return (
    <div className="space-y-1"><label htmlFor={id} className="text-[11px] text-muted-foreground">{label}</label>
      <select id={id} className={`${sel} w-full`} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option>{Array.from({ length: max }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}</select></div>
  );
}

function RiskView({ risk, settings, onClose, onEdit }: { risk: Risk; settings: RiskSettings; onClose: () => void; onEdit: () => void }) {
  const { t } = useTranslation("grc");
  const perms = useGrcPerms();
  const { data: history = [] } = useRiskAssessments(risk.id);
  const { data: actions = [] } = useRiskActions();
  const { data: links = [] } = useRiskControlLinks();
  const { data: controls = [] } = useControls();
  const assess = useAssessRisk(), setStatus = useSetRiskStatus(), saveAction = useSaveRiskAction(), link = useLinkRiskControl();
  // Une cotation hors de l'échelle actuelle n'est pas proposée : elle est à redonner.
  const inScale = (n: number | null) => (n && n <= settings.scale_max ? String(n) : "");
  const [a, setA] = useState({ l: inScale(risk.likelihood), i: inScale(risk.impact), rl: inScale(risk.residual_likelihood), ri: inScale(risk.residual_impact), notes: "" });
  const halfResidual = Boolean(a.rl) !== Boolean(a.ri);
  const [st, setSt] = useState({ status: "treating", treatment: (risk.treatment ?? "reduce") as Treatment, reason: "" });
  const [act, setAct] = useState({ title: "", owner: "", due: "" });
  const [ctl, setCtl] = useState("");
  const mine = actions.filter((x) => x.risk_id === risk.id);
  const linked = links.filter((l) => l.risk_id === risk.id).map((l) => controls.find((c) => c.id === l.control_id)).filter(Boolean);
  const closed = risk.status === "closed";
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
        <DialogHeader><DialogTitle className="text-sm">{risk.risk_code} — {risk.title}</DialogTitle>
          <DialogDescription className="text-xs">{risk.category} · {RISK_STATUS[risk.status][1]}{risk.treatment ? ` · ${t("risk.treatment_is", { value: TREATMENT[risk.treatment] })}` : ""}
            {risk.status_reason ? ` · ${t("risk.reason_is", { value: risk.status_reason })}` : ""}</DialogDescription></DialogHeader>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-xs" data-testid="risk-scores">
          <div className="bg-muted/30 rounded p-2">{t("risk.inherent_is")} <Score score={risk.last_assessed_at ? risk.risk_score : null} settings={settings} /></div>
          <div className="bg-muted/30 rounded p-2">{t("risk.residual_is")} <Score score={risk.residual_score} settings={settings} /></div>
          <div className="bg-muted/30 rounded p-2">{t("risk.owner_is")} {risk.owner ?? "—"}</div>
          <div className="bg-muted/30 rounded p-2">{t("risk.review_is")} {risk.review_date ?? "—"}</div>
        </div>
        {perms.risksAssess && !closed && (
          <section aria-label={t("risk.assess")} className="border border-border rounded-md p-2 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-6 gap-2 items-end">
            <Scale id="as-l" label={t("risk.likelihood_required")} value={a.l} onChange={(v) => setA({ ...a, l: v })} max={settings.scale_max} />
            <Scale id="as-i" label={t("risk.impact_required")} value={a.i} onChange={(v) => setA({ ...a, i: v })} max={settings.scale_max} />
            <Scale id="as-rl" label={t("risk.residual_likelihood")} value={a.rl} onChange={(v) => setA({ ...a, rl: v })} max={settings.scale_max} />
            <Scale id="as-ri" label={t("risk.residual_impact")} value={a.ri} onChange={(v) => setA({ ...a, ri: v })} max={settings.scale_max} />
            <div className="space-y-1"><label htmlFor="as-notes" className="text-[11px] text-muted-foreground">{t("shared.comment")}</label>
              <Input id="as-notes" className="h-8 text-xs" value={a.notes} onChange={(e) => setA({ ...a, notes: e.target.value })} /></div>
            <Button size="sm" disabled={!a.l || !a.i || halfResidual || assess.isPending} onClick={() => assess.mutate({ risk: risk.id, likelihood: Number(a.l), impact: Number(a.i),
              residual_likelihood: a.rl ? Number(a.rl) : null, residual_impact: a.ri ? Number(a.ri) : null, notes: a.notes })}>{t("risk.assess")}</Button>
            {halfResidual && <p className="col-span-full text-[11px] text-warning">{t("risk.residual_both")}</p>}
          </section>
        )}
        {perms.risksManage && (
          <section aria-label={t("shared.status")} className="flex flex-wrap items-end gap-2 border border-border rounded-md p-2">
            {closed ? <Button size="sm" variant="outline" onClick={() => setStatus.mutate({ risk: risk.id, status: "assessed" })}>{t("risk.reopen")}</Button> : <>
              <div className="space-y-1"><label htmlFor="st-status" className="text-[11px] text-muted-foreground">{t("risk.decision")}</label>
                <select id="st-status" className={sel} value={st.status} onChange={(e) => setSt({ ...st, status: e.target.value })}>
                  <option value="treating">{t("risk.treat")}</option><option value="accepted">{t("risk.accept")}</option><option value="closed">{t("risk.close")}</option></select></div>
              {st.status === "treating" && <div className="space-y-1"><label htmlFor="st-treat" className="text-[11px] text-muted-foreground">{t("risk.treatment")}</label>
                <select id="st-treat" className={sel} value={st.treatment} onChange={(e) => setSt({ ...st, treatment: e.target.value as Treatment })}>
                  {(["reduce", "avoid", "transfer"] as Treatment[]).map((v) => <option key={v} value={v}>{TREATMENT[v]}</option>)}</select></div>}
              <div className="space-y-1 flex-1 min-w-48"><label htmlFor="st-reason" className="text-[11px] text-muted-foreground">{t("shared.reason")}{st.status !== "treating" ? " *" : ""}</label>
                <Input id="st-reason" className="h-8 text-xs" value={st.reason} onChange={(e) => setSt({ ...st, reason: e.target.value })} /></div>
              <Button size="sm" disabled={setStatus.isPending || (st.status !== "treating" && !st.reason.trim())}
                onClick={() => setStatus.mutate({ risk: risk.id, status: st.status as Risk["status"], treatment: st.status === "treating" ? st.treatment : null, reason: st.reason })}>{t("risk.apply")}</Button>
            </>}
            <Button size="sm" variant="ghost" onClick={onEdit}>{t("risk.edit")}</Button>
          </section>
        )}
        <section aria-label={t("shared.actions")} className="text-xs space-y-1">
          <h4 className="font-medium">{t("risk.actions_title")}</h4>
          {mine.length === 0 && <p className="text-muted-foreground">{t("risk.no_action")}</p>}
          {mine.map((x) => (
            <div key={x.id} className="flex items-center gap-2 flex-wrap" data-testid="risk-action-row">
              <span className="flex-1">{x.title}{x.owner ? ` — ${x.owner}` : ""}</span>
              <span className={x.status === "open" && isOverdue(x.due_date, today()) ? "text-destructive" : "text-muted-foreground"}>{x.due_date ?? t("risk.no_due")}</span>
              <StatusBadge status={x.status === "done" ? "success" : x.status === "open" ? "warning" : "neutral"} label={x.status === "done" ? t("risk.done") : x.status === "open" ? t("risk.action_open") : t("risk.cancelled")} />
              {perms.risksManage && x.status === "open" && <>
                <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => saveAction.mutate({ id: x.id, risk_id: risk.id, status: "done" })}>{t("risk.done")}</Button>
                <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => saveAction.mutate({ id: x.id, risk_id: risk.id, status: "cancelled" })}>{t("risk.abandon")}</Button></>}
            </div>
          ))}
          {perms.risksManage && !closed && (
            <div className="flex flex-wrap items-end gap-2 pt-1">
              <Input aria-label={t("risk.new_action")} placeholder={t("risk.new_action")} className="h-8 text-xs w-64 max-w-full" value={act.title} onChange={(e) => setAct({ ...act, title: e.target.value })} />
              <Input aria-label={t("risk.action_owner")} placeholder={t("shared.owner")} className="h-8 text-xs w-40 max-w-full" value={act.owner} onChange={(e) => setAct({ ...act, owner: e.target.value })} />
              <Input aria-label={t("risk.action_due")} type="date" className="h-8 text-xs w-36 max-w-full" value={act.due} onChange={(e) => setAct({ ...act, due: e.target.value })} />
              <Button size="sm" variant="outline" className="h-8 text-xs gap-1" disabled={!act.title.trim() || saveAction.isPending}
                onClick={() => saveAction.mutate({ risk_id: risk.id, title: act.title.trim(), owner: act.owner, due_date: act.due }, { onSuccess: () => setAct({ title: "", owner: "", due: "" }) })}>
                <Plus className="w-3.5 h-3.5" /> {t("risk.add_action")}</Button>
            </div>
          )}
        </section>
        <section aria-label={t("shared.controls")} className="text-xs space-y-1">
          <h4 className="font-medium">{t("risk.covering")}</h4>
          {linked.length === 0 && <p className="text-muted-foreground">{t("risk.no_control")}</p>}
          {linked.map((c) => c && (
            <div key={c.id} className="flex items-center gap-2 flex-wrap"><span className="font-mono">{c.control_code}</span><span className="flex-1">{c.title}</span>
              <StatusBadge status={CONTROL_STATUS[c.status][0]} label={CONTROL_STATUS[c.status][1]} />
              {perms.risksManage && <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => link.mutate({ risk_id: risk.id, control_id: c.id, remove: true })}>{t("risk.unlink")}</Button>}</div>
          ))}
          {perms.risksManage && controls.length > 0 && (
            <div className="flex items-end gap-2 pt-1 flex-wrap">
              <select aria-label={t("risk.control_to_link")} className={`${sel} w-80`} value={ctl} onChange={(e) => setCtl(e.target.value)}>
                <option value="">{t("risk.choose_control")}</option>{controls.filter((c) => c.is_active && !linked.some((l) => l?.id === c.id)).map((c) => <option key={c.id} value={c.id}>{c.control_code} — {c.title}</option>)}</select>
              <Button size="sm" variant="outline" className="h-8 text-xs" disabled={!ctl} onClick={() => link.mutate({ risk_id: risk.id, control_id: ctl }, { onSuccess: () => setCtl("") })}>{t("risk.link")}</Button>
            </div>
          )}
        </section>
        <section aria-label={t("shared.history")} className="text-xs">
          <h4 className="font-medium mb-1">{t("risk.history")}</h4>
          <Table aria-label={t("risk.history_table")} className="w-full min-w-[28rem]"><thead><tr className="text-muted-foreground"><th className="text-left">{t("shared.date")}</th><th className="text-left">{t("risk.assessor")}</th><th className="text-right">{t("shared.inherent")}</th>
            <th className="text-right">{t("shared.residual")}</th><th className="text-left pl-3">{t("shared.comment")}</th></tr></thead>
            <tbody>{history.map((h) => (
              <tr key={h.id} className="border-t border-border/50" data-testid="risk-assessment-row"><td>{h.assessment_date}</td><td>{h.assessor || "—"}</td>
                <td className="text-right">{h.likelihood} × {h.impact} = <Score score={h.likelihood * h.impact} settings={settings} /></td>
                <td className="text-right">{h.residual_likelihood && h.residual_impact ? <>{h.residual_likelihood} × {h.residual_impact} = <Score score={h.residual_likelihood * h.residual_impact} settings={settings} /></> : "—"}</td>
                <td className="pl-3">{h.notes ?? ""}</td></tr>))}
              {history.length === 0 && <tr><td colSpan={5} className="text-muted-foreground py-1">{t("risk.not_assessed")}</td></tr>}</tbody></Table>
        </section>
      </DialogContent>
    </Dialog>
  );
}

export default function RiskTransactions() {
  const { t } = useTranslation("grc");
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") ?? "register") as "register" | "actions";
  const perms = useGrcPerms();
  const { data: risks = [], isLoading } = useRisks();
  const { data: actions = [] } = useRiskActions();
  const { data: settings } = useRiskSettings();
  const [q, setQ] = useState("");
  const [viewId, setViewId] = useState<string | null>(null);
  const [editing, setEditing] = useState<Risk | "new" | null>(null);
  const view = risks.find((r) => r.id === viewId) ?? null;
  const shown = risks.filter((r) => !q || `${r.risk_code} ${r.title} ${r.category} ${r.owner ?? ""}`.toLowerCase().includes(q.toLowerCase()));
  const byId = new Map(risks.map((r) => [r.id, r]));
  return (
    <PageShell>
      <Breadcrumb items={[{ label: t("shared.governance") }, { label: t("shared.risks"), href: "/risk" }, { label: t("shared.transactions") }]} />
      <GuidanceBanner title={t("risk_dashboard.register")} description={t("risk.guidance")} />
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <PageHeader title={<span className="inline-flex flex-wrap items-center gap-2">{t("risk.title")}</span>} />
        {perms.risksManage && <Button size="sm" className="gap-1" onClick={() => setEditing("new")}><Plus className="w-4 h-4" /> {t("risk.new")}</Button>}
      </div>
      <Tabs value={tab} onValueChange={(value) => setParams({ tab: value as typeof tab })}>
        <TabsList aria-label={t("risk.tabs")} className="mb-3">
        {([["register", t("risk.tab_register", { n: risks.length })], ["actions", t("risk.tab_actions", { n: actions.filter((a) => a.status === "open").length })]] as const).map(([k, l]) => (
          <TabsTrigger key={k} value={k} className="gap-1.5">{l}</TabsTrigger>
        ))}
      </TabsList>
        <TabsContent value={tab}>
      {isLoading || !settings ? <div className="flex justify-center py-12"><Loader2 className="w-5 h-5 animate-spin" /></div> : tab === "register" ? (
        <>
          <Input aria-label={t("risk.search")} placeholder={t("risk.search")} className="h-8 text-xs w-64 max-w-full" value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="card-elevated overflow-x-auto">
            <Table aria-label={t("risk_dashboard.register")} className="w-full text-xs min-w-[40rem]">
              <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{t("shared.code")}</th><th className="text-left">{t("shared.risk")}</th><th className="text-left">{t("shared.category")}</th><th className="text-left">{t("shared.owner")}</th>
                <th className="text-right">{t("shared.inherent")}</th><th className="text-right">{t("shared.residual")}</th><th className="text-left pl-3">{t("shared.status")}</th><th className="text-left">{t("shared.review")}</th></tr></thead>
              <tbody>
                {shown.length === 0 && <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">{t("risk.none")}</td></tr>}
                {shown.map((r) => (
                  <tr key={r.id} className="border-t border-border/50 hover:bg-muted/30 cursor-pointer" data-testid="risk-row" onClick={() => setViewId(r.id)}>
                    <td className="p-2 font-mono"><Button type="button" variant="link" size="sm" className="h-auto justify-start whitespace-normal p-0 text-left" onClick={(event) => { event.stopPropagation(); setViewId(r.id); }}>{r.risk_code}</Button></td><td>{r.title}</td><td>{r.category}</td><td>{r.owner ?? "—"}</td>
                    <td className="text-right"><Score score={r.last_assessed_at ? r.risk_score : null} settings={settings} /></td>
                    <td className="text-right"><Score score={r.residual_score} settings={settings} /></td>
                    <td className="pl-3"><StatusBadge status={RISK_STATUS[r.status][0]} label={RISK_STATUS[r.status][1]} /></td>
                    <td className={isOverdue(r.review_date, today()) && r.status !== "closed" ? "text-destructive" : ""}>{r.review_date ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </div>
        </>
      ) : (
        <div className="card-elevated overflow-x-auto">
          <Table aria-label={t("risk.actions_table")} className="w-full text-xs min-w-[28rem]">
            <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{t("shared.risk")}</th><th className="text-left">{t("shared.action")}</th><th className="text-left">{t("shared.owner")}</th><th className="text-left">{t("shared.due")}</th><th className="text-left">{t("shared.state")}</th></tr></thead>
            <tbody>
              {actions.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">{t("risk.no_action")}</td></tr>}
              {actions.map((a) => (
                <tr key={a.id} className="border-t border-border/50 hover:bg-muted/30 cursor-pointer" onClick={() => setViewId(a.risk_id)}>
                  <td className="p-2 font-mono">{byId.get(a.risk_id)?.risk_code}</td><td><Button type="button" variant="link" size="sm" className="h-auto justify-start whitespace-normal p-0 text-left" onClick={(event) => { event.stopPropagation(); setViewId(a.risk_id); }}>{a.title}</Button></td><td>{a.owner ?? "—"}</td>
                  <td className={a.status === "open" && isOverdue(a.due_date, today()) ? "text-destructive" : ""}>{a.due_date ?? "—"}</td>
                  <td>{a.status === "done" ? t("risk.done") : a.status === "open" ? t("risk.action_open") : t("risk.cancelled")}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
      {view && settings && <RiskView risk={view} settings={settings} onClose={() => setViewId(null)} onEdit={() => { setEditing(view); setViewId(null); }} />}
      {editing && <RiskDialog risk={editing === "new" ? null : editing} risks={risks} onClose={() => setEditing(null)} />}
      </TabsContent>
      </Tabs>
    </PageShell>
  );
}
