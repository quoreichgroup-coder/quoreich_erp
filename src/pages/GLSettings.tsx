import { GlOpeningImport } from "@/components/GlOpeningImport";
import { GlJournalSettings } from "@/components/GlJournalSettings";
import { GlTransferModulePanel } from "@/components/GlTransferPanel";
import { GLSetupChecklist } from "@/components/GLSetupChecklist";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { PageHeader } from "@/components/PageHeader";
import { useEffect, useState } from "react";
import { useSearchParams, Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { PageShell } from "@/components/PageShell";
import { Breadcrumb } from "@/components/Breadcrumb";
import { GuidanceBanner } from "@/components/GuidanceBanner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BookOpen, Calendar, FileText, Globe, Landmark, Loader2, ShieldCheck, Printer, Upload, ListChecks } from "lucide-react";
import { ModulePostingSettings } from "@/components/AccountSets";
import { FiscalCalendarPanel } from "@/components/FiscalCalendarPanel";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { useMyAccess } from "@/hooks/use-my-access";
import { GLDocumentSettingsPanel } from "@/components/GLBooks";
import { checkLabel } from "@/lib/gl-labels";
import { DISABLEABLE_CHECKS, useGlControlSettings, useSaveGlControlSettings, type GlControlSettings } from "@/hooks/use-gl-controls";
import { cn } from "@/lib/utils";
import { apiGet, isApiEnabled } from "@/api/client";

import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
import { lazyValue } from "@/i18n/lazy-value";
/*
 * Paramètres du grand livre : comptabilisation (rôles et jeux de comptes), contrôles (V106), journaux et
 * numérotation des pièces (V38, lecture : la base numérote sans trou par journal et par année),
 * calendrier fiscal (V33) et devise fonctionnelle de la société. Aucune valeur de démonstration.
 */
const tabs = lazyValue(() => ([
  { id: "setup", label: tr("gl:setup_checklist.tab"), icon: ListChecks },
  { id: "posting", label: tr("gl:settings.comptabilisation"), icon: Landmark },
  { id: "controls", label: tr("gl:settings.controles"), icon: ShieldCheck },
  { id: "journals", label: tr("gl:settings.journaux_et_numerotation"), icon: BookOpen },
  { id: "fiscal", label: tr("gl:settings.calendrier_fiscal"), icon: Calendar },
  { id: "opening", label: tr("gl:settings.reprise_des_soldes"), icon: Upload },
  { id: "currency", label: tr("gl:settings.devise"), icon: Globe },
  { id: "print", label: tr("gl:settings.impression"), icon: Printer },
] as const));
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
      <h3 className="text-sm font-semibold">{tr("gl:settings.controles_du_grand_livre")}</h3>
      <p className="text-xs text-muted-foreground">{tr("gl:settings.aucun_seuil_n_est_impose_un_champ")}</p>
      <div className="grid sm:grid-cols-2 gap-4">
        <div className="space-y-1"><label htmlFor="ctl-large" className="block text-xs font-medium">{tr("gl:settings.signaler_les_ecritures_a_partir_de_montant")}</label>
          <Input id="ctl-large" inputMode="decimal" className="h-8 text-xs" disabled={!can} value={f.large_entry_threshold ?? ""} placeholder={tr("gl:settings.vide_desactive")}
            onChange={(e) => setF({ ...f, large_entry_threshold: n(e.target.value) })} /></div>
        <div className="space-y-1"><label htmlFor="ctl-dup" className="block text-xs font-medium">{tr("gl:settings.fenetre_de_recherche_des_doublons_jours")}</label>
          <Input id="ctl-dup" type="number" min={0} max={60} className="h-8 text-xs" disabled={!can} value={f.duplicate_window_days}
            onChange={(e) => setF({ ...f, duplicate_window_days: Number(e.target.value || 0) })} /></div>
        <div className="space-y-1"><label htmlFor="ctl-back" className="block text-xs font-medium">{tr("gl:settings.ecart_maximal_date_de_piece_comptabilisation_jou")}</label>
          <Input id="ctl-back" type="number" min={1} max={366} className="h-8 text-xs" disabled={!can} value={f.backdating_days ?? ""} placeholder={tr("gl:settings.vide_desactive")}
            onChange={(e) => setF({ ...f, backdating_days: n(e.target.value) })} /></div>
        <div className="space-y-1"><label htmlFor="ctl-tol" className="block text-xs font-medium">{tr("gl:settings.tolerance_de_concordance_des_livres_montant")}</label>
          <Input id="ctl-tol" inputMode="decimal" className="h-8 text-xs" disabled={!can} value={f.subledger_tolerance}
            onChange={(e) => setF({ ...f, subledger_tolerance: n(e.target.value) ?? 0 })} /></div>
      </div>
      <fieldset className="space-y-2 border-t border-border pt-3" data-testid="gl-manual-approval">
        <legend className="text-xs font-medium">{tr("gl:settings.approbation_des_ecritures_manuelles")}</legend>
        <label className="flex items-center gap-2 text-xs"><input id="ctl-approval" type="checkbox" disabled={!can} checked={f.manual_approval}
          onChange={(e) => setF({ ...f, manual_approval: e.target.checked })} /> {tr("gl:settings.une_autre_personne_approuve_les_ecritures_manuel")}</label>
        {f.manual_approval && (
          <div className="space-y-1 max-w-xs"><label htmlFor="ctl-approval-threshold" className="block text-xs font-medium">{tr("gl:settings.a_partir_du_montant")}</label>
            <Input id="ctl-approval-threshold" inputMode="decimal" className="h-8 text-xs" disabled={!can} value={f.manual_approval_threshold ?? ""}
              placeholder={tr("gl:settings.vide_toutes_les_ecritures_manuelles")} onChange={(e) => setF({ ...f, manual_approval_threshold: n(e.target.value) })} /></div>
        )}
        <p className="text-[11px] text-muted-foreground">{tr("gl:settings.l_auteur_soumet_un_titulaire_du_droit")}</p>
      </fieldset>
      <fieldset className="space-y-2 border-t border-border pt-3" data-testid="gl-close-blocking">
        <legend className="text-xs font-medium">{tr("gl:settings.cloture_mensuelle")}</legend>
        <label className="flex items-center gap-2 text-xs"><input id="ctl-close-blocking" type="checkbox" disabled={!can} checked={f.close_checklist_blocking}
          onChange={(e) => setF({ ...f, close_checklist_blocking: e.target.checked })} /> {tr("gl:settings.une_anomalie_critique_bloque_la_cloture_les")}</label>
        <p className="text-[11px] text-muted-foreground">{tr("gl:settings.decoche_la_cloture_passe_et_garde_quand")}</p>
      </fieldset>
      <fieldset className="space-y-1">
        <legend className="text-xs font-medium mb-1">{tr("gl:settings.controles_actifs")}</legend>
        <div className="grid sm:grid-cols-2 gap-1">
          {DISABLEABLE_CHECKS.map((code) => (
            <label key={code} className="flex items-center gap-2 text-xs"><input type="checkbox" disabled={!can} checked={!f.disabled_checks.includes(code)} onChange={() => toggle(code)} /> {checkLabel(code)}</label>
          ))}
        </div>
      </fieldset>
      {can ? <Button size="sm" className="text-xs" disabled={save.isPending} onClick={() => save.mutate(f)}>{tr("gl:settings.enregistrer")}</Button>
        : <p className="text-[11px] text-muted-foreground">{tr("gl:settings.modification_reservee_au_droit_accounting_contro")}</p>}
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
      <h3 className="text-sm font-semibold">{tr("gl:settings.devise_fonctionnelle")}</h3>
      <p className="text-sm"><span className="font-mono font-semibold">{q.data ?? "—"}</span> {tr("gl:settings.devise_de_tenue_de_la_comptabilite_de")}</p>
      <p className="text-xs text-muted-foreground">{tr("gl:settings.les_pieces_en_devise_etrangere_sont_converties")} <Link className="text-primary underline" to="/settings?tab=currency">{tr("gl:settings.parametres_devises_et_cours")}</Link>.</p>
    </section>
  );
}

