import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SidePanelContent } from "@/components/ui/side-panel";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { useTaxCodes } from "@/hooks/use-tax-codes";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTenantId } from "@/hooks/use-tenant";
import { useCodePattern } from "@/hooks/use-chart-frameworks";
import { useCodeSettings } from "@/hooks/use-account-codes";
import { FREE_CODES, completeCode, isCodeAncestor } from "@/lib/account-code";
import { ACCOUNT_TYPES, POSTING_MODES, ANALYTIC_POLICIES, defaultNormalBalance, validateCustomAttributes, type AttributeDefinition } from "@/lib/gl-account";
import { apiGet, apiPut, isApiEnabled } from "@/api/client";

import { tr } from "@/i18n";
import { formatDateTime } from "@/lib/locale-format";
/*
 * Fiche compte du plan comptable (V62, lot PC-1) : tous les attributs sont paramétrables ; la base
 * contrôle (code et type figés si le compte est mouvementé, parent par préfixe, attributs
 * personnalisés obligatoires et listes) et journalise chaque modification.
 */
const sel = "w-full h-8 px-2 rounded-md border border-input bg-background text-xs";

export function useAttributeDefinitions() {
  return useQuery({
    queryKey: ["gl-attribute-definitions"],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<AttributeDefinition[]>("/api/v1/gl/attribute-definitions");
      const { data, error } = await (supabase as any).from("gl_account_attribute_definitions").select("*").order("sort_order").order("label");
      if (error) throw error;
      return (data ?? []) as AttributeDefinition[];
    },
  });
}

function AccountHistory({ accountId }: { accountId: string }) {
  const { data: rows = [] } = useQuery({
    queryKey: ["gl-account-history", accountId],
    queryFn: async () => {
      if (isApiEnabled()) return apiGet<any[]>(`/api/v1/gl/accounts/${accountId}/history`);
      const { data, error } = await (supabase as any).from("gl_account_history").select("*").eq("account_id", accountId).order("id", { ascending: false }).limit(30);
      if (error) throw error;
      return (data ?? []) as { id: number; action: string; changes: Record<string, unknown>; changed_at: string }[];
    },
  });
  if (rows.length === 0) return null;
  return (
    <section aria-label={tr("gl:account_form.historique_du_compte")} className="border-t border-border pt-3 space-y-1">
      <h3 className="text-xs font-semibold">{tr("gl:account_form.historique")}</h3>
      <ul className="text-[11px] text-muted-foreground max-h-32 overflow-auto space-y-0.5">
        {rows.map((r) => (
          <li key={r.id}>{formatDateTime(r.changed_at)} — {r.action === "insert" ? tr("gl:account_form.creation") : r.action === "update"
            ? Object.entries(r.changes).filter(([k]) => k !== "updated_at").map(([k, v]) => `${k} : ${JSON.stringify((v as unknown[])[0])} → ${JSON.stringify((v as unknown[])[1])}`).join(" ; ")
            : "suppression"}</li>
        ))}
      </ul>
    </section>
  );
}

