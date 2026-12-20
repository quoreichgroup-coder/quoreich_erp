import { Table } from "@/components/ui/table";
import { useEffect, useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge } from "@/components/StatusBadge";
import { useAuth } from "@/contexts/AuthContext";
import { useMyAccess } from "@/hooks/use-my-access";
import { ExportButtons } from "@/components/ExportButtons";
import { readTableFile, TABLE_FILE_ACCEPT } from "@/lib/table-file";
import { cn } from "@/lib/utils";
import { IMPORT_FIELDS, STANDARD_COLUMNS, detectMapping, mapRows, missingRequired, type Mapping } from "@/lib/chart-import";
import { tr } from "@/i18n";
import { formatDateTime } from "@/lib/locale-format";
import { lazyValue } from "@/i18n/lazy-value";
import {
  useCancelImport, useImportProfiles, useImportRows, useImportRuns, useImportSettings, usePrepareImport, useSaveImportSettings,
  useUpdateImportRow, useUpdateImportRows, useValidateImport, type ImportRun, type ImportRunRow,
} from "@/hooks/use-chart-import";

/*
 * Import guidé du plan comptable (V65, simplifié V68) : fichier (format standard, colonnes reconnues) → préparation
 * (contrôle ligne à ligne par la base) → corrections → validation par une personne habilitée (une
 * autre que l'auteur si la société l'exige), tout ou rien.
 */
const STATUS: Record<string, [string, string]> = lazyValue(() => ({ ok: ["success", tr("gl:chart_import.conforme")], warning: ["warning", tr("gl:chart_import.a_verifier")], error: ["error", tr("gl:chart_import.erreur")] }));
const ACTION: Record<string, string> = lazyValue(() => ({ create: tr("gl:chart_import.creer"), update: tr("gl:chart_import.mettre_a_jour"), skip: tr("gl:chart_import.ignorer") }));
const RUN_STATUS: Record<string, [string, string]> = lazyValue(() => ({ prepared: ["warning", tr("gl:chart_import.prepare")], validated: ["success", tr("gl:chart_import.valide")], cancelled: ["neutral", tr("gl:chart_import.annule")] }));
const TYPES: [string, string][] = lazyValue(() => ([["asset", tr("gl:chart_import.actif")], ["liability", tr("gl:chart_import.passif")], ["equity", tr("gl:chart_import.capitaux_propres")], ["revenue", tr("gl:chart_import.produits")], ["expense", tr("gl:chart_import.charges")]]));
const typeLabel = (t: string | null) => TYPES.find(([v]) => v === t)?.[1] ?? "—";

