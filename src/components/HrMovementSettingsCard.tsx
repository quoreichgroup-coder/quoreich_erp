import { lazyValue } from "@/i18n/lazy-value";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { HrListPager, HrListSearch, useHrList } from "@/components/HrListControls";
import { useHrMovementReferences, useSaveHrMovementReference, type HrMovementReference } from "@/hooks/use-hr-data";
import { formatBulkActionOptions, parseBulkActionOptions } from "@/lib/hr-bulk-actions";
import { hrErrorMessage } from "@/lib/hr-error-message";

import { tr } from "@/i18n";
type Kind = HrMovementReference["kind"];
/* Référentiels RH de la société (V83, V102) : la fiche salarié et les mouvements n'acceptent que ces valeurs. */
const KIND_LABELS: [Kind, string][] = lazyValue(() => [["movement_type", tr("hr:hr_movement_settings_card.type_de_mouvement")], ["reason_code", tr("hr:hr_movement_settings_card.code_motif")], ["contract_type", tr("hr:hr_movement_settings_card.type_de_contrat")], ["department", tr("hr:hr_movement_settings_card.service")], ["job_title", tr("hr:hr_movement_settings_card.poste")], ["payroll_category", tr("hr:hr_movement_settings_card.categorie_de_paie")]]);
const KIND_TITLES: Record<Kind, string> = { get movement_type() { return tr("hr:hr_movement_settings_card.types_de_mouvement"); }, get reason_code() { return tr("hr:hr_movement_settings_card.motifs"); }, get contract_type() { return tr("hr:hr_movement_settings_card.types_de_contrat"); }, get department() { return tr("hr:hr_movement_settings_card.services"); }, get job_title() { return tr("hr:hr_movement_settings_card.postes"); }, get payroll_category() { return tr("hr:hr_movement_settings_card.categories_de_paie_abattement_iuts_cadre"); } };
const fields = lazyValue(() => [
  ["department", tr("hr:hr_movement_settings_card.service")], ["job_title", tr("hr:hr_movement_settings_card.poste")], ["contract_type", tr("hr:hr_movement_settings_card.type_de_contrat")], ["status", tr("hr:hr_movement_settings_card.statut")], ["end_date", tr("hr:hr_movement_settings_card.date_de_fin")],
] as const);

