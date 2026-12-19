import { GlOpeningImport } from "@/components/GlOpeningImport";
import { GlTransferModulePanel } from "@/components/GlTransferPanel";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Table } from "@/components/ui/table";
import { PageHeader } from "@/components/PageHeader";
import { useEffect, useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BookOpen, Calendar, FileText, Globe, Landmark, Loader2, ShieldCheck, Printer, Upload } from "lucide-react";
import { ModulePostingSettings } from "@/components/AccountSets";
import { FiscalCalendarPanel } from "@/components/FiscalCalendarPanel";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { useMyAccess } from "@/hooks/use-my-access";
import { GLDocumentSettingsPanel } from "@/components/GLBooks";
import { DISABLEABLE_CHECKS, useGlControlSettings, useSaveGlControlSettings, type GlControlSettings } from "@/hooks/use-gl-controls";
import { cn } from "@/lib/utils";
import { apiGet, isApiEnabled } from "@/api/client";

/*
 * Paramètres du grand livre : comptabilisation (rôles et jeux de comptes), contrôles (V106), journaux et
 * numérotation des pièces (V38, lecture : la base numérote sans trou par journal et par année),
 * calendrier fiscal (V33) et devise fonctionnelle de la société. Aucune valeur de démonstration.
 */
const tabs = [
  { id: "posting", label: "Comptabilisation", icon: Landmark },
  { id: "controls", label: "Contrôles", icon: ShieldCheck },
  { id: "journals", label: "Journaux et numérotation", icon: BookOpen },
  { id: "fiscal", label: "Calendrier fiscal", icon: Calendar },
  { id: "opening", label: "Reprise des soldes", icon: Upload },
  { id: "currency", label: "Devise", icon: Globe },
  { id: "print", label: "Impression", icon: Printer },
] as const;
type Tab = (typeof tabs)[number]["id"];
const db = supabase as any;

