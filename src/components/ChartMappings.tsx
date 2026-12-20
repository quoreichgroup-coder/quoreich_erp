import { Table } from "@/components/ui/table";
import { useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge } from "@/components/StatusBadge";
import { useAuth } from "@/contexts/AuthContext";
import { useMyAccess } from "@/hooks/use-my-access";
import { useFrameworks } from "@/hooks/use-chart-frameworks";
import { useImportSettings, useSaveImportSettings } from "@/hooks/use-chart-import";
import { Switch } from "@/components/ui/switch";
import { ExportButtons } from "@/components/ExportButtons";
import { readTableFile, TABLE_FILE_ACCEPT } from "@/lib/table-file";
import { MAPPING_TEMPLATE_COLUMNS, mappingImportRows, mappingTemplateRows } from "@/lib/chart-import";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { tr } from "@/i18n";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { lazyValue } from "@/i18n/lazy-value";
import {
  useArchiveMapping, useChartMappings, useCompareMapping, useCreateMapping, useCreateSecondaryChart, useDecideMappingLines,
  useImportMappingLines, useMappedTrialBalance, useMappingLineAuthors, useProposeMapping, useSecondaryCharts, useSetMappingLines, useValidateMapping,
  type ChartMapping, type CompareRow,
} from "@/hooks/use-chart-mappings";

/*
 * Correspondances entre plans (V66, lot PC-5) : plan opérationnel → référentiel ou plan secondaire.
 * Proposition automatique jamais validée d'office ; décision par une autre personne ; balance convertie
 * et export.
 */
const LINE_STATUS: Record<string, [string, string]> = lazyValue(() => ({ proposed: ["warning", tr("gl:chart_mappings.proposee")], validated: ["success", tr("gl:chart_mappings.validee")], rejected: ["error", tr("gl:chart_mappings.refusee")] }));
const MAP_STATUS: Record<string, [string, string]> = lazyValue(() => ({ draft: ["warning", tr("gl:chart_mappings.brouillon")], validated: ["success", tr("gl:chart_mappings.validee")], archived: ["neutral", tr("gl:chart_mappings.archivee")] }));
const METHOD: Record<string, string> = lazyValue(() => ({ same_code: tr("gl:chart_mappings.meme_code"), prefix: tr("gl:chart_mappings.prefixe"), label: tr("gl:chart_mappings.intitule"), manual: tr("gl:chart_mappings.manuelle") }));
const fmt = (n: number) => formatNumber(Number(n || 0), { maximumFractionDigits: 2 });
const year = new Date().getFullYear();