export function HrMovementSettingsCard({ canManage }: { canManage: boolean }) {
  const refs = useHrMovementReferences(true);
  const save = useSaveHrMovementReference();
  const [kind, setKind] = useState<Kind>("movement_type");
  const [code, setCode] = useState("");
  const [label, setLabel] = useState("");
  const [sortOrder, setSortOrder] = useState("0");
  const [editing, setEditing] = useState<HrMovementReference | null>(null);
  const [actionField, setActionField] = useState("");
  const [actionOptions, setActionOptions] = useState("");
  const [shownKind, setShownKind] = useState<Kind | "">("");
  const parsed = parseBulkActionOptions(actionOptions);
  const kindLabel = (value: Kind) => KIND_LABELS.find(([k]) => k === value)?.[1] ?? value;
  // HRP-UI-05 : une seule liste, filtrée par référentiel, triée comme dans les formulaires (référentiel, ordre, libellé).
  const rows = (refs.data ?? [])
    .filter((item) => !shownKind || item.kind === shownKind)
    .map((item) => ({ ...item, kind_label: kindLabel(item.kind) }))
    .sort((a, b) => KIND_LABELS.findIndex(([k]) => k === a.kind) - KIND_LABELS.findIndex(([k]) => k === b.kind)
      || a.sort_order - b.sort_order || a.label.localeCompare(b.label));
  const table = useHrList(rows, ["code", "label", "kind_label"]);

  const reset = () => { setCode(""); setLabel(""); setSortOrder("0"); setEditing(null); setActionField(""); setActionOptions(""); };
  const submit = async () => {
    if (!code.trim() || !label.trim()) return;
    await save.mutateAsync({ kind, code: code.trim().toLowerCase(), label: label.trim(), active: editing?.active ?? true,
      sort_order: Number(sortOrder) || 0, bulk_action_field: kind === "movement_type" ? actionField || null : null,
      bulk_action_options: kind === "movement_type" && actionField ? parsed.options : [] });
    reset();
  };
  const edit = (item: HrMovementReference) => {
    setEditing(item); setKind(item.kind); setCode(item.code); setLabel(item.label); setSortOrder(String(item.sort_order));
    setActionField(item.bulk_action_field ?? ""); setActionOptions(formatBulkActionOptions(item.bulk_action_options ?? []));
  };
  const update = (reference: HrMovementReference, active: boolean) => save.mutate({
    kind: reference.kind, code: reference.code, label: reference.label, active, sort_order: reference.sort_order,
    bulk_action_field: reference.bulk_action_field, bulk_action_options: reference.bulk_action_options ?? [],
  });
  const selectClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

  return <section className="rounded-lg border border-border bg-card p-4 space-y-4">
    <div><h2 className="text-sm font-semibold">{tr("hr:hr_movement_settings_card.types_de_mouvements_et_actions_en")}</h2><p className="mt-1 text-xs text-muted-foreground">{tr("hr:hr_movement_settings_card.configurez_les_types_les_motifs_et")}</p></div>
    {canManage && <div className="space-y-3 rounded-md border border-border p-3" data-testid="hr-reference-form">
      <h3 className="text-xs font-semibold">{editing ? tr("hr:hr_movement_settings_card.modifier_la_valeur", { label: editing.label }) : tr("hr:hr_movement_settings_card.nouvelle_valeur")}</h3>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1"><Label htmlFor="hr-reference-kind">{tr("hr:hr_movement_settings_card.referentiel")}</Label><select id="hr-reference-kind" className={selectClass} value={kind} disabled={!!editing} onChange={(e) => { setKind(e.target.value as Kind); if (e.target.value !== "movement_type") { setActionField(""); setActionOptions(""); } }}>{KIND_LABELS.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></div>
        <div className="space-y-1"><Label htmlFor="hr-reference-code">{tr("hr:hr_movement_settings_card.code")}</Label><Input id="hr-reference-code" value={code} readOnly={!!editing} onChange={(e) => setCode(e.target.value)} maxLength={80} placeholder="promotion" /></div>
        <div className="space-y-1"><Label htmlFor="hr-reference-label">{tr("hr:hr_movement_settings_card.libelle")}</Label><Input id="hr-reference-label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={120} placeholder={tr("hr:hr_movement_settings_card.promotion")} /></div>
        <div className="space-y-1"><Label htmlFor="hr-reference-order">{tr("hr:hr_movement_settings_card.ordre")}</Label><Input id="hr-reference-order" type="number" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} /></div>
        {kind === "movement_type" && <>
          <div className="space-y-1"><Label htmlFor="hr-action-field">{tr("hr:hr_movement_settings_card.champ_modifiable_en_masse")}</Label><select id="hr-action-field" className={selectClass} value={actionField} onChange={(e) => setActionField(e.target.value)}><option value="">{tr("hr:hr_movement_settings_card.aucune_action_en_masse")}</option>{fields.map(([value, text]) => <option value={value} key={value}>{text}</option>)}</select></div>
          {actionField && <div className="space-y-1 sm:col-span-2 lg:col-span-3"><Label htmlFor="hr-action-options">{tr("hr:hr_movement_settings_card.valeurs_autorisees_une_par_ligne_valeur")}</Label><Textarea id="hr-action-options" rows={3} value={actionOptions} onChange={(e) => setActionOptions(e.target.value)} placeholder={tr("hr:hr_movement_settings_card.finance_finance_operations_operations")} />{parsed.errors.length > 0 && <p className="text-xs text-destructive">{parsed.errors[0]}</p>}</div>}
        </>}
      </div>
      {editing && <p className="text-xs text-muted-foreground">{tr("hr:hr_movement_settings_card.code_verrouille")}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={save.isPending || !code.trim() || !label.trim() || (!!actionField && (parsed.errors.length > 0 || parsed.options.length === 0))} onClick={() => void submit()}>{editing ? tr("hr:hr_movement_settings_card.mettre_a_jour") : tr("hr:hr_movement_settings_card.enregistrer")}</Button>
        {editing && <Button size="sm" variant="outline" disabled={save.isPending} onClick={reset}>{tr("hr:hr_movement_settings_card.annuler")}</Button>}
      </div>
    </div>}
    {refs.isError && <p role="alert" className="text-xs text-destructive">{tr("hr:hr_movement_settings_card.impossible_de_charger_les_referentiels_r")}{hrErrorMessage(refs.error) ? ` : ${hrErrorMessage(refs.error)}` : tr("hr:hr_movement_settings_card.verifiez_les_droits_et_la_connexion")}</p>}
    <div className="grid gap-2 sm:grid-cols-[minmax(0,16rem)_1fr] sm:items-end">
      <div className="space-y-1"><Label htmlFor="hr-reference-shown">{tr("hr:hr_movement_settings_card.referentiel_affiche")}</Label><select id="hr-reference-shown" className={selectClass} value={shownKind} onChange={(e) => { setShownKind(e.target.value as Kind | ""); table.setPage(0); }}><option value="">{tr("hr:hr_movement_settings_card.tous_les_referentiels")}</option>{KIND_LABELS.map(([value]) => <option key={value} value={value}>{KIND_TITLES[value]}</option>)}</select></div>
      <HrListSearch table={table} placeholder={tr("hr:hr_movement_settings_card.rechercher")} />
    </div>
    {refs.isLoading ? <p className="text-xs text-muted-foreground">{tr("hr:hr_movement_settings_card.chargement")}</p> : <>
      <div className="overflow-x-auto rounded-md border border-border bg-card">
        <Table aria-label={tr("hr:hr_movement_settings_card.valeurs_des_referentiels")} mobileColumns={[{ label: tr("hr:hr_movement_settings_card.libelle"), kind: "primary" }, { label: tr("hr:hr_movement_settings_card.referentiel") }, { label: tr("hr:hr_movement_settings_card.code") }, { label: tr("hr:hr_movement_settings_card.ordre") }, { label: tr("hr:hr_movement_settings_card.action_en_masse"), wide: true }, { label: tr("hr:hr_movement_settings_card.etat") }, ...(canManage ? [{ label: tr("hr:hr_movement_settings_card.actions"), kind: "actions" as const }] : [])]} className="w-full text-left text-xs md:min-w-[40rem]">
          <TableHeader><TableRow className="border-b text-muted-foreground"><TableHead className="h-auto p-2">{tr("hr:hr_movement_settings_card.libelle")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_movement_settings_card.referentiel")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_movement_settings_card.code")}</TableHead><TableHead className="h-auto p-2 text-right">{tr("hr:hr_movement_settings_card.ordre")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_movement_settings_card.action_en_masse")}</TableHead><TableHead className="h-auto p-2">{tr("hr:hr_movement_settings_card.etat")}</TableHead>{canManage && <TableHead className="h-auto p-2">{tr("hr:hr_movement_settings_card.actions")}</TableHead>}</TableRow></TableHeader>
          <TableBody>{table.pagedData.map((item) => <TableRow key={item.id} className="border-b border-border/60">
            <TableCell className="p-2 font-medium">{item.label}</TableCell>
            <TableCell className="p-2">{item.kind_label}</TableCell>
            <TableCell className="p-2 font-mono">{item.code}</TableCell>
            <TableCell className="p-2 text-right">{item.sort_order}</TableCell>
            <TableCell className="p-2 text-muted-foreground">{item.bulk_action_field ? tr("hr:hr_movement_settings_card.n_valeurs", { field: fields.find(([value]) => value === item.bulk_action_field)?.[1] ?? item.bulk_action_field, n: (item.bulk_action_options ?? []).length }) : "—"}</TableCell>
            <TableCell className="p-2"><Badge variant={item.active ? "default" : "outline"}>{item.active ? tr("hr:hr_movement_settings_card.actif") : tr("hr:hr_movement_settings_card.inactif")}</Badge></TableCell>
            {canManage && <TableCell className="p-2"><div className="flex flex-wrap gap-1">
              <Button size="sm" variant="ghost" disabled={save.isPending} aria-label={`${tr("hr:hr_movement_settings_card.modifier")} ${item.label}`} onClick={() => edit(item)}>{tr("hr:hr_movement_settings_card.modifier")}</Button>
              <Button size="sm" variant="outline" disabled={save.isPending} onClick={() => update(item, !item.active)}>{item.active ? tr("hr:hr_movement_settings_card.desactiver") : tr("hr:hr_movement_settings_card.reactiver")}</Button>
            </div></TableCell>}
          </TableRow>)}</TableBody>
        </Table>
        {table.totalItems === 0 && <p className="p-3 text-xs text-muted-foreground">{(refs.data ?? []).length ? tr("hr:hr_movement_settings_card.aucune_valeur_filtre") : tr("hr:hr_movement_settings_card.aucune_valeur_configuree")}</p>}
      </div>
      <HrListPager table={table} />
    </>}
    {!canManage && <p className="text-xs text-muted-foreground">{tr("hr:hr_movement_settings_card.la_modification_exige_le_droit_central")}</p>}
  </section>;
}