export function GLAccountFormDialog({ open, onClose, account, accounts, mode, subAccountOf, onCreate, onUpdate }: {
  open: boolean; onClose: () => void; account: any | null; accounts: any[]; /** Création d'un sous-compte : parent et prochain numéro libre. */ subAccountOf?: { parent: any; code: string } | null; mode: "create" | "edit"; onCreate: any; onUpdate: any;
}) {
  const { data: taxCodes = [] } = useTaxCodes();
  const { data: defs = [] } = useAttributeDefinitions();
  const codePattern = useCodePattern();
  const { data: codes = FREE_CODES } = useCodeSettings();
  const active = defs.filter((d) => d.is_active);
  const [f, setF] = useState<any>(() => account ? { ...account, custom_attributes: account.custom_attributes ?? {} } : {
    code: "", name: "", account_type: "asset", parent_id: null, is_active: true, is_header: false, normal_balance: "debit",
    posting_mode: "manual", reconcilable: false, analytic_policy: null, default_tax_code_id: null, currency_mode: "local", custom_attributes: {},
    // Le sous-compte reprend le traitement de son parent ; tout reste modifiable.
    ...(subAccountOf && { code: subAccountOf.code, parent_id: subAccountOf.parent.id, account_type: subAccountOf.parent.account_type, normal_balance: subAccountOf.parent.normal_balance,
      posting_mode: subAccountOf.parent.posting_mode ?? "manual", reconcilable: !!subAccountOf.parent.reconcilable, analytic_policy: subAccountOf.parent.analytic_policy ?? null, default_tax_code_id: subAccountOf.parent.default_tax_code_id ?? null }),
  });
  const set = (k: string, v: unknown) => setF((p: any) => ({ ...p, [k]: v }));
  const used = mode === "edit" && (Number(account?.debit_total ?? 0) > 0 || Number(account?.credit_total ?? 0) > 0);
  const attrError = validateCustomAttributes(active, f.custom_attributes ?? {}, f.is_header);
  const stored = mode === "create" ? completeCode(f.code ?? "", codes, !!f.is_header) : f.code;
  const tooLong = mode === "create" && !f.is_header && codes.code_length != null && stored.length > codes.code_length;
  const error = !f.code?.trim() || !f.name?.trim() ? tr("gl:account_form.code_et_intitule_requis") : tooLong ? tr("gl:numbering.too_long", { n: codes.code_length }) : mode === "create" && codePattern && !codePattern.test(stored) ? tr("gl:account_form.code_format_du_referentiel_non_respecte_regle") : attrError;

  const save = () => {
    if (error) return;
    const row = {
      name: f.name.trim(), account_type: f.account_type, parent_id: f.parent_id || null, is_header: !!f.is_header, normal_balance: f.normal_balance,
      posting_mode: f.posting_mode, reconcilable: !!f.reconcilable, analytic_policy: f.analytic_policy || null,
      default_tax_code_id: f.default_tax_code_id || null, currency_mode: f.currency_mode, custom_attributes: f.custom_attributes ?? {},
    };
    if (mode === "create") onCreate.mutate({ code: stored, ...row }, { onSuccess: onClose });
    else onUpdate.mutate({ id: account.id, ...row, is_active: f.is_active, ...(used ? {} : { account_type: f.account_type }) }, { onSuccess: onClose });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="form">
        <DialogHeader>
          <DialogTitle className="text-sm">{subAccountOf ? tr("gl:numbering.sub_account_of", { code: subAccountOf.parent.code, name: subAccountOf.parent.name }) : mode === "create" ? tr("gl:account_form.nouveau_compte") : tr("gl:account_form.compte_code", { code: account?.code })}</DialogTitle>
          <DialogDescription className="text-xs">{used ? tr("gl:account_form.compte_mouvemente_son_code_et_son_type") : tr("gl:account_form.tous_les_attributs_sont_parametrables")}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="acc-code">{tr("gl:account_form.code")}</Label>
            <Input id="acc-code" className="h-8 text-xs font-mono" value={f.code} disabled={mode === "edit"} onChange={(e) => set("code", e.target.value)} placeholder={tr("gl:account_form.ex_5211")} aria-describedby={stored !== f.code ? "acc-code-stored" : undefined} />
            {stored !== f.code && !tooLong && <p id="acc-code-stored" className="text-xs text-muted-foreground" data-testid="stored-code">{tr("gl:numbering.stored")} <span className="font-mono font-medium text-foreground">{stored}</span></p>}</div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="acc-name">{tr("gl:account_form.intitule")}</Label>
            <Input id="acc-name" className="h-8 text-xs" value={f.name} onChange={(e) => set("name", e.target.value)} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="acc-type">{tr("gl:account_form.type")}</Label>
            <select id="acc-type" className={sel} value={f.account_type} disabled={used}
              onChange={(e) => setF((p: any) => ({ ...p, account_type: e.target.value, normal_balance: defaultNormalBalance(e.target.value) }))}>
              {ACCOUNT_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="acc-balance">{tr("gl:account_form.sens_normal")}</Label>
            <select id="acc-balance" className={sel} value={f.normal_balance} onChange={(e) => set("normal_balance", e.target.value)}>
              <option value="debit">{tr("gl:account_form.debit")}</option><option value="credit">{tr("gl:account_form.credit")}</option>
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="acc-parent">{tr("gl:account_form.compte_parent")}</Label>
            <select id="acc-parent" className={sel} value={f.parent_id || ""} onChange={(e) => set("parent_id", e.target.value || null)}>
              <option value="">{tr("gl:account_form.premier_niveau")}</option>
              {accounts.filter((a) => a.id !== account?.id && (a.id === f.parent_id || isCodeAncestor(a.code, stored)))
                .map((a) => <option key={a.id} value={a.id}>{a.code} {tr("gl:account_form.texte")} {a.name}</option>)}
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="acc-posting">{tr("gl:account_form.mode_d_imputation")}</Label>
            <select id="acc-posting" className={sel} value={f.posting_mode} onChange={(e) => set("posting_mode", e.target.value)}>
              {POSTING_MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="acc-analytic">{tr("gl:account_form.analytique")}</Label>
            <select id="acc-analytic" className={sel} value={f.analytic_policy ?? ""} onChange={(e) => set("analytic_policy", e.target.value || null)}>
              {ANALYTIC_POLICIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="acc-tax">{tr("gl:account_form.code_tva_par_defaut")}</Label>
            <select id="acc-tax" className={sel} value={f.default_tax_code_id ?? ""} onChange={(e) => set("default_tax_code_id", e.target.value || null)}>
              <option value="">—</option>{(taxCodes as any[]).map((t) => <option key={t.id} value={t.id}>{t.code} — {t.name}</option>)}
            </select></div>
          {/* D9 (audit 48, 19/12/2026) : « Devises » est masqué. Les lignes d'écriture sont toutes en devise société ;
              la devise vit dans les pièces (V124–V128). La valeur stockée est conservée telle quelle. */}
          <div className="flex items-center gap-4 col-span-1 sm:col-span-2 flex-wrap">
            <label className="flex items-center gap-2 text-xs"><Switch checked={!!f.reconcilable} onCheckedChange={(v) => set("reconcilable", v)} aria-label={tr("gl:account_form.lettrable")} />{tr("gl:account_form.lettrable")}</label>
            <label className="flex items-center gap-2 text-xs"><Switch checked={!!f.is_header} disabled={used} onCheckedChange={(v) => set("is_header", v)} aria-label={tr("gl:account_form.compte_de_regroupement")} />{tr("gl:account_form.compte_de_regroupement_non_imputable")}</label>
            {mode === "edit" && <label className="flex items-center gap-2 text-xs"><Switch checked={!!f.is_active} onCheckedChange={(v) => set("is_active", v)} aria-label={tr("gl:account_form.actif")} />{tr("gl:account_form.actif")}</label>}
          </div>
          {active.length > 0 && (
            <fieldset className="col-span-1 sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3 border border-border rounded p-3">
              <legend className="text-xs font-medium px-1">{tr("gl:account_form.attributs_personnalises")}</legend>
              {active.map((d) => {
                const v = (f.custom_attributes ?? {})[d.key];
                const put = (x: unknown) => set("custom_attributes", { ...(f.custom_attributes ?? {}), [d.key]: x });
                const id = `attr-${d.key}`;
                return (
                  <div key={d.id} className="space-y-1.5">
                    <Label className="text-xs" htmlFor={id}>{d.label}{d.required ? " *" : ""}</Label>
                    {d.data_type === "list" ? (
                      <select id={id} className={sel} value={v ?? ""} onChange={(e) => put(e.target.value || null)}>
                        <option value="">—</option>{(d.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
                      </select>
                    ) : d.data_type === "boolean" ? (
                      <div><Switch id={id} checked={v === true} onCheckedChange={(x) => put(x)} /></div>
                    ) : (
                      <Input id={id} className="h-8 text-xs" type={d.data_type === "number" ? "number" : d.data_type === "date" ? "date" : "text"} value={v ?? ""}
                        onChange={(e) => put(d.data_type === "number" ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value)} />
                    )}
                  </div>
                );
              })}
            </fieldset>
          )}
        </div>
        {error && (f.code || f.name) && <p className="text-xs text-destructive" role="alert">{error}</p>}
        {mode === "edit" && account?.id && <AccountHistory accountId={account.id} />}
        <DialogFooter>
          <Button variant="outline" size="sm" className="text-xs" onClick={onClose}>{tr("gl:account_form.annuler")}</Button>
          <Button size="sm" className="text-xs" disabled={!!error} onClick={save}>{mode === "create" ? tr("gl:account_form.creer") : tr("gl:account_form.enregistrer")}</Button>
        </DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}

/** Définition des attributs personnalisés de la société (droit accounting.chart_admin). */
export function AttributeDefinitionsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const { data: defs = [] } = useAttributeDefinitions();
  const { data: access } = useMyAccess();
  const canAdmin = (access?.permissions ?? []).includes("accounting.chart_admin");
  const { data: tenantId } = useTenantId();
  const [n, setN] = useState({ key: "", label: "", data_type: "text", options: "", required: false });
  const save = useMutation({
    mutationFn: async (row: Record<string, unknown>) => {
      if (isApiEnabled()) { await apiPut("/api/v1/gl/attribute-definitions", row); return; }
      const { data, error } = await (supabase as any).from("gl_account_attribute_definitions").upsert(row, { onConflict: "tenant_id,key" }).select("id");
      if (error) throw error;
      if (!data?.length) throw new Error(tr("gl:account_form.refuse_droit_administrer_les_plans_comptables_et"));
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["gl-attribute-definitions"] }); toast.success(tr("gl:account_form.attribut_enregistre")); setN({ key: "", label: "", data_type: "text", options: "", required: false }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const keyOk = /^[a-z][a-z0-9_]{0,39}$/.test(n.key);
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SidePanelContent size="form">
        <DialogHeader>
          <DialogTitle className="text-sm">{tr("gl:account_form.attributs_personnalises_des_comptes")}</DialogTitle>
          <DialogDescription className="text-xs">{tr("gl:account_form.champs_propres_a_la_societe_texte_nombre")}</DialogDescription>
        </DialogHeader>
        <Table mobileColumns={[{ label: tr("gl:account_form.cle"), kind: "primary" }, { label: tr("gl:account_form.libelle") }, { label: tr("gl:account_form.type") }, { label: tr("gl:account_form.obligatoire") }, { label: tr("gl:account_form.actif") }]} aria-label={tr("gl:account_form.attributs_personnalises_des_comptes")} className="w-full text-xs">
          <TableHeader><TableRow className="text-muted-foreground border-b border-border"><TableHead className="text-left py-1">{tr("gl:account_form.cle")}</TableHead><TableHead className="text-left">{tr("gl:account_form.libelle")}</TableHead><TableHead className="text-left">{tr("gl:account_form.type")}</TableHead><TableHead className="text-left">{tr("gl:account_form.obligatoire")}</TableHead><TableHead className="text-left">{tr("gl:account_form.actif")}</TableHead></TableRow></TableHeader>
          <TableBody>
            {defs.map((d) => (
              <TableRow key={d.id} className="border-b border-border/50">
                <TableCell className="py-1 font-mono">{d.key}</TableCell><TableCell>{d.label}</TableCell><TableCell>{d.data_type}{d.options?.length ? ` (${d.options.join(", ")})` : ""}</TableCell>
                <TableCell>{d.required ? tr("gl:account_form.oui") : tr("gl:account_form.non")}</TableCell>
                <TableCell>{canAdmin ? <Switch checked={d.is_active} onCheckedChange={(v) => save.mutate({ ...d, is_active: v })} aria-label={tr("gl:account_form.actif_key", { key: d.key })} /> : d.is_active ? tr("gl:account_form.oui") : tr("gl:account_form.non")}</TableCell>
              </TableRow>
            ))}
            {defs.length === 0 && <TableRow><TableCell colSpan={5} className="py-3 text-center text-muted-foreground">{tr("gl:account_form.aucun_attribut")}</TableCell></TableRow>}
          </TableBody>
        </Table>
        {canAdmin && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 border-t border-border pt-3">
            <div className="space-y-1.5"><Label className="text-xs" htmlFor="def-key">{tr("gl:account_form.cle_minuscules")}</Label><Input id="def-key" className="h-8 text-xs font-mono" value={n.key} onChange={(e) => setN({ ...n, key: e.target.value })} /></div>
            <div className="space-y-1.5"><Label className="text-xs" htmlFor="def-label">{tr("gl:account_form.libelle")}</Label><Input id="def-label" className="h-8 text-xs" value={n.label} onChange={(e) => setN({ ...n, label: e.target.value })} /></div>
            <div className="space-y-1.5"><Label className="text-xs" htmlFor="def-type">{tr("gl:account_form.type")}</Label>
              <select id="def-type" className={sel} value={n.data_type} onChange={(e) => setN({ ...n, data_type: e.target.value })}>
                {[["text", tr("gl:account_form.texte_2")], ["number", tr("gl:account_form.nombre")], ["date", tr("gl:account_form.date")], ["boolean", tr("gl:account_form.oui_non")], ["list", tr("gl:account_form.liste")]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select></div>
            <div className="space-y-1.5"><Label className="text-xs" htmlFor="def-options">{tr("gl:account_form.valeurs_liste_separees_par_des_virgules")}</Label>
              <Input id="def-options" className="h-8 text-xs" disabled={n.data_type !== "list"} value={n.options} onChange={(e) => setN({ ...n, options: e.target.value })} /></div>
            <label className="flex items-center gap-2 text-xs col-span-1 sm:col-span-2"><Switch checked={n.required} onCheckedChange={(v) => setN({ ...n, required: v })} aria-label={tr("gl:account_form.obligatoire")} />{tr("gl:account_form.obligatoire")}</label>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>{tr("gl:account_form.fermer")}</Button>
          {canAdmin && <Button size="sm" disabled={!keyOk || !n.label.trim() || (n.data_type === "list" && !n.options.trim()) || save.isPending}
            onClick={() => {
              save.mutate({ tenant_id: tenantId, key: n.key, label: n.label.trim(), data_type: n.data_type, required: n.required,
                options: n.data_type === "list" ? n.options.split(",").map((o) => o.trim()).filter(Boolean) : null });
            }}>{tr("gl:account_form.ajouter_l_attribut")}</Button>}
        </DialogFooter>
      </SidePanelContent>
    </Dialog>
  );
}