export function ChartMappings() {
  const { data: access } = useMyAccess();
  const perms = access?.permissions ?? [];
  const canAdmin = perms.includes("accounting.chart_admin");
  const canPropose = perms.includes("accounting.mapping");
  const canValidate = perms.includes("accounting.mapping_validate");
  const { data: mappings = [], isLoading } = useChartMappings();
  const { data: charts = [] } = useSecondaryCharts();
  const { data: fw } = useFrameworks();
  const [selected, setSelected] = useState<string | null>(null);
  const mapping = mappings.find((m) => m.id === selected) ?? null;
  const targetLabel = (m: ChartMapping) => m.target_framework
    ? fw?.frameworks.find((f) => f.code === m.target_framework)?.name ?? m.target_framework
    : charts.find((c) => c.id === m.target_chart_id)?.name ?? tr("gl:chart_mappings.plan_secondaire");

  return (
    <div className="space-y-3">
      <MappingSettings canEdit={canAdmin} />
      <SecondaryChartsCard canAdmin={canAdmin} />
      {canPropose && <NewMapping />}
      <section aria-label={tr("gl:chart_mappings.correspondances")} className="card-elevated overflow-x-auto">
        <Table aria-label={tr("gl:chart_mappings.chart_mappings")} className="w-full text-xs" data-testid="mappings">
          <thead><tr className="bg-muted/30 text-muted-foreground"><th className="text-left p-2">{tr("gl:chart_mappings.correspondance")}</th><th className="text-left">{tr("gl:chart_mappings.cible")}</th><th className="text-left">{tr("gl:chart_mappings.etat")}</th><th className="text-left">{tr("gl:chart_mappings.creee_le")}</th></tr></thead>
          <tbody>
            {isLoading && <tr><td colSpan={4} className="p-4 text-center"><Loader2 className="w-4 h-4 animate-spin inline" /></td></tr>}
            {!isLoading && mappings.length === 0 && <tr><td colSpan={4} className="p-4 text-center text-muted-foreground">{tr("gl:chart_mappings.aucune_correspondance")}</td></tr>}
            {mappings.map((m) => (
              <tr key={m.id} data-testid="mapping-row" onClick={() => setSelected(m.id)} className={cn("border-t border-border/50 cursor-pointer hover:bg-muted/30", m.id === selected && "bg-primary/5")}>
                <td className="p-2 font-medium"><Button type="button" variant="link" className="h-auto min-h-11 max-w-full justify-start whitespace-normal p-0 text-left md:min-h-0 md:whitespace-nowrap" onClick={(event) => { event.stopPropagation(); setSelected(m.id); }}>{m.name}</Button></td><td>{targetLabel(m)}</td>
                <td><StatusBadge status={MAP_STATUS[m.status][0]} label={MAP_STATUS[m.status][1]} /></td>
                <td>{formatDate(m.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      </section>
      {mapping && <MappingDetail mapping={mapping} title={`${mapping.name} → ${targetLabel(mapping)}`} canPropose={canPropose} canValidate={canValidate} />}
    </div>
  );
}

function MappingSettings({ canEdit }: { canEdit: boolean }) {
  const { data } = useImportSettings();
  const save = useSaveImportSettings();
  if (!data) return null;
  return (
    <section aria-label={tr("gl:chart_mappings.parametres_des_correspondances")} className="bg-card border border-border rounded-lg p-3 text-xs">
      <label className="flex items-center gap-2"><Switch aria-label={tr("gl:chart_mappings.correspondances_validees_par_une_autre_personne")} checked={data.mapping_second_person} disabled={!canEdit || save.isPending}
        onCheckedChange={(v) => save.mutate({ ...data, mapping_second_person: v })} />{tr("gl:chart_mappings.une_correspondance_est_validee_par_une_autre")}</label>
    </section>
  );
}

function SecondaryChartsCard({ canAdmin }: { canAdmin: boolean }) {
  const { data: charts = [] } = useSecondaryCharts();
  const { data: fw } = useFrameworks();
  const create = useCreateSecondaryChart();
  const [f, setF] = useState({ code: "", name: "", framework: "" });
  return (
    <section aria-label={tr("gl:chart_mappings.plans_secondaires")} className="card-elevated p-4 space-y-2">
      <h2 className="text-sm font-semibold">{tr("gl:chart_mappings.plans_secondaires")}</h2>
      <p className="text-[11px] text-muted-foreground">{tr("gl:chart_mappings.plan_de_groupe_plan_d_un_autre")}</p>
      {charts.length > 0 && <ul className="text-xs space-y-0.5" data-testid="secondary-charts">{charts.map((c) => <li key={c.id}><span className="font-mono">{c.code}</span> {c.name}{c.framework_code ? ` · ${c.framework_code} ${c.framework_version ?? ""}` : ""}</li>)}</ul>}
      {canAdmin && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1"><Label className="text-xs" htmlFor="sc-code">{tr("gl:chart_mappings.code_du_plan")}</Label><Input id="sc-code" className="h-8 text-xs w-32" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></div>
          <div className="space-y-1"><Label className="text-xs" htmlFor="sc-name">{tr("gl:chart_mappings.nom_du_plan")}</Label><Input id="sc-name" className="h-8 text-xs w-56" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div className="space-y-1 min-w-0 max-w-full"><Label className="text-xs" htmlFor="sc-fw">{tr("gl:chart_mappings.comptes_repris_de")}</Label>
            <select id="sc-fw" className="h-8 w-full max-w-full rounded-md border border-input bg-background px-2 text-xs" value={f.framework} onChange={(e) => setF({ ...f, framework: e.target.value })}>
              <option value="">{tr("gl:chart_mappings.plan_vide")}</option>
              {(fw?.frameworks ?? []).map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}
            </select></div>
          <Button size="sm" className="h-8 text-xs" disabled={!/^[A-Z0-9_-]{1,30}$/.test(f.code) || !f.name.trim() || create.isPending}
            onClick={() => create.mutate({ code: f.code, name: f.name, framework: f.framework || null }, { onSuccess: () => setF({ code: "", name: "", framework: "" }) })}>{tr("gl:chart_mappings.creer_le_plan_secondaire")}</Button>
        </div>
      )}
    </section>
  );
}

function NewMapping() {
  const { data: charts = [] } = useSecondaryCharts();
  const { data: fw } = useFrameworks();
  const create = useCreateMapping();
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const submit = () => {
    const [kind, id] = target.split(":");
    create.mutate({ name, framework: kind === "fw" ? id : null, chart: kind === "chart" ? id : null }, { onSuccess: () => { setName(""); setTarget(""); } });
  };
  return (
    <section aria-label={tr("gl:chart_mappings.nouvelle_correspondance")} className="bg-card border border-border rounded-lg p-3 flex flex-wrap items-end gap-2">
      <div className="space-y-1"><Label className="text-xs" htmlFor="map-name">{tr("gl:chart_mappings.nom_de_la_correspondance")}</Label><Input id="map-name" className="h-8 text-xs w-64" value={name} onChange={(e) => setName(e.target.value)} /></div>
      <div className="space-y-1 min-w-0 max-w-full"><Label className="text-xs" htmlFor="map-target">{tr("gl:chart_mappings.plan_cible")}</Label>
        <select id="map-target" className="h-8 w-full max-w-full rounded-md border border-input bg-background px-2 text-xs" value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">{tr("gl:chart_mappings.choisir")}</option>
          <optgroup label={tr("gl:chart_mappings.referentiels")}>{(fw?.frameworks ?? []).map((x) => <option key={x.code} value={`fw:${x.code}`}>{x.name}</option>)}</optgroup>
          <optgroup label={tr("gl:chart_mappings.plans_secondaires")}>{charts.map((c) => <option key={c.id} value={`chart:${c.id}`}>{c.name}</option>)}</optgroup>
        </select></div>
      <Button size="sm" className="h-8 text-xs" disabled={!name.trim() || !target || create.isPending} onClick={submit}>{tr("gl:chart_mappings.creer_la_correspondance")}</Button>
    </section>
  );
}

function MappingDetail({ mapping, title, canPropose, canValidate }: { mapping: ChartMapping; title: string; canPropose: boolean; canValidate: boolean }) {
  const { user } = useAuth();
  const { data: rows = [], isLoading } = useCompareMapping(mapping.id);
  const { data: authors = [] } = useMappingLineAuthors(mapping.id);
  const propose = useProposeMapping();
  const decide = useDecideMappingLines();
  const validate = useValidateMapping();
  const archive = useArchiveMapping();
  const [filter, setFilter] = useState<"all" | "proposed" | "finding">("all");
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [edit, setEdit] = useState<CompareRow | null>(null);
  const [reject, setReject] = useState(false);
  const [reason, setReason] = useState("");
  const [period, setPeriod] = useState({ from: `${year}-01-01`, to: new Date().toISOString().slice(0, 10), show: false });
  const { data: balance = [], isFetching } = useMappedTrialBalance(mapping.id, period.from, period.to, period.show);
  const draft = mapping.status === "draft";
  const { data: settings } = useImportSettings();
  const strict = settings?.mapping_second_person ?? true;
  const mine = useMemo(() => new Set(strict ? authors.filter((a) => a.proposed_by === user?.id).map((a) => a.id) : []), [authors, user?.id, strict]);
  const shown = rows.filter((r) => filter === "all" || (filter === "proposed" ? r.status === "proposed" : !!r.finding));
  const decidable = shown.filter((r) => r.line_id && r.status === "proposed" && !mine.has(r.line_id)).map((r) => r.line_id!);
  const selection = [...checked].filter((id) => decidable.includes(id));
  const count = (f: (r: CompareRow) => boolean) => rows.filter(f).length;
  const importLines = useImportMappingLines();
  const template = mappingTemplateRows(rows);
  const readTemplate = async (f: File) => {
    try {
      const t = await readTableFile(f);
      const { missing, rows: lines } = mappingImportRows(t.records, t.headers);
      if (missing.length) { toast.error(tr("gl:chart_mappings.colonne_s_introuvable_s_v0_en_tetes", { v0: missing.join(", ") })); return; }
      importLines.mutate({ mapping: mapping.id, rows: lines });
    } catch (e) { toast.error((e as Error).message); }
  };
  return (
    <section aria-label={tr("gl:chart_mappings.detail_de_la_correspondance")} className="card-elevated p-4 space-y-3">
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="text-xs text-muted-foreground" data-testid="mapping-summary">
            {count((r) => r.status === "validated")} {tr("gl:chart_mappings.validee_s")} {count((r) => r.status === "proposed")} {tr("gl:chart_mappings.proposee_s")} {count((r) => r.finding === "Compte non couvert")} {tr("gl:chart_mappings.compte_s_non_couvert_s")} {count((r) => r.finding === "Type différent")} {tr("gl:chart_mappings.type_s_different_s")}
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <ExportButtons label={tr("gl:chart_mappings.modele_de_correspondance")} rows={template} columns={MAPPING_TEMPLATE_COLUMNS} filename={`correspondance-${mapping.name}`.replace(/[^\p{L}\p{N}_-]+/gu, "-")} sheetName="Correspondance" />
          {draft && canPropose && <label className="inline-flex items-center h-8 px-3 text-xs rounded-md border border-input bg-background cursor-pointer hover:bg-muted/50">
            {tr("gl:chart_mappings.importer_le_modele_rempli")}<input type="file" aria-label={tr("gl:chart_mappings.importer_le_modele_de_correspondance_rempli")} accept={TABLE_FILE_ACCEPT} className="sr-only" disabled={importLines.isPending}
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void readTemplate(f); }} /></label>}
          {draft && canPropose && <Button size="sm" variant="outline" className="h-8 text-xs" disabled={propose.isPending} onClick={() => propose.mutate(mapping.id)}>{tr("gl:chart_mappings.proposer_automatiquement")}</Button>}
          {draft && canValidate && <Button size="sm" className="h-8 text-xs" disabled={validate.isPending} onClick={() => validate.mutate(mapping.id)}>{tr("gl:chart_mappings.valider_la_correspondance")}</Button>}
          {mapping.status !== "archived" && canValidate && <Button size="sm" variant="ghost" className="h-8 text-xs" disabled={archive.isPending} onClick={() => archive.mutate(mapping.id)}>{tr("gl:chart_mappings.archiver")}</Button>}
        </div>
      </div>
      <div className="flex gap-1 items-center flex-wrap" role="group" aria-label={tr("gl:chart_mappings.filtrer_les_correspondances")}>
        {([["all", tr("gl:chart_mappings.toutes")], ["proposed", tr("gl:chart_mappings.a_decider")], ["finding", tr("gl:chart_mappings.ecarts")]] as const).map(([v, l]) => (
          <Button key={v} size="sm" variant={filter === v ? "default" : "outline"} className="h-7 text-[11px]" onClick={() => setFilter(v)}>{l}</Button>))}
        {draft && canValidate && <>
          <Button size="sm" variant="outline" className="h-7 text-[11px] ml-auto" onClick={() => setChecked(new Set(decidable))}>{tr("gl:chart_mappings.tout_selectionner")}{decidable.length})</Button>
          <Button size="sm" className="h-7 text-[11px]" disabled={selection.length === 0 || decide.isPending}
            onClick={() => decide.mutate({ mapping: mapping.id, lines: selection, approve: true }, { onSuccess: () => setChecked(new Set()) })}>{tr("gl:chart_mappings.valider_la_selection")}{selection.length})</Button>
          <Button size="sm" variant="outline" className="h-7 text-[11px]" disabled={selection.length === 0} onClick={() => { setReason(""); setReject(true); }}>{tr("gl:chart_mappings.refuser_la_selection")}</Button>
        </>}
      </div>
      {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : (
        <div className="overflow-x-auto max-h-[28rem] overflow-y-auto rounded-md border border-border">
          <Table aria-label={tr("gl:chart_mappings.plans_secondaires")} className="w-full text-xs" data-testid="mapping-lines">
            <thead className="sticky top-0 bg-card"><tr className="text-muted-foreground border-b border-border">
              <th className="p-2" /><th className="text-left">{tr("gl:chart_mappings.compte_source")}</th><th className="text-left">{tr("gl:chart_mappings.compte_cible")}</th><th className="text-right">{tr("gl:chart_mappings.cle")}</th>
              <th className="text-left pl-2">{tr("gl:chart_mappings.methode")}</th><th className="text-left">{tr("gl:chart_mappings.etat")}</th><th className="text-left">{tr("gl:chart_mappings.ecart")}</th><th />
            </tr></thead>
            <tbody>
              {shown.map((r, i) => (
                <tr key={`${r.source_account_id}-${r.line_id ?? i}`} data-testid="mapping-line" className="border-b border-border/50">
                  <td className="p-2">{r.line_id && decidable.includes(r.line_id) && <input type="checkbox" aria-label={tr("gl:chart_mappings.selectionner_source_code_target_code", { source_code: r.source_code, target_code: r.target_code })}
                    checked={checked.has(r.line_id)} onChange={(e) => { const n = new Set(checked); if (e.target.checked) n.add(r.line_id!); else n.delete(r.line_id!); setChecked(n); }} />}</td>
                  <td><span className="font-mono">{r.source_code}</span> {r.source_name}{r.lines > 0 ? <span className="text-muted-foreground"> · {r.lines} {tr("gl:chart_mappings.l")}</span> : ""}</td>
                  <td>{r.target_code ? <><span className="font-mono">{r.target_code}</span> {r.target_name}</> : "—"}</td>
                  <td className="text-right tabular-nums">{r.ratio != null ? `${fmt(r.ratio)} %` : ""}</td>
                  <td className="pl-2">{r.method ? METHOD[r.method] : ""}</td>
                  <td>{r.status && <StatusBadge status={LINE_STATUS[r.status][0]} label={LINE_STATUS[r.status][1]} />}{r.line_id && mine.has(r.line_id) && r.status === "proposed" ? <span className="text-muted-foreground"> {tr("gl:chart_mappings.vous")}</span> : ""}</td>
                  <td className={cn(r.finding && "text-destructive")}>{r.finding ?? ""}</td>
                  <td className="pl-2">{draft && canPropose && <Button size="sm" variant="ghost" className="h-6 text-[10px]" onClick={() => setEdit(r)}>{tr("gl:chart_mappings.modifier")}</Button>}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      )}

      <div className="border-t border-border pt-3 space-y-2">
        <div className="flex flex-wrap items-end gap-2">
          <h3 className="text-xs font-semibold mr-2">{tr("gl:chart_mappings.balance_convertie_lignes_validees")}</h3>
          <div className="space-y-1"><Label className="text-xs" htmlFor="mtb-from">{tr("gl:chart_mappings.du")}</Label><Input id="mtb-from" type="date" className="h-8 text-xs w-36" value={period.from} onChange={(e) => setPeriod({ ...period, from: e.target.value })} /></div>
          <div className="space-y-1"><Label className="text-xs" htmlFor="mtb-to">{tr("gl:chart_mappings.au")}</Label><Input id="mtb-to" type="date" className="h-8 text-xs w-36" value={period.to} onChange={(e) => setPeriod({ ...period, to: e.target.value })} /></div>
          <Button size="sm" variant="outline" className="h-8 text-xs" onClick={() => setPeriod({ ...period, show: true })}>{tr("gl:chart_mappings.calculer")}</Button>
          <ExportButtons label={tr("gl:chart_mappings.exporter_la_balance")} filename="balance-convertie" sheetName="Balance convertie"
            rows={balance.map((b) => ({ code: b.target_code, name: b.target_name, debit: Number(b.debit), credit: Number(b.credit), balance: Number(b.balance), sources: b.sources }))}
            columns={[{ key: "code", header: tr("gl:chart_mappings.compte"), width: 14 }, { key: "name", header: tr("gl:chart_mappings.intitule"), width: 40 }, { key: "debit", header: tr("gl:chart_mappings.debit"), width: 16 },
              { key: "credit", header: tr("gl:chart_mappings.credit"), width: 16 }, { key: "balance", header: tr("gl:chart_mappings.solde"), width: 16 }, { key: "sources", header: tr("gl:chart_mappings.comptes_source"), width: 30 }]} />
        </div>
        {period.show && (isFetching ? <Loader2 className="w-4 h-4 animate-spin" /> : (
          <Table aria-label={tr("gl:chart_mappings.balance_convertie_lignes_validees")} className="w-full text-xs" data-testid="mapped-balance">
            <thead><tr className="text-muted-foreground border-b border-border"><th className="text-left p-1">{tr("gl:chart_mappings.compte")}</th><th className="text-right">{tr("gl:chart_mappings.debit")}</th><th className="text-right">{tr("gl:chart_mappings.credit")}</th><th className="text-right pr-2">{tr("gl:chart_mappings.solde")}</th></tr></thead>
            <tbody>{balance.map((b) => (
              <tr key={b.target_code} data-testid="mapped-balance-line" className="border-b border-border/50"><td className="p-1"><span className="font-mono">{b.target_code}</span> {b.target_name}</td>
                <td className="text-right tabular-nums">{fmt(b.debit)}</td><td className="text-right tabular-nums">{fmt(b.credit)}</td><td className="text-right tabular-nums pr-2">{fmt(b.balance)}</td></tr>))}</tbody>
          </Table>))}
      </div>

      {edit && <EditMappingDialog mappingId={mapping.id} row={edit} rows={rows} onClose={() => setEdit(null)} />}
      {reject && (
        <Dialog open onOpenChange={(o) => { if (!o) setReject(false); }}>
          <DialogContent className="max-w-md">
            <DialogHeader><DialogTitle className="text-sm">{tr("gl:chart_mappings.refuser")} {selection.length} {tr("gl:chart_mappings.correspondance_s")}</DialogTitle>
              <DialogDescription className="text-xs">{tr("gl:chart_mappings.le_motif_est_conserve_sur_chaque_ligne")}</DialogDescription></DialogHeader>
            <div className="space-y-1.5"><Label className="text-xs" htmlFor="map-reject">{tr("gl:chart_mappings.motif")}</Label><Input id="map-reject" className="h-8 text-xs" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
            <DialogFooter><Button variant="outline" size="sm" onClick={() => setReject(false)}>{tr("gl:chart_mappings.annuler")}</Button>
              <Button size="sm" disabled={!reason.trim() || decide.isPending} onClick={() => decide.mutate({ mapping: mapping.id, lines: selection, approve: false, comment: reason },
                { onSuccess: () => { setReject(false); setChecked(new Set()); } })}>{tr("gl:chart_mappings.refuser")}</Button></DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}

function EditMappingDialog({ mappingId, row, rows, onClose }: { mappingId: string; row: CompareRow; rows: CompareRow[]; onClose: () => void }) {
  const set = useSetMappingLines();
  const existing = rows.filter((r) => r.source_account_id === row.source_account_id && r.target_code);
  const [targets, setTargets] = useState(existing.length ? existing.map((r) => ({ code: r.target_code!, ratio: String(r.ratio ?? 100) })) : [{ code: "", ratio: "100" }]);
  const [comment, setComment] = useState("");
  const sum = targets.reduce((s, t) => s + Number(t.ratio || 0), 0);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle className="text-sm">{tr("gl:chart_mappings.correspondance_du_compte")} {row.source_code} {tr("gl:chart_mappings.texte")} {row.source_name} {tr("gl:chart_mappings.texte_2")}</DialogTitle>
          <DialogDescription className="text-xs">{tr("gl:chart_mappings.une_ou_plusieurs_cibles_la_somme_des")}</DialogDescription></DialogHeader>
        <div className="space-y-2">
          {targets.map((t, i) => (
            <div key={i} className="flex flex-wrap items-end gap-2">
              <div className="space-y-1"><Label className="text-xs" htmlFor={`map-tgt-${i}`}>{tr("gl:chart_mappings.compte_cible")} {i + 1}</Label>
                <Input id={`map-tgt-${i}`} className="h-8 text-xs font-mono w-32" value={t.code} onChange={(e) => setTargets(targets.map((x, j) => j === i ? { ...x, code: e.target.value.trim() } : x))} /></div>
              <div className="space-y-1"><Label className="text-xs" htmlFor={`map-ratio-${i}`}>{tr("gl:chart_mappings.cle_2")} {i + 1}</Label>
                <Input id={`map-ratio-${i}`} type="number" className="h-8 text-xs w-24" value={t.ratio} onChange={(e) => setTargets(targets.map((x, j) => j === i ? { ...x, ratio: e.target.value } : x))} /></div>
              {targets.length > 1 && <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setTargets(targets.filter((_, j) => j !== i))}>{tr("gl:chart_mappings.retirer")}</Button>}
            </div>))}
          <Button size="sm" variant="outline" className="h-7 text-[11px]" onClick={() => setTargets([...targets, { code: "", ratio: "0" }])}>{tr("gl:chart_mappings.ajouter_une_cible")}</Button>
          <div className="space-y-1"><Label className="text-xs" htmlFor="map-comment">{tr("gl:chart_mappings.commentaire")}</Label><Input id="map-comment" className="h-8 text-xs" value={comment} onChange={(e) => setComment(e.target.value)} /></div>
          <p className={cn("text-xs", sum !== 100 ? "text-destructive" : "text-muted-foreground")}>{tr("gl:chart_mappings.total_des_cles")} {fmt(sum)} %</p>
        </div>
        <DialogFooter><Button variant="outline" size="sm" onClick={onClose}>{tr("gl:chart_mappings.annuler")}</Button>
          <Button size="sm" disabled={sum !== 100 || targets.some((t) => !t.code) || set.isPending}
            onClick={() => set.mutate({ mapping: mappingId, source: row.source_account_id, targets: targets.map((t) => ({ code: t.code, ratio: Number(t.ratio) })), comment }, { onSuccess: onClose })}>{tr("gl:chart_mappings.enregistrer")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
