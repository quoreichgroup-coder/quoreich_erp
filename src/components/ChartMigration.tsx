import { LedgerList, RIGHT, text } from "@/components/ledger-grid";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { StatusBadge } from "@/components/StatusBadge";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { useTenantId } from "@/hooks/use-tenant";
import { useMyAccess } from "@/hooks/use-my-access";
import { useChartMappings } from "@/hooks/use-chart-mappings";
import { useImportSettings, useSaveImportSettings } from "@/hooks/use-chart-import";
import { ExportButtons } from "@/components/ExportButtons";
import { cn } from "@/lib/utils";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";

import { tr } from "@/i18n";
import { formatDate, formatDateTime, formatNumber } from "@/lib/locale-format";
import { lazyValue } from "@/i18n/lazy-value";
/*
 * Migration du plan opérationnel (V67, lot PC-6) : à partir d'une correspondance validée, simulation
 * obligatoire (rien n'est écrit), puis application par une autre personne : comptes créés, une OD de
 * reclassement datée, rôles redirigés, anciens comptes conservés et reliés, référentiel mis à jour.
 */
type PlanRow = {
  source_code?: string; source_name?: string; target_code?: string; target_name?: string; ratio?: number; action?: "same" | "create" | "reuse";
  balance?: number; moved?: number; roles?: string | null; problem?: string | null;
};
type Migration = {
  id: string; mapping_id: string; migration_date: string; reason: string; status: "simulated" | "applied" | "cancelled"; plan: PlanRow[]; blocking: number;
  entry_id: string | null; simulated_by: string; simulated_at: string; applied_by: string | null; applied_at: string | null;
};
const ACTION: Record<string, string> = lazyValue(() => ({ same: tr("gl:chart_migration.inchange_meme_code"), create: tr("gl:chart_migration.compte_cree"), reuse: tr("gl:chart_migration.compte_existant") }));
const STATUS: Record<string, [string, string]> = lazyValue(() => ({ simulated: ["warning", tr("gl:chart_migration.simulee")], applied: ["success", tr("gl:chart_migration.appliquee")], cancelled: ["neutral", tr("gl:chart_migration.annulee")] }));
const fmt = (n: number | undefined) => formatNumber(Number(n || 0), { maximumFractionDigits: 2 });
const db = supabase as any;
const KEYS = ["chart-migrations", "gl-accounts", "gl-accounts-full", "chart-issues", "journal-entries", "accounting-setup", "operational-chart"];

function useMigrations() {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: ["chart-migrations", tenantId],
    enabled: !!tenantId,
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<Migration[]>("/api/v1/gl/charts/migrations");
      const { data, error } = await db.from("chart_migrations").select("*").eq("tenant_id", tenantId).order("simulated_at", { ascending: false }).limit(30);
      if (error) throw error;
      return (data ?? []) as Migration[];
    },
  });
}
function useRpc<V>(name: string, args: (v: V) => Record<string, unknown>, ok: (d: any) => string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: V) => {
      if (isApiEnabled()) return apiPost<any>(`/api/v1/gl/charts/actions/${name}`, args(v));
      const { data, error } = await db.rpc(name, args(v)); if (error) throw error; return data;
    },
    onSuccess: (d) => { for (const k of KEYS) qc.invalidateQueries({ queryKey: [k] }); toast.success(ok(d)); },
    onError: (e: Error) => toast.error(e.message),
  });
}