function ControlsSettings() {
  const q = useGlControlSettings();
  const save = useSaveGlControlSettings();
  const { data: access } = useMyAccess();
  const can = (access?.permissions ?? []).includes("accounting.controls");
  const [f, setF] = useState<GlControlSettings | null>(null);
  useEffect(() => { if (q.data && !f) setF(q.data); }, [q.data, f]);
  if (q.isLoading || !f) return <div className="p-6"><Loader2 className="w-4 h-4 animate-spin" /></div>;
  const n = (v: string) => (v.trim() === "" ? null : Number(v.replace(",", ".")));
  const toggle = (code: string) => setF({ ...f, disabled_checks: f.disabled_checks.includes(code) ? f.disabled_checks.filter((c) => c !== code) : [...f.disabled_checks, code] });
  return (
    <section className="bg-card border border-border rounded-lg p-5 space-y-4 max-w-3xl" data-testid="gl-control-settings">
      <h3 className="text-sm font-semibold">Contrôles du grand livre</h3>
      <p className="text-xs text-muted-foreground">Aucun seuil n'est imposé : un champ vide désactive le contrôle correspondant. Les écritures déséquilibrées ou sans ligne sont toujours signalées.</p>
      <div className="grid sm:grid-cols-2 gap-4">
        <div className="space-y-1"><label htmlFor="ctl-large" className="block text-xs font-medium">Signaler les écritures à partir de (montant)</label>
          <Input id="ctl-large" inputMode="decimal" className="h-8 text-xs" disabled={!can} value={f.large_entry_threshold ?? ""} placeholder="vide = désactivé"
            onChange={(e) => setF({ ...f, large_entry_threshold: n(e.target.value) })} /></div>
        <div className="space-y-1"><label htmlFor="ctl-dup" className="block text-xs font-medium">Fenêtre de recherche des doublons (jours)</label>
          <Input id="ctl-dup" type="number" min={0} max={60} className="h-8 text-xs" disabled={!can} value={f.duplicate_window_days}
            onChange={(e) => setF({ ...f, duplicate_window_days: Number(e.target.value || 0) })} /></div>
        <div className="space-y-1"><label htmlFor="ctl-back" className="block text-xs font-medium">Écart maximal date de pièce → comptabilisation (jours)</label>
          <Input id="ctl-back" type="number" min={1} max={366} className="h-8 text-xs" disabled={!can} value={f.backdating_days ?? ""} placeholder="vide = désactivé"
            onChange={(e) => setF({ ...f, backdating_days: n(e.target.value) })} /></div>
        <div className="space-y-1"><label htmlFor="ctl-tol" className="block text-xs font-medium">Tolérance de concordance des livres (montant)</label>
          <Input id="ctl-tol" inputMode="decimal" className="h-8 text-xs" disabled={!can} value={f.subledger_tolerance}
            onChange={(e) => setF({ ...f, subledger_tolerance: n(e.target.value) ?? 0 })} /></div>
      </div>
      <fieldset className="space-y-2 border-t border-border pt-3" data-testid="gl-manual-approval">
        <legend className="text-xs font-medium">Approbation des écritures manuelles</legend>
        <label className="flex items-center gap-2 text-xs"><input id="ctl-approval" type="checkbox" disabled={!can} checked={f.manual_approval}
          onChange={(e) => setF({ ...f, manual_approval: e.target.checked })} /> Une autre personne approuve les écritures manuelles avant leur comptabilisation</label>
        {f.manual_approval && (
          <div className="space-y-1 max-w-xs"><label htmlFor="ctl-approval-threshold" className="block text-xs font-medium">À partir du montant</label>
            <Input id="ctl-approval-threshold" inputMode="decimal" className="h-8 text-xs" disabled={!can} value={f.manual_approval_threshold ?? ""}
              placeholder="vide = toutes les écritures manuelles" onChange={(e) => setF({ ...f, manual_approval_threshold: n(e.target.value) })} /></div>
        )}
        <p className="text-[11px] text-muted-foreground">L'auteur soumet ; un titulaire du droit « accounting.approve_entry » autre que lui approuve (l'écriture est alors comptabilisée) ou rejette avec un motif.</p>
      </fieldset>
      <fieldset className="space-y-2 border-t border-border pt-3" data-testid="gl-close-blocking">
        <legend className="text-xs font-medium">Clôture mensuelle</legend>
        <label className="flex items-center gap-2 text-xs"><input id="ctl-close-blocking" type="checkbox" disabled={!can} checked={f.close_checklist_blocking}
          onChange={(e) => setF({ ...f, close_checklist_blocking: e.target.checked })} /> Une anomalie critique bloque la clôture ; les exceptions non critiques doivent être justifiées</label>
        <p className="text-[11px] text-muted-foreground">Décoché : la clôture passe et garde quand même la photographie des contrôles. Les brouillons, les passages au grand livre en attente et l'ordre de clôture restent bloquants.</p>
      </fieldset>
      <fieldset className="space-y-1">
        <legend className="text-xs font-medium mb-1">Contrôles actifs</legend>
        <div className="grid sm:grid-cols-2 gap-1">
          {DISABLEABLE_CHECKS.map(([code, label]) => (
            <label key={code} className="flex items-center gap-2 text-xs"><input type="checkbox" disabled={!can} checked={!f.disabled_checks.includes(code)} onChange={() => toggle(code)} /> {label}</label>
          ))}
        </div>
      </fieldset>
      {can ? <Button size="sm" className="text-xs" disabled={save.isPending} onClick={() => save.mutate(f)}>Enregistrer</Button>
        : <p className="text-[11px] text-muted-foreground">Modification réservée au droit « accounting.controls ».</p>}
    </section>
  );
}

