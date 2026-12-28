import { useState } from "react";
import { Check, Download, Loader2, Undo2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { amount, day, LedgerList, text } from "@/components/ledger-grid";
import { useAuth } from "@/contexts/AuthContext";
import { useMyAccess } from "@/hooks/use-my-access";
import { useGLAccounts } from "@/hooks/use-journal-data";
import { useDecideGlOpening, useReverseGlOpening, useGlOpeningConcordance, useGlOpeningImports, useGlOpeningRows, usePrepareGlOpening, type GlOpeningImport } from "@/hooks/use-gl-opening";
import { detectOpeningColumns, missingOpeningColumns, openingRowsFromFile, openingTemplateRows, type OpeningRow } from "@/lib/gl-opening";
import { GlOpeningConcordance } from "@/components/GlOpeningConcordance";
import { readTableFile, TABLE_FILE_ACCEPT } from "@/lib/table-file";
import { exportToXLSX } from "@/lib/xlsx";

import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
const STATUS: Record<GlOpeningImport["status"], string> = lazyValue(() => ({ prepared: tr("gl:opening_import.preparee"), validated: tr("gl:opening_import.comptabilisee"), cancelled: tr("gl:opening_import.annulee") }));

/**
 * V362 — reprise des soldes d'ouverture (lot GL-3). Balance Excel ou CSV, colonnes détectées sans profil :
 * préparer (contrôle ligne par ligne par la base), puis une autre personne valide = une écriture « AN ».
 */
export function GlOpeningImport() {
  const { user } = useAuth();
  const { data: access } = useMyAccess();
  const perms = access?.permissions ?? [];
  const canPrepare = perms.includes("accounting.import");
  const canValidate = perms.includes("accounting.import_validate");
  const { data: accounts = [] } = useGLAccounts();
  const { data: runs = [], isPending, error } = useGlOpeningImports();
  const prepare = usePrepareGlOpening();
  const decide = useDecideGlOpening();
  const reverse = useReverseGlOpening();
  const [reversing, setReversing] = useState<string | null>(null);
  const [reverseReason, setReverseReason] = useState("");
  const [balanceDate, setBalanceDate] = useState("");
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<OpeningRow[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const current = runs.find((r) => r.id === selected) ?? runs.find((r) => r.status === "prepared") ?? null;
  const { data: lines = [] } = useGlOpeningRows(current?.id ?? null);
  // V369 : la concordance suit la reprise affichée, sinon la dernière validée (une reprise des dettes faite après reste signalée).
  const concordRun = current ?? runs.find((r) => r.status === "validated") ?? null;
  const concordImport = concordRun?.status === "prepared" ? concordRun.id : null;
  const { data: apConcordance } = useGlOpeningConcordance("ap", concordRun?.balance_date ?? null, concordImport);
  const { data: arConcordance } = useGlOpeningConcordance("ar", concordRun?.balance_date ?? null, concordImport);
  const blockedBy = [apConcordance, arConcordance].findIndex((c) => c?.mode === "block" && !c.concordant);

  async function read(file: File) {
    setFileError(null); setRows([]); setFileName(file.name);
    try {
      const t = await readTableFile(file);
      const missing = missingOpeningColumns(detectOpeningColumns(t.headers));
      if (missing) { setFileError(missing); return; }
      const r = openingRowsFromFile(t);
      if (r.length === 0) setFileError(tr("gl:opening_import.aucune_ligne_avec_un_montant_dans_ce"));
      setRows(r);
    } catch (e: any) {
      setFileError(e?.message ?? tr("gl:opening_import.fichier_illisible"));
    }
  }

  function template() {
    exportToXLSX(openingTemplateRows(accounts as any[]), [
      { key: "compte", header: tr("gl:opening_import.compte"), width: 12 }, { key: "intitule", header: tr("gl:opening_import.intitule"), width: 40 },
      { key: "debit", header: tr("gl:opening_import.debit"), width: 16 }, { key: "credit", header: tr("gl:opening_import.credit"), width: 16 },
    ], "modele-soldes-ouverture.xlsx", tr("gl:opening_import.soldes_d_ouverture"));
  }

  return (
    <div className="flex max-w-5xl flex-col gap-4" data-testid="gl-opening">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{tr("gl:opening_import.reprise_des_soldes_d_ouverture")}</CardTitle>
          <CardDescription>
            {tr("gl:opening_import.balance_de_cloture_de_l_ancien_logiciel")}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="opening-date">{tr("gl:opening_import.date_des_soldes")}</Label>
              <Input id="opening-date" type="date" className="h-8 w-44 text-xs" value={balanceDate} onChange={(e) => setBalanceDate(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="opening-file">{tr("gl:opening_import.fichier_de_balance_excel_ou_csv")}</Label>
              <Input id="opening-file" type="file" accept={TABLE_FILE_ACCEPT} className="h-8 w-full sm:w-72 text-xs" disabled={!canPrepare}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); }} />
            </div>
            <Button size="sm" variant="outline" onClick={template} data-testid="opening-template">
              <Download className="mr-1 h-4 w-4" />{tr("gl:opening_import.modele_comptes_de_bilan")}
            </Button>
            <Button size="sm" data-testid="opening-prepare" disabled={!canPrepare || !balanceDate || rows.length === 0 || prepare.isPending}
              onClick={() => prepare.mutate({ balanceDate, fileName, rows }, { onSuccess: (run) => { setSelected(run.id); setRows([]); } })}>
              {prepare.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Upload className="mr-1 h-4 w-4" />}{tr("gl:opening_import.preparer_la_reprise")}
            </Button>
          </div>
          {!canPrepare && <p className="text-xs text-muted-foreground">{tr("gl:opening_import.droit_requis_pour_preparer_accounting_import")}</p>}
          {fileError && <p className="text-xs text-destructive" role="alert">{fileError}</p>}
          {rows.length > 0 && <p className="text-xs text-muted-foreground">{rows.length} {tr("gl:opening_import.ligne_s_lue_s_dans")} {fileName}.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">{tr("gl:opening_import.reprises")}</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3">
          {isPending ? <Loader2 className="h-4 w-4 animate-spin" />
            : error ? <p className="text-xs text-destructive">{(error as Error).message}</p>
            : runs.length === 0 ? <p className="text-xs text-muted-foreground">{tr("gl:opening_import.aucune_reprise")}</p>
            : (
              <LedgerList<(typeof runs)[number]> id="gl-openings" rows={runs} rowKey={(r) => r.id} rowTestId="opening-run" rowClass={(r) => (r.id === current?.id ? "bg-muted/50" : undefined)} onRow={(r) => setSelected(r.id)}
                label={tr("gl:opening_import.reprises")} empty={tr("gl:opening_import.aucune_reprise")}
                columns={[
                  day("date", tr("gl:opening_import.date_des_soldes"), (r) => r.balance_date), text("file", tr("gl:opening_import.fichier"), (r) => r.file_name, { kind: "primary" }),
                  { key: "status", label: tr("gl:opening_import.etat"), filter: "values", text: (r) => STATUS[r.status], cell: (r) => <Badge variant={r.status === "validated" ? "default" : "secondary"}>{STATUS[r.status]}</Badge> },
                  amount("debit", tr("gl:opening_import.debit"), (r) => Number(r.total_debit)), amount("credit", tr("gl:opening_import.credit"), (r) => Number(r.total_credit)),
                  text("control", tr("gl:opening_import.controle"), (r) => (r.status === "prepared" ? r.blocking ?? tr("gl:opening_import.prete_a_valider") : ""), { wide: true }),
                  { key: "actions", label: "", kind: "actions", pin: "end", cell: (r) => {
                    const own = r.created_by === user?.id;
                    const blocked = r.id === concordImport && blockedBy >= 0;
                    return <div className="flex flex-wrap gap-1 md:justify-end">{r.status === "prepared" && canValidate && !r.blocking && (
                            <Button size="sm" data-testid="opening-validate" disabled={own || blocked || decide.isPending}
                              title={own ? tr("gl:opening_import.une_autre_personne_valide_la_reprise") : blocked ? tr(blockedBy === 1 ? "gl:opening_concordance.clients.validation_bloquee" : "gl:opening_concordance.validation_bloquee") : undefined}
                              onClick={(e) => { e.stopPropagation(); decide.mutate({ id: r.id, action: "validate" }); }}>
                              <Check className="mr-1 h-4 w-4" />{tr("gl:opening_import.valider")}
                            </Button>
                          )}
                          {r.status === "validated" && canValidate && reversing !== r.id && (
                            <Button size="sm" variant="outline" data-testid="opening-reverse" disabled={reverse.isPending}
                              onClick={(e) => { e.stopPropagation(); setReversing(r.id); setReverseReason(""); }}>
                              <Undo2 className="mr-1 h-4 w-4" />{tr("gl:opening_import.contre_passer")}
                            </Button>
                          )}
                          {reversing === r.id && (
                            <div className="flex flex-wrap items-center gap-1" onClick={(e) => e.stopPropagation()}>
                              <Input aria-label={tr("gl:opening_import.motif_de_la_contre_passation")} placeholder={tr("gl:opening_import.motif_de_la_contre_passation")}
                                className="h-8 w-48 text-xs" value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} data-testid="opening-reverse-reason" />
                              <Button size="sm" variant="destructive" data-testid="opening-reverse-confirm" disabled={!reverseReason.trim() || reverse.isPending}
                                onClick={() => reverse.mutate({ id: r.id, reason: reverseReason.trim() }, { onSuccess: () => setReversing(null) })}>
                                {tr("gl:opening_import.confirmer")}
                              </Button>
                              <Button size="sm" variant="ghost" onClick={() => setReversing(null)}>{tr("gl:opening_import.annuler")}</Button>
                            </div>
                          )}
                          {r.status === "prepared" && (canPrepare || canValidate) && (
                            <Button size="sm" variant="outline" data-testid="opening-cancel" disabled={decide.isPending}
                              onClick={(e) => { e.stopPropagation(); decide.mutate({ id: r.id, action: "cancel" }); }}>
                              <X className="mr-1 h-4 w-4" />{tr("gl:opening_import.annuler")}
                            </Button>
                          )}</div>;
                  } },
                ]} />
            )}
          {current && lines.length > 0 && (
            <LedgerList<(typeof lines)[number]> id="gl-opening-lines" rows={lines} rowKey={(l) => l.id} testId="opening-rows" scope={current.id}
              rowClass={(l) => (l.status === "error" ? "text-destructive" : l.status === "ignored" ? "text-muted-foreground" : undefined)}
              label={tr("gl:opening_import.soldes_d_ouverture")} empty="—"
              columns={[
                { key: "line", label: tr("gl:opening_import.ligne"), text: (l) => String(l.row_no), sort: (l) => l.row_no }, text("account", tr("gl:opening_import.compte"), (l) => l.account_code, { kind: "primary", cellClassName: "font-mono" }),
                text("label", tr("gl:opening_import.intitule"), (l) => l.label, { wide: true }), amount("debit", tr("gl:opening_import.debit"), (l) => Number(l.debit)), amount("credit", tr("gl:opening_import.credit"), (l) => Number(l.credit)),
                text("control", tr("gl:opening_import.controle"), (l) => l.message ?? "OK", { filter: "values", wide: true }),
              ]} />
          )}
        </CardContent>
      </Card>
      <GlOpeningConcordance balanceDate={concordRun?.balance_date ?? null} importId={concordImport} />
      <GlOpeningConcordance kind="ar" balanceDate={concordRun?.balance_date ?? null} importId={concordImport} />
    </div>
  );
}