export function ChartImport() {
  const { data: access } = useMyAccess();
  const perms = access?.permissions ?? [];
  const canImport = perms.includes("accounting.import");
  const canValidate = perms.includes("accounting.import_validate");
  const canAdmin = perms.includes("accounting.chart_admin");
  const { data: runs = [], isLoading } = useImportRuns();
  const [selected, setSelected] = useState<string | null>(null);
  const run = runs.find((r) => r.id === selected) ?? null;

  if (!canImport && !canValidate) {
    return <p className="text-xs text-muted-foreground">{tr("gl:chart_import.acces_reserve_droit_preparer_un_import_de")}</p>;
  }
  return (
    <div className="space-y-3">
      <ImportSettingsCard canEdit={canAdmin} />
      {canImport && <NewImport onPrepared={(id) => setSelected(id)} />}
      <section aria-label={tr("gl:chart_import.imports_du_plan_comptable")} className="card-elevated overflow-x-auto">
        <Table aria-label={tr("gl:chart_import.chart_import")} className="w-full text-xs" data-testid="import-runs">
          <thead><tr className="bg-muted/30 text-muted-foreground">
            <th className="text-left p-2">{tr("gl:chart_import.date")}</th><th className="text-left">{tr("gl:chart_import.fichier")}</th><th className="text-left">{tr("gl:chart_import.etat")}</th><th className="text-left">{tr("gl:chart_import.bilan")}</th>
          </tr></thead>
          <tbody>
            {isLoading && <tr><td colSpan={4} className="p-4 text-center"><Loader2 className="w-4 h-4 animate-spin inline" /></td></tr>}
            {!isLoading && runs.length === 0 && <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">{tr("gl:chart_import.aucun_import")}</td></tr>}
            {runs.map((r) => (
              <tr key={r.id} data-testid="import-run-row" onClick={() => setSelected(r.id)}
                className={cn("border-t border-border/50 cursor-pointer hover:bg-muted/30", r.id === selected && "bg-primary/5")}>
                <td className="p-2">{formatDateTime(r.created_at)}</td><td><Button type="button" variant="link" className="h-auto min-h-11 max-w-full justify-start whitespace-normal p-0 text-left md:min-h-0 md:whitespace-nowrap" onClick={(event) => { event.stopPropagation(); setSelected(r.id); }}>{r.file_name}</Button></td>
                <td><StatusBadge status={RUN_STATUS[r.status][0]} label={RUN_STATUS[r.status][1]} /></td>
                <td>{summaryText(r)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </section>
      {run && <RunDetail run={run} canImport={canImport} canValidate={canValidate} />}
    </div>
  );
}

const summaryText = (r: ImportRun) => {
  const s = r.summary ?? {};
  if (r.status === "validated") return tr("gl:chart_import.v0_cree_s_v1_mis_a_jour", { v0: s.crees ?? 0, v1: s.mis_a_jour ?? 0, v2: s.rattaches ?? 0, v3: s.roles_rattaches ?? 0 });
  return tr("gl:chart_import.v0_ligne_s_v1_erreur_s_v2", { v0: s.lignes ?? 0, v1: s.erreurs ?? 0, v2: s.avertissements ?? 0 });
};

function ImportSettingsCard({ canEdit }: { canEdit: boolean }) {
  const { data } = useImportSettings();
  const save = useSaveImportSettings();
  if (!data) return null;
  return (
    <section aria-label={tr("gl:chart_import.parametres_d_import")} className="bg-card border border-border rounded-lg p-3 flex flex-wrap gap-6 text-xs">
      <label className="flex items-center gap-2"><Switch aria-label={tr("gl:chart_import.validation_par_une_autre_personne")} checked={data.require_second_person} disabled={!canEdit || save.isPending}
        onCheckedChange={(v) => save.mutate({ ...data, require_second_person: v })} />{tr("gl:chart_import.validation_par_une_autre_personne_que_l")}</label>
      <label className="flex items-center gap-2"><Switch aria-label={tr("gl:chart_import.mettre_a_jour_les_intitules_existants")} checked={data.allow_label_updates} disabled={!canEdit || save.isPending}
        onCheckedChange={(v) => save.mutate({ ...data, allow_label_updates: v })} />{tr("gl:chart_import.mettre_a_jour_l_intitule_des_comptes")}</label>
      <label className="flex items-center gap-2"><Switch aria-label={tr("gl:chart_import.rattacher_les_roles_comptables_aux_comptes_impor")} checked={data.remap_posting_roles} disabled={!canEdit || save.isPending}
        onCheckedChange={(v) => save.mutate({ ...data, remap_posting_roles: v })} />{tr("gl:chart_import.rattacher_les_roles_comptables_aux_comptes_impor_2")}</label>
    </section>
  );
}

function NewImport({ onPrepared }: { onPrepared: (id: string) => void }) {
  const { data: profiles = [] } = useImportProfiles();
  // Format standard unique (V68) : colonnes reconnues automatiquement, aucun profil à choisir.
  const standard = profiles.find((p) => !p.tenant_id && p.code === "QUOREICH");
  // Colonnes reconnues dès la lecture (en-têtes intégrés), complétées quand le format standard est chargé.
  const columnMap = standard?.column_map ?? STANDARD_COLUMNS;
  const [file, setFile] = useState<{ name: string; headers: string[]; records: Record<string, string>[] } | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [showColumns, setShowColumns] = useState(false);
  const prepare = usePrepareImport();
  const missing = missingRequired(mapping);
  const rows = useMemo(() => (file ? mapRows(file.records, mapping) : []), [file, mapping]);
  const recognised = IMPORT_FIELDS.filter((f) => mapping[f.key]).map((f) => `${f.label} = « ${mapping[f.key]} »`);

  useEffect(() => {
    if (!file) return;
    const m = detectMapping(file.headers, columnMap);
    setMapping(m);
    setShowColumns(missingRequired(m).length > 0);
  }, [file, columnMap]);
  const read = async (f: File) => {
    try {
      const t = await readTableFile(f);
      setFile(t);
    } catch (e) { toast.error((e as Error).message); }
  };
  // Modèle d'import : en-têtes et exemples restent en français, quelle que soit la langue, pour être reconnus à la réimportation.
  const templateRows = [
    { code: "6056", intitule: "Achats de petit matériel", type: "Charges", parent: "", regroupement: "oui", sens: "Débit" },
    { code: "605610", intitule: "Petit matériel informatique", type: "", parent: "6056", regroupement: "non", sens: "" },
  ];
  const templateColumns: { key: keyof (typeof templateRows)[number]; header: string; width: number }[] = [
    { key: "code", header: "Code", width: 14 }, { key: "intitule", header: "Intitulé", width: 45 }, { key: "type", header: "Type", width: 18 },
    { key: "parent", header: "Parent", width: 12 }, { key: "regroupement", header: "Regroupement", width: 14 }, { key: "sens", header: "Sens", width: 10 }];

  return (
    <section aria-label={tr("gl:chart_import.nouvel_import")} className="card-elevated p-4 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h2 className="text-sm font-semibold">{tr("gl:chart_import.nouvel_import")}</h2>
        <ExportButtons label={tr("gl:chart_import.telecharger_le_modele")} rows={templateRows} columns={templateColumns} filename="modele-import-plan-comptable" sheetName="Plan comptable" />
      </div>
      <p className="text-[11px] text-muted-foreground">{tr("gl:chart_import.un_fichier_excel_xlsx_ou_csv_avec")}</p>
      <div className="space-y-1"><Label className="text-xs" htmlFor="imp-file">{tr("gl:chart_import.fichier_excel_ou_csv")}</Label>
        <Input id="imp-file" type="file" accept={TABLE_FILE_ACCEPT} className="h-8 text-xs w-72" onChange={(e) => { const f = e.target.files?.[0]; if (f) read(f); }} /></div>
      {file && (
        <>
          <p className="text-xs text-muted-foreground" data-testid="import-file-summary">{file.name} · {rows.length} {tr("gl:chart_import.ligne_s_lue_s_colonnes_reconnues")} {recognised.join(", ") || "aucune"}
            {missing.length > 0 && <span className="text-destructive"> {tr("gl:chart_import.a_indiquer")} {missing.join(", ")}</span>}
            {" "}<Button variant="link" type="button" className="underline" onClick={() => setShowColumns(!showColumns)}>{showColumns ? tr("gl:chart_import.masquer_les_colonnes") : tr("gl:chart_import.modifier_les_colonnes")}</Button></p>
          {showColumns && (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {IMPORT_FIELDS.map((f) => (
                <div key={f.key} className="space-y-1"><Label className="text-xs" htmlFor={`imp-col-${f.key}`}>{tr("gl:chart_import.colonne")} {f.label} {tr("gl:chart_import.texte")}{f.required ? " *" : ""}</Label>
                  <select id={`imp-col-${f.key}`} className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={mapping[f.key] ?? ""}
                    onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value || undefined })}>
                    <option value="">{tr("gl:chart_import.aucune")}</option>
                    {file.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                  </select></div>
              ))}
            </div>
          )}
          <Button size="sm" className="h-8 text-xs" disabled={missing.length > 0 || rows.length === 0 || prepare.isPending}
            onClick={() => prepare.mutate({ profileId: null, fileName: file.name, rows }, { onSuccess: (id) => { setFile(null); onPrepared(String(id)); } })}>
            {tr("gl:chart_import.preparer_l_import")}
          </Button>
        </>
      )}
    </section>
  );
}

function RunDetail({ run, canImport, canValidate }: { run: ImportRun; canImport: boolean; canValidate: boolean }) {
  const { user } = useAuth();
  const { data: rows = [], isLoading } = useImportRows(run.id);
  const { data: settings } = useImportSettings();
  const validate = useValidateImport();
  const cancel = useCancelImport();
  const [filter, setFilter] = useState<"all" | "error" | "warning">("all");
  const [edit, setEdit] = useState<ImportRunRow | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [bulkType, setBulkType] = useState("");
  const bulk = useUpdateImportRows();
  const shown = rows.filter((r) => filter === "all" || r.status === filter);
  const errors = rows.filter((r) => r.status === "error").length;
  const own = run.created_by === user?.id;
  const open = run.status === "prepared";
  const blockedByOwner = own && (settings?.require_second_person ?? true);
  const shownIds = shown.map((r) => r.id);
  const allPicked = shownIds.length > 0 && shownIds.every((id) => picked.has(id));
  const togglePick = (id: string, on: boolean) => setPicked((p) => { const n = new Set(p); if (on) n.add(id); else n.delete(id); return n; });
  const applyBulk = (skip: boolean) => bulk.mutate(
    { runId: run.id, changes: [...picked].map((id) => (skip ? { id, skip: true } : { id, type: bulkType })) },
    { onSuccess: () => setPicked(new Set()) });

  return (
    <section aria-label={tr("gl:chart_import.detail_de_l_import")} className="card-elevated p-4 space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div>
          <h2 className="text-sm font-semibold">{run.file_name}</h2>
          <p className="text-xs text-muted-foreground" data-testid="import-run-summary">{summaryText(run)} · {run.summary.a_creer ?? 0} {tr("gl:chart_import.a_creer")} {run.summary.a_mettre_a_jour ?? 0} {tr("gl:chart_import.a_mettre_a_jour")} {run.summary.ignorees ?? 0} {tr("gl:chart_import.ignoree_s")}</p>
          {open && blockedByOwner && canValidate && <p className="text-[11px] text-muted-foreground">{tr("gl:chart_import.vous_avez_prepare_cet_import_une_autre")}</p>}
        </div>
        <div className="flex gap-2 flex-wrap">
          <ExportButtons label={tr("gl:chart_import.rapport_d_import")} sheetName="Rapport" filename={`rapport-import-${run.file_name.replace(/\.[^.]+$/, "")}`}
            rows={rows.map((r) => ({ ligne: r.line_no, code: r.code ?? "", intitule: r.name ?? "", type: typeLabel(r.account_type), parent: r.parent_code ?? "",
              action: ACTION[r.action], etat: STATUS[r.status][1], messages: r.messages.join(" ; ") }))}
            columns={[{ key: "ligne", header: tr("gl:chart_import.ligne"), width: 8 }, { key: "code", header: tr("gl:chart_import.code"), width: 14 }, { key: "intitule", header: tr("gl:chart_import.intitule"), width: 40 }, { key: "type", header: tr("gl:chart_import.type"), width: 16 },
              { key: "parent", header: tr("gl:chart_import.parent"), width: 12 }, { key: "action", header: tr("gl:chart_import.action"), width: 16 }, { key: "etat", header: tr("gl:chart_import.etat"), width: 12 }, { key: "messages", header: tr("gl:chart_import.messages"), width: 60 }]} />
          {open && (canImport || canValidate) && <Button size="sm" variant="outline" className="h-8 text-xs" disabled={cancel.isPending}
            onClick={() => cancel.mutate({ runId: run.id, reason: tr("gl:chart_import.annule_depuis_l_ecran") })}>{tr("gl:chart_import.annuler_l_import")}</Button>}
          {open && canValidate && <Button size="sm" className="h-8 text-xs" disabled={errors > 0 || blockedByOwner || validate.isPending}
            onClick={() => validate.mutate(run.id)}>{tr("gl:chart_import.valider_l_import")}</Button>}
        </div>
      </div>
      <div className="flex flex-wrap gap-1 text-xs" role="group" aria-label={tr("gl:chart_import.filtrer_les_lignes")}>
        {([["all", tr("gl:chart_import.toutes")], ["error", tr("gl:chart_import.erreurs")], ["warning", tr("gl:chart_import.a_verifier")]] as const).map(([v, l]) => (
          <Button key={v} size="sm" variant={filter === v ? "default" : "outline"} className="h-7 text-[11px]" onClick={() => setFilter(v)}>{l}</Button>))}
      </div>
      {open && canImport && picked.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/30 p-2 text-xs" role="group" aria-label={tr("gl:chart_import.correction_groupee")}>
          <span>{picked.size} {tr("gl:chart_import.ligne_s_selectionnee_s")}</span>
          <select aria-label={tr("gl:chart_import.type_a_appliquer")} className="h-8 rounded-md border border-input bg-background px-2 text-xs" value={bulkType} onChange={(e) => setBulkType(e.target.value)}>
            <option value="">{tr("gl:chart_import.choisir_un_type")}</option>
            {TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <Button size="sm" className="h-8 text-xs" disabled={!bulkType || bulk.isPending} onClick={() => applyBulk(false)}>{tr("gl:chart_import.appliquer_le_type")}</Button>
          <Button size="sm" variant="outline" className="h-8 text-xs" disabled={bulk.isPending} onClick={() => applyBulk(true)}>{tr("gl:chart_import.ignorer_la_selection")}</Button>
          <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setPicked(new Set())}>{tr("gl:chart_import.deselectionner")}</Button>
        </div>
      )}
      {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : (
        <div className="overflow-x-auto max-h-[28rem] overflow-y-auto rounded-md border border-border">
          <Table aria-label={tr("gl:chart_import.nouvel_import")} className="w-full text-xs" data-testid="import-rows">
            <thead className="sticky top-0 bg-card"><tr className="text-muted-foreground border-b border-border">
              {open && canImport && <th className="p-2 w-8"><Checkbox aria-label={tr("gl:chart_import.tout_selectionner")} checked={allPicked} disabled={shownIds.length === 0}
                onCheckedChange={(v) => setPicked(v ? new Set([...picked, ...shownIds]) : new Set([...picked].filter((id) => !shownIds.includes(id))))} /></th>}
              <th className="text-left p-2">{tr("gl:chart_import.ligne")}</th><th className="text-left">{tr("gl:chart_import.code")}</th><th className="text-left">{tr("gl:chart_import.intitule")}</th><th className="text-left">{tr("gl:chart_import.type")}</th>
              <th className="text-left">{tr("gl:chart_import.parent")}</th><th className="text-left">{tr("gl:chart_import.action")}</th><th className="text-left">{tr("gl:chart_import.etat")}</th><th className="text-left">{tr("gl:chart_import.messages")}</th><th />
            </tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} data-testid="import-row" className="border-b border-border/50 align-top">
                  {open && canImport && <td className="p-2"><Checkbox aria-label={tr("gl:chart_import.selectionner_la_ligne_line_no", { line_no: r.line_no })} checked={picked.has(r.id)} onCheckedChange={(v) => togglePick(r.id, v === true)} /></td>}
                  <td className="p-2 tabular-nums">{r.line_no}</td><td className="font-mono">{r.code ?? "—"}</td><td>{r.name ?? "—"}{r.is_header ? tr("gl:chart_import.regroupement") : ""}</td>
                  <td>{typeLabel(r.account_type)}</td><td className="font-mono">{r.parent_code ?? ""}</td><td>{ACTION[r.action]}</td>
                  <td><StatusBadge status={STATUS[r.status][0]} label={STATUS[r.status][1]} /></td>
                  <td className="text-muted-foreground">{r.messages.join(" ; ")}</td>
                  <td className="pl-2 whitespace-nowrap">{open && canImport && <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => setEdit(r)}>{tr("gl:chart_import.corriger")}</Button>}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}
      {edit && <EditRowDialog row={edit} onClose={() => setEdit(null)} />}
    </section>
  );
}

function EditRowDialog({ row, onClose }: { row: ImportRunRow; onClose: () => void }) {
  const update = useUpdateImportRow();
  const [f, setF] = useState({ code: row.code ?? "", name: row.name ?? "", type: row.account_type ?? "", parent: row.parent_code ?? "", header: row.is_header });
  const submit = (skip: boolean) => update.mutate({ id: row.id, code: f.code, name: f.name, type: f.type || null, parent: f.parent || null, header: f.header, skip }, { onSuccess: onClose });
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-sm">{tr("gl:chart_import.corriger_la_ligne")} {row.line_no}</DialogTitle>
          <DialogDescription className="text-xs">{row.messages.join(" ; ") || tr("gl:chart_import.ligne_conforme")}</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="imp-edit-code">{tr("gl:chart_import.code")}</Label>
            <Input id="imp-edit-code" className="h-8 text-xs font-mono" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></div>
          <div className="col-span-1 sm:col-span-2 space-y-1.5"><Label className="text-xs" htmlFor="imp-edit-name">{tr("gl:chart_import.intitule")}</Label>
            <Input id="imp-edit-name" className="h-8 text-xs" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="imp-edit-type">{tr("gl:chart_import.type")}</Label>
            <select id="imp-edit-type" className="w-full h-8 rounded-md border border-input bg-background px-2 text-xs" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>
              <option value="">{tr("gl:chart_import.deduit_du_referentiel")}</option>
              {TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select></div>
          <div className="space-y-1.5"><Label className="text-xs" htmlFor="imp-edit-parent">{tr("gl:chart_import.parent")}</Label>
            <Input id="imp-edit-parent" className="h-8 text-xs font-mono" value={f.parent} onChange={(e) => setF({ ...f, parent: e.target.value })} /></div>
          <label className="flex items-end gap-2 text-xs pb-1.5"><Switch aria-label={tr("gl:chart_import.compte_de_regroupement")} checked={f.header} onCheckedChange={(v) => setF({ ...f, header: v })} />{tr("gl:chart_import.regroupement_2")}</label>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" disabled={update.isPending} onClick={() => submit(true)}>{tr("gl:chart_import.ignorer_la_ligne")}</Button>
          <Button size="sm" disabled={update.isPending} onClick={() => submit(false)}>{tr("gl:chart_import.enregistrer_et_recontroler")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