export function ChartMigration() {
  const { user } = useAuth();
  const { data: access } = useMyAccess();
  const perms = access?.permissions ?? [];
  const canMigrate = perms.includes("accounting.reclassify");
  const canAdmin = perms.includes("accounting.chart_admin");
  const { data: mappings = [] } = useChartMappings();
  const validated = mappings.filter((m) => m.status === "validated");
  const { data: migrations = [] } = useMigrations();
  const { data: settings } = useImportSettings();
  const saveSettings = useSaveImportSettings();
  const [f, setF] = useState({ mapping: "", date: new Date().toISOString().slice(0, 10), reason: "" });
  const [selected, setSelected] = useState<string | null>(null);
  const simulate = useRpc("simulate_chart_migration", (v: typeof f) => ({ _mapping: v.mapping, _date: v.date, _reason: v.reason }), () => tr("gl:chart_migration.simulation_enregistree_rien_n_a_ete_modifie"));
  const apply = useRpc("apply_chart_migration", (id: string) => ({ _migration: id }), (d) => tr("gl:chart_migration.migration_appliquee_v0_compte_s_remplace_s", { v0: d?.comptes_remplaces ?? 0, v1: d?.roles_rediriges ?? 0 }));
  const cancel = useRpc("cancel_chart_migration", (id: string) => ({ _migration: id }), () => tr("gl:chart_migration.simulation_annulee"));
  const current = migrations.find((m) => m.id === selected) ?? migrations.find((m) => m.status === "simulated") ?? null;
  const strict = settings?.migration_second_person ?? true;

  if (!canMigrate) return <p className="text-xs text-muted-foreground">{tr("gl:chart_migration.acces_reserve_droit_migrer_le_plan_comptable")}</p>;
  return (
    <div className="space-y-3">
      {settings && (
        <section aria-label={tr("gl:chart_migration.parametres_de_migration")} className="bg-card border border-border rounded-lg p-3 text-xs">
          <label className="flex items-center gap-2"><Switch aria-label={tr("gl:chart_migration.migration_appliquee_par_une_autre_personne")} checked={strict} disabled={!canAdmin || saveSettings.isPending}
            onCheckedChange={(v) => saveSettings.mutate({ ...settings, migration_second_person: v })} />{tr("gl:chart_migration.la_migration_est_appliquee_par_une_autre")}</label>
        </section>
      )}
      <section aria-label={tr("gl:chart_migration.nouvelle_simulation")} className="card-elevated p-4 space-y-2">
        <h2 className="text-sm font-semibold">{tr("gl:chart_migration.simuler_une_migration")}</h2>
        <p className="text-[11px] text-muted-foreground">{tr("gl:chart_migration.a_partir_d_une_correspondance_validee_la")}</p>
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1"><Label className="text-xs" htmlFor="mig-mapping">{tr("gl:chart_migration.correspondance_validee")}</Label>
            <select id="mig-mapping" className="h-8 rounded-md border border-input bg-background px-2 text-xs w-64" value={f.mapping} onChange={(e) => setF({ ...f, mapping: e.target.value })}>
              <option value="">{tr("gl:chart_migration.choisir")}</option>
              {validated.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select></div>
          <div className="space-y-1"><Label className="text-xs" htmlFor="mig-date">{tr("gl:chart_migration.date_de_migration")}</Label>
            <Input id="mig-date" type="date" className="h-8 text-xs w-40" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></div>
          <div className="space-y-1"><Label className="text-xs" htmlFor="mig-reason">{tr("gl:chart_migration.motif")}</Label>
            <Input id="mig-reason" className="h-8 text-xs w-64" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></div>
          <Button size="sm" className="h-8 text-xs" disabled={!f.mapping || !f.date || !f.reason.trim() || simulate.isPending}
            onClick={() => simulate.mutate(f, { onSuccess: (id) => setSelected(String(id)) })}>{tr("gl:chart_migration.simuler_la_migration")}</Button>
        </div>
        {validated.length === 0 && <p className="text-[11px] text-muted-foreground">{tr("gl:chart_migration.aucune_correspondance_validee_onglet_corresponda")}</p>}
      </section>

      {current && (
        <section aria-label={tr("gl:chart_migration.simulation")} className="card-elevated p-4 space-y-2">
          <div className="flex items-start justify-between gap-2 flex-wrap">
            <div>
              <h2 className="text-sm font-semibold">{mappings.find((m) => m.id === current.mapping_id)?.name ?? tr("gl:chart_migration.migration")} {tr("gl:chart_migration.au")} {formatDate(current.migration_date)}</h2>
              <p className="text-xs text-muted-foreground" data-testid="migration-summary">
                <StatusBadge status={STATUS[current.status][0]} label={STATUS[current.status][1]} /> {current.reason} · {current.plan.filter((p) => p.action === "create").length} {tr("gl:chart_migration.compte_s_a_creer")}
                {" "}{new Set(current.plan.filter((p) => p.action !== "same" && p.source_code).map((p) => p.source_code)).size} {tr("gl:chart_migration.compte_s_remplace_s")} {current.blocking} {tr("gl:chart_migration.anomalie_s_bloquante_s")}
              </p>
              {current.status === "simulated" && strict && current.simulated_by === user?.id && <p className="text-[11px] text-muted-foreground">{tr("gl:chart_migration.vous_avez_simule_cette_migration_une_autre")}</p>}
            </div>
            <div className="flex gap-2 flex-wrap">
              <ExportButtons label={tr("gl:chart_migration.exporter_la_simulation")} filename="simulation-migration-plan" sheetName="Simulation"
                rows={current.plan.map((p) => ({ source: p.source_code ?? "", sourceName: p.source_name ?? "", cible: p.target_code ?? "", cibleName: p.target_name ?? "",
                  action: p.action ? ACTION[p.action] : "", cle: p.ratio != null ? Number(p.ratio) : "", solde: p.balance != null ? Number(p.balance) : "",
                  reclasse: p.moved != null ? Number(p.moved) : "", roles: p.roles ?? "", probleme: p.problem ?? "" }))}
                columns={[{ key: "source", header: tr("gl:chart_migration.compte_source"), width: 14 }, { key: "sourceName", header: tr("gl:chart_migration.intitule_source"), width: 36 }, { key: "cible", header: tr("gl:chart_migration.compte_cible"), width: 14 },
                  { key: "cibleName", header: tr("gl:chart_migration.intitule_cible"), width: 36 }, { key: "action", header: tr("gl:chart_migration.action"), width: 22 }, { key: "cle", header: tr("gl:chart_migration.cle_2"), width: 10 },
                  { key: "solde", header: tr("gl:chart_migration.solde_a_la_date"), width: 16 }, { key: "reclasse", header: tr("gl:chart_migration.montant_reclasse"), width: 16 }, { key: "roles", header: tr("gl:chart_migration.roles_rediriges"), width: 24 },
                  { key: "probleme", header: tr("gl:chart_migration.anomalie"), width: 40 }]} />
              {current.status === "simulated" && <Button size="sm" variant="outline" className="h-8 text-xs" disabled={cancel.isPending} onClick={() => cancel.mutate(current.id)}>{tr("gl:chart_migration.annuler_la_simulation")}</Button>}
              {current.status === "simulated" && <Button size="sm" className="h-8 text-xs" disabled={current.blocking > 0 || (strict && current.simulated_by === user?.id) || apply.isPending}
                onClick={() => apply.mutate(current.id)}>{tr("gl:chart_migration.appliquer_la_migration")}</Button>}
            </div>
          </div>
          <LedgerList<(typeof current.plan)[number]> id="gl-migration-plan" rows={current.plan} rowKey={(p) => `${p.source_code}-${p.target_code}-${current.plan.indexOf(p)}`} testId="migration-plan" rowTestId="migration-plan-row" scope={current.id}
            label={tr("gl:chart_migration.au")} empty="—"
            columns={[
              { key: "source", label: tr("gl:chart_migration.compte_source"), kind: "primary", text: (p) => `${p.source_code} ${p.source_name}`, cell: (p) => <><span className="font-mono">{p.source_code}</span> {p.source_name}</> },
              { key: "target", label: tr("gl:chart_migration.compte_cible"), wide: true, text: (p) => `${p.target_code ?? ""} ${p.target_name ?? ""}`, cell: (p) => <><span className="font-mono">{p.target_code}</span> {p.target_name}</> },
              text("action", tr("gl:chart_migration.action"), (p) => (p.action ? ACTION[p.action] : ""), { filter: "values" }),
              { key: "ratio", label: tr("gl:chart_migration.cle"), ...RIGHT, text: (p) => p.ratio != null ? `${fmt(p.ratio)} %` : "", sort: (p) => Number(p.ratio ?? 0) },
              { key: "balance", label: tr("gl:chart_migration.solde"), ...RIGHT, text: (p) => p.balance != null ? fmt(p.balance) : "", sort: (p) => Number(p.balance ?? 0) },
              { key: "moved", label: tr("gl:chart_migration.reclasse"), ...RIGHT, text: (p) => p.moved != null ? fmt(p.moved) : "", sort: (p) => Number(p.moved ?? 0) },
              text("roles", tr("gl:chart_migration.roles"), (p) => (p.roles == null ? "" : String(p.roles))),
              { key: "problem", label: tr("gl:chart_migration.anomalie"), filter: "values", text: (p) => p.problem, cell: (p) => <span className={cn(p.problem && "text-destructive")}>{p.problem ?? ""}</span> },
            ]} />
        </section>
      )}

      {migrations.length > 0 && (
        <section aria-label={tr("gl:chart_migration.historique_des_migrations")} className="card-elevated min-w-0">
          <LedgerList<(typeof migrations)[number]> id="gl-migrations" rows={migrations} rowKey={(m) => m.id} rowTestId="migration-row" onRow={(m) => setSelected(m.id)} rowClass={(m) => (current?.id === m.id ? "bg-primary/5" : undefined)}
            label={tr("gl:chart_migration.historique_des_migrations")} empty="—"
            columns={[
              { key: "simulated", label: tr("gl:chart_migration.simulee_le"), cellClassName: "tabular-nums md:whitespace-nowrap", text: (m) => formatDateTime(m.simulated_at), sort: (m) => m.simulated_at },
              { key: "date", label: tr("gl:chart_migration.date_de_migration"), kind: "primary", text: (m) => formatDate(m.migration_date), sort: (m) => m.migration_date, cell: (m) => <Button type="button" variant="link" className="h-auto min-h-11 max-w-full justify-start whitespace-normal p-0 text-left md:min-h-0 md:whitespace-nowrap" onClick={(event) => { event.stopPropagation(); setSelected(m.id); }}>{formatDate(m.migration_date)}</Button> },
              text("reason", tr("gl:chart_migration.motif"), (m) => m.reason, { wide: true }),
              { key: "status", label: tr("gl:chart_migration.etat"), filter: "values", text: (m) => STATUS[m.status][1], cell: (m) => <StatusBadge status={STATUS[m.status][0]} label={STATUS[m.status][1]} /> },
            ]} />
        </section>
      )}
    </div>
  );
}