function JournalsAndNumbering() {
  const { data: tenantId } = useTenantId();
  const q = useQuery({
    queryKey: ["gl-journals-numbering", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async () => {
      const [j, c] = await Promise.all([
        isApiEnabled() ? apiGet<any>("/api/v1/gl/journals").then((r) => ({ data: r.journals, error: null })) : db.from("accounting_journals").select("code, label, sort_order").order("sort_order"),
        isApiEnabled() ? apiGet<any>("/api/v1/gl/journals").then((r) => ({ data: r.counters, error: null })) : db.from("journal_piece_counters").select("journal_code, year, last_value").eq("tenant_id", tenantId).order("year", { ascending: false }),
      ]);
      if (j.error) throw j.error;
      if (c.error) throw c.error;
      return { journals: (j.data ?? []) as { code: string; label: string }[], counters: (c.data ?? []) as { journal_code: string; year: number; last_value: number }[] };
    },
  });
  if (q.isLoading) return <div className="p-6"><Loader2 className="w-4 h-4 animate-spin" /></div>;
  if (q.isError) return <p className="text-xs text-destructive" role="alert">{(q.error as Error).message}</p>;
  const year = new Date().getFullYear();
  return (
    <section className="bg-card border border-border rounded-lg max-w-3xl" data-testid="gl-journals">
      <div className="p-3 border-b border-border">
        <h3 className="text-sm font-semibold">Journaux et numérotation des pièces</h3>
        <p className="text-xs text-muted-foreground">Journaux auxiliaires SYSCOHADA. Chaque écriture reçoit son journal d'après son origine et un numéro de pièce continu par journal et par année (format JOURNAL-AAAA-NNNNNN), attribué par la base : il ne se saisit pas.</p>
      </div>
      <Table aria-label="Journaux et numérotation des pièces" className="w-full text-xs">
        <thead><tr className="bg-muted/30 text-muted-foreground"><th className="px-3 py-2 text-left">Code</th><th className="text-left">Journal</th><th className="text-right">Dernière pièce {year}</th><th className="text-left pl-3">Prochaine pièce</th></tr></thead>
        <tbody>
          {q.data!.journals.map((j) => {
            const c = q.data!.counters.find((x) => x.journal_code === j.code && x.year === year);
            const next = (c?.last_value ?? 0) + 1;
            return (
              <tr key={j.code} className="border-t border-border/50"><td className="px-3 py-2 font-mono">{j.code}</td><td>{j.label}</td>
                <td className="text-right tabular-nums">{c ? `${j.code}-${year}-${String(c.last_value).padStart(6, "0")}` : "—"}</td>
                <td className="pl-3 font-mono">{`${j.code}-${year}-${String(next).padStart(6, "0")}`}</td></tr>
            );
          })}
        </tbody>
      </Table>
    </section>
  );
}

function Currency() {
  const { data: tenantId } = useTenantId();
  const q = useQuery({
    queryKey: ["tenant-currency", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async () => {
      const { data, error } = isApiEnabled() ? { data: await apiGet<any>("/api/v1/tenant"), error: null } : await db.from("tenants").select("currency").eq("id", tenantId).single();
      if (error) throw error;
      return (data?.currency as string) ?? null;
    },
  });
  return (
    <section className="bg-card border border-border rounded-lg p-5 space-y-2 max-w-2xl" data-testid="gl-currency">
      <h3 className="text-sm font-semibold">Devise fonctionnelle</h3>
      <p className="text-sm"><span className="font-mono font-semibold">{q.data ?? "—"}</span> : devise de tenue de la comptabilité de la société.</p>
      <p className="text-xs text-muted-foreground">Les pièces en devise étrangère sont converties au cours du jour de la pièce. Cours publiés par la BCEAO, cours propres à la société et réévaluation de fin de période : <Link className="text-primary underline" to="/settings?tab=currency">Paramètres → Devises et cours</Link>.</p>
    </section>
  );
}

export default function GLSettings() {
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab") as Tab | null;
  const activeTab: Tab = asked && tabs.some((t) => t.id === asked) ? asked : "posting";
  const setTab = (t: Tab) => setParams((p) => { p.set("tab", t); return p; }, { replace: true });

  return (
    <PageShell>
      <Breadcrumb items={[{ label: "Comptabilité et finance" }, { label: "Grand livre", href: "/journal" }, { label: "Paramètres" }]} />
      <PageHeader title="Paramètres du grand livre" />
      <GuidanceBanner title="Paramètres du grand livre" description="Comptabilisation par rôle et par jeu de comptes, contrôles, journaux et numérotation, calendrier fiscal, devise et impression des pièces comptables." />
      <Tabs value={activeTab} onValueChange={(value) => setTab(value as Tab)} className="min-w-0 space-y-4">
      <TabsList aria-label="Vues du module" className="flex gap-1 border-b border-border overflow-x-auto max-w-full" role="tablist">
        {tabs.map((t) => (
          <TabsTrigger value={t.id} key={t.id}
            className={cn("flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 whitespace-nowrap",
              activeTab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            <t.icon className="w-3.5 h-3.5" />{t.label}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="posting">{activeTab === "posting" && <div className="flex flex-col gap-4"><ModulePostingSettings kinds={["customer", "supplier", "item"]} lock /><GlTransferModulePanel /></div>}</TabsContent>
      <TabsContent value="controls">{activeTab === "controls" && <ControlsSettings />}</TabsContent>
      <TabsContent value="journals">{activeTab === "journals" && <JournalsAndNumbering />}</TabsContent>
      <TabsContent value="opening">{activeTab === "opening" && <GlOpeningImport />}</TabsContent>
      <TabsContent value="fiscal">{activeTab === "fiscal" && <div className="max-w-5xl"><FiscalCalendarPanel /></div>}</TabsContent>
      <TabsContent value="currency">{activeTab === "currency" && <Currency />}</TabsContent>
      <TabsContent value="print">{activeTab === "print" && <GLDocumentSettingsPanel />}</TabsContent>
      <p className="text-[11px] text-muted-foreground flex items-center gap-1"><FileText className="w-3 h-3" /> Ces réglages valent pour toute la société.</p>

      </Tabs>
    </PageShell>
  );
}
