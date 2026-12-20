import { Table } from "@/components/ui/table";
import { useState } from "react";
import { ExportMenu } from "@/components/ExportMenu";
import { exportTable } from "@/lib/table-export";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge } from "@/components/StatusBadge";
import { supabase } from "@/integrations/supabase/client";
import { useMyAccess } from "@/hooks/use-my-access";
import { exportToCSV } from "@/lib/csv-export";
import { effectiveFramework, useCodePattern, useFrameworks, useOperationalChart } from "@/hooks/use-chart-frameworks";
import { apiPost, isApiEnabled } from "@/api/client";

import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
/*
 * Contrôle du plan comptable (V60, générique depuis V64) : anomalies calculées par la base contre le
 * référentiel du plan opérationnel, selon les règles de qualité activées pour la société (code hors plan,
 * classe / type, intitulé, doublon, parent, imputation automatique) et corrections non destructives :
 * remplacer par le compte du référentiel (l'ancien reste, désactivé, relié ; imputations redirigées),
 * reclasser le solde par une écriture OD nouvelle, créer les regroupements, rattacher les sous-comptes.
 */
type Issue = {
  account_id: string; code: string; name: string; severity: "error" | "warning" | "info"; issue: string; detail: string;
  suggested_code: string | null; suggested_name: string | null; suggested_type: string | null; lines: number;
};
const SEV: Record<string, [string, string]> = lazyValue(() => ({ error: ["error", tr("gl:chart_audit.erreur")], warning: ["warning", tr("gl:chart_audit.a_revoir")], info: ["neutral", tr("gl:chart_audit.information")] }));
const TYPES: [string, string][] = lazyValue(() => ([["asset", tr("gl:chart_audit.actif")], ["liability", tr("gl:chart_audit.passif")], ["equity", tr("gl:chart_audit.capitaux_propres")], ["revenue", tr("gl:chart_audit.produits")], ["expense", tr("gl:chart_audit.charges")]]));
const KEYS = ["chart-issues", "gl-accounts-full", "gl-accounts", "accounting-setup", "journal-entries"];