export default function GLSettings() {
  // Charge le catalogue du grand livre (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("gl");
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab") as Tab | null;
  const activeTab: Tab = asked && tabs.some((t) => t.id === asked) ? asked : "posting";
  const setTab = (t: Tab) => setParams((p) => { p.set("tab", t); return p; }, { replace: true });

  return (
    <PageShell>
      <Breadcrumb items={[{ label: tr("gl:settings.comptabilite_et_finance") }, { label: tr("gl:settings.grand_livre"), href: "/journal" }, { label: tr("gl:settings.parametres") }]} />
      <PageHeader title={tr("gl:settings.parametres_du_grand_livre")} />
      <GuidanceBanner title={tr("gl:settings.parametres_du_grand_livre")} description={tr("gl:settings.comptabilisation_par_role_et_par_jeu_de")} />
      <Tabs value={activeTab} onValueChange={(value) => setTab(value as Tab)} className="min-w-0 space-y-4">
      <TabsList aria-label={tr("gl:settings.vues_du_module")} className="flex gap-1 border-b border-border overflow-x-auto max-w-full" role="tablist">
        {tabs.map((t) => (
          <TabsTrigger value={t.id} key={t.id}
            className={cn("flex items-center gap-1.5 px-3 py-2 text-xs font-medium border-b-2 whitespace-nowrap",
              activeTab === t.id ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>
            <t.icon className="w-3.5 h-3.5" />{t.label}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="setup">{activeTab === "setup" && <GLSetupChecklist />}</TabsContent>
      <TabsContent value="posting">{activeTab === "posting" && <div className="flex flex-col gap-4"><ModulePostingSettings kinds={["customer", "supplier", "item"]} lock /><GlTransferModulePanel /></div>}</TabsContent>
      <TabsContent value="controls">{activeTab === "controls" && <ControlsSettings />}</TabsContent>
      <TabsContent value="journals">{activeTab === "journals" && <GlJournalSettings />}</TabsContent>
      <TabsContent value="opening">{activeTab === "opening" && <GlOpeningImport />}</TabsContent>
      <TabsContent value="fiscal">{activeTab === "fiscal" && <div className="max-w-5xl"><FiscalCalendarPanel /></div>}</TabsContent>
      <TabsContent value="currency">{activeTab === "currency" && <Currency />}</TabsContent>
      <TabsContent value="print">{activeTab === "print" && <GLDocumentSettingsPanel />}</TabsContent>
      <p className="text-[11px] text-muted-foreground flex items-center gap-1"><FileText className="w-3 h-3" /> {tr("gl:settings.ces_reglages_valent_pour_toute_la_societe")}</p>

      </Tabs>
    </PageShell>
  );
}