export function ChartOfAccountsAudit() {
  const qc = useQueryClient();
  const { data: access } = useMyAccess();
  const canFix = (access?.permissions ?? []).includes("accounting.chart");
  const { data: chart } = useOperationalChart();
  const { data: fw } = useFrameworks();
  const framework = fw?.frameworks.find((f) => f.code === effectiveFramework(chart));
  const label = framework?.short_label ?? framework?.name ?? tr("gl:chart_audit.du_referentiel");
  const codePattern = useCodePattern();
  const codeOk = (c: string) => c.length > 0 && (!codePattern || codePattern.test(c));
  const { data: issues = [], isLoading } = useQuery({
    queryKey: ["chart-issues"],
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiPost<any[]>("/api/v1/gl/charts/actions/chart_of_accounts_issues", {}), error: null }
        : await (supabase as any).rpc("chart_of_accounts_issues");
      if (error) throw error;
      return (data ?? []) as Issue[];
    },
  });
  const run = useMutation({
    mutationFn: async ({ fn, args }: { fn: string; args?: Record<string, unknown>; ok: string }) => {
      if (isApiEnabled()) return apiPost<any>(`/api/v1/gl/charts/actions/${fn}`, args ?? {});
      const { data, error } = await (supabase as any).rpc(fn, args ?? {});
      if (error) throw error;
      return data;
    },
    onSuccess: (data, v) => { for (const k of KEYS) qc.invalidateQueries({ queryKey: [k] }); toast.success(typeof data === "number" ? `${v.ok} : ${data}` : v.ok); },
    onError: (e: Error) => toast.error(e.message),
  });
  const [replace, setReplace] = useState<Issue | null>(null);
  const [form, setForm] = useState({ code: "", name: "", type: "asset" });
  const [reclass, setReclass] = useState<Issue | null>(null);
  const [reason, setReason] = useState("");
  const open = (i: Issue) => { setReplace(i); setForm({ code: i.suggested_code ?? "", name: i.suggested_name ?? i.name, type: i.suggested_type ?? "asset" }); };
  const count = (s: string) => issues.filter((i) => i.severity === s).length;

  return (
    <section aria-label={tr("gl:chart_audit.controle_du_plan_comptable")} className="card-elevated p-4 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h2 className="text-sm font-semibold">{tr("gl:chart_audit.controle")} {label} {tr("gl:chart_audit.du_plan_comptable")}</h2>
          <p className="text-xs text-muted-foreground" data-testid="chart-issues-summary">
            {isLoading ? tr("gl:chart_audit.analyse") : issues.length === 0 ? tr("gl:chart_audit.aucune_anomalie_plan_conforme_au_referentiel")
              : tr("gl:chart_audit.v0_erreur_s_v1_point_s_a", { v0: count("error"), v1: count("warning"), v2: count("info") })}
          </p>
          <p className="text-[11px] text-muted-foreground">{tr("gl:chart_audit.referentiel")} {framework ? `${framework.name}${chart?.framework_version ? ` (version ${chart.framework_version})` : ""}` : "…"}{framework && !framework.is_validated ? tr("gl:chart_audit.a_valider_par_l_expert_comptable") : ""}{tr("gl:chart_audit.regles_grand_livre_plans_et_referentiels_aucun")}</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          {canFix && <Button size="sm" variant="outline" className="h-8 text-xs" disabled={run.isPending}
            onClick={() => run.mutate({ fn: "create_syscohada_headings", ok: tr("gl:chart_audit.comptes_de_regroupement_crees") })}>{tr("gl:chart_audit.creer_les_comptes_de_regroupement")}</Button>}
          {canFix && <Button size="sm" variant="outline" className="h-8 text-xs" disabled={run.isPending}
            onClick={() => run.mutate({ fn: "link_gl_account_parents", ok: tr("gl:chart_audit.sous_comptes_rattaches") })}>{tr("gl:chart_audit.rattacher_les_sous_comptes")}</Button>}
          <ExportMenu size="sm" variant="outline" className="h-8 text-xs" disabled={issues.length === 0} onPick={(f) => exportTable(f, issues.map((i) => ({
            code: i.code, intitule: i.name, gravite: SEV[i.severity]?.[1] ?? i.severity, anomalie: i.issue, detail: i.detail,
            proposition: i.suggested_code ? `${i.suggested_code} ${i.suggested_name ?? ""}` : "", lignes: i.lines,
          })), [{ key: "code", header: tr("gl:chart_audit.compte") }, { key: "intitule", header: tr("gl:chart_audit.intitule") }, { key: "gravite", header: tr("gl:chart_audit.gravite") },
            { key: "anomalie", header: tr("gl:chart_audit.anomalie") }, { key: "detail", header: tr("gl:chart_audit.detail") }, { key: "proposition", header: tr("gl:chart_audit.correction_proposee") },
            { key: "lignes", header: tr("gl:chart_audit.lignes_d_ecriture") }], "controle-plan-comptable")}>{tr("gl:chart_audit.exporter")}</ExportMenu>
        </div>
      </div>
      {issues.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-border max-h-96 overflow-y-auto">
          <Table aria-label={tr("gl:chart_audit.controle_du_plan_comptable_2")} className="w-full text-xs">
            <thead className="sticky top-0 bg-card"><tr className="text-muted-foreground border-b border-border">
              <th className="text-left p-2">{tr("gl:chart_audit.compte")}</th><th className="text-left">{tr("gl:chart_audit.gravite")}</th><th className="text-left">{tr("gl:chart_audit.anomalie")}</th>
              <th className="text-left">{tr("gl:chart_audit.correction_proposee")}</th><th className="text-right">{tr("gl:chart_audit.lignes")}</th><th />
            </tr></thead>
            <tbody>
              {issues.map((i, n) => (
                <tr key={`${i.account_id}-${i.issue}-${n}`} data-testid="chart-issue-row" className="border-b border-border/50 align-top">
                  <td className="p-2"><span className="font-mono">{i.code}</span> {i.name}</td>
                  <td><StatusBadge status={SEV[i.severity]?.[0] ?? "neutral"} label={SEV[i.severity]?.[1] ?? i.severity} /></td>
                  <td><p className="font-medium">{i.issue}</p><p className="text-muted-foreground">{i.detail}</p></td>
                  <td>{i.suggested_code ? <><span className="font-mono">{i.suggested_code}</span> {i.suggested_name}</> : "—"}</td>
                  <td className="text-right tabular-nums">{i.lines}</td>
                  <td className="whitespace-nowrap pl-2">{canFix && i.suggested_code && (
                    <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => open(i)}>{tr("gl:chart_audit.remplacer")}</Button>)}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}

      {replace && (
        <Dialog open onOpenChange={(o) => { if (!o) setReplace(null); }}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle className="text-sm">{tr("gl:chart_audit.remplacer_le_compte")} {replace.code} {tr("gl:chart_audit.texte")} {replace.name} {tr("gl:chart_audit.texte_2")}</DialogTitle>
              <DialogDescription className="text-xs">
                {tr("gl:chart_audit.le_compte_du_referentiel_est_cree_ou")} {replace.lines > 0 ? tr("gl:chart_audit.il_porte_lines_ligne_s_d_ecriture", { lines: replace.lines }) : tr("gl:chart_audit.il_n_a_aucune_ecriture")}
              </DialogDescription>
            </DialogHeader>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5"><Label className="text-xs" htmlFor="repl-code">{tr("gl:chart_audit.code")} {label}</Label>
                <Input id="repl-code" className="h-8 text-xs font-mono" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.trim() })} /></div>
              <div className="col-span-1 sm:col-span-2 space-y-1.5"><Label className="text-xs" htmlFor="repl-name">{tr("gl:chart_audit.intitule")}</Label>
                <Input id="repl-name" className="h-8 text-xs" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></div>
              <div className="col-span-1 sm:col-span-3 space-y-1.5"><Label className="text-xs" htmlFor="repl-type">{tr("gl:chart_audit.type")}</Label>
                <select id="repl-type" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                  {TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select></div>
            </div>
            <DialogFooter>
              <Button variant="outline" size="sm" onClick={() => setReplace(null)}>{tr("gl:chart_audit.annuler")}</Button>
              <Button size="sm" disabled={!codeOk(form.code) || run.isPending}
                onClick={() => run.mutate({ fn: "replace_gl_account", args: { _account_id: replace.account_id, _new_code: form.code, _new_name: form.name, _new_type: form.type },
                  ok: tr("gl:chart_audit.compte_code_remplace_par_code1", { code: replace.code, code1: form.code }) }, { onSuccess: () => { const i = replace; setReplace(null); if (i.lines > 0) { setReclass(i); setReason(tr("gl:chart_audit.mise_en_conformite_label", { label: label })); } } })}>
                {tr("gl:chart_audit.remplacer")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {reclass && (
        <Dialog open onOpenChange={(o) => { if (!o) setReclass(null); }}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle className="text-sm">{tr("gl:chart_audit.reclasser_le_solde_du_compte")} {reclass.code}</DialogTitle>
              <DialogDescription className="text-xs">{tr("gl:chart_audit.ecriture_od_nouvelle_datee_du_jour_qui")}</DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5"><Label className="text-xs" htmlFor="recl-reason">{tr("gl:chart_audit.motif_obligatoire")}</Label>
              <Input id="recl-reason" className="h-8 text-xs" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
            <DialogFooter>
              <Button variant="outline" size="sm" onClick={() => setReclass(null)}>{tr("gl:chart_audit.plus_tard")}</Button>
              <Button size="sm" disabled={!reason.trim() || run.isPending}
                onClick={() => run.mutate({ fn: "reclassify_gl_account_balance", args: { _account_id: reclass.account_id, _entry_date: new Date().toISOString().slice(0, 10), _reason: reason.trim() },
                  ok: tr("gl:chart_audit.solde_reclasse_ecriture_od") }, { onSuccess: () => setReclass(null) })}>{tr("gl:chart_audit.reclasser")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
