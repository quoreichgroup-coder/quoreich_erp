import { useState } from "react";
import { Check, Download, Loader2, Undo2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/contexts/AuthContext";
import { useMyAccess } from "@/hooks/use-my-access";
import { useGLAccounts } from "@/hooks/use-journal-data";
import { useDecideGlOpening, useReverseGlOpening, useGlOpeningApConcordance, useGlOpeningImports, useGlOpeningRows, usePrepareGlOpening, type GlOpeningImport } from "@/hooks/use-gl-opening";
import { detectOpeningColumns, missingOpeningColumns, openingRowsFromFile, openingTemplateRows, type OpeningRow } from "@/lib/gl-opening";
import { GlOpeningConcordance } from "@/components/GlOpeningConcordance";
import { readTableFile, TABLE_FILE_ACCEPT } from "@/lib/table-file";
import { exportToXLSX } from "@/lib/xlsx";

import { tr } from "@/i18n";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { lazyValue } from "@/i18n/lazy-value";
const fmt = (n: number) => formatNumber(Number(n) || 0, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const dateFr = (d: string) => formatDate(d);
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
  const { data: concordance } = useGlOpeningApConcordance(concordRun?.balance_date ?? null, concordImport);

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
              <Table aria-label={tr("gl:opening_import.reprises")}>
                <TableHeader><TableRow>
                  <TableHead>{tr("gl:opening_import.date_des_soldes")}</TableHead><TableHead>{tr("gl:opening_import.fichier")}</TableHead><TableHead>{tr("gl:opening_import.etat")}</TableHead>
                  <TableHead className="text-right">{tr("gl:opening_import.debit")}</TableHead><TableHead className="text-right">{tr("gl:opening_import.credit")}</TableHead><TableHead>{tr("gl:opening_import.controle")}</TableHead><TableHead />
                </TableRow></TableHeader>
                <TableBody>
                  {runs.map((r) => {
                    const own = r.created_by === user?.id;
                    const blocked = r.id === concordImport && concordance?.mode === "block" && !concordance.concordant;
                    return (
                      <TableRow key={r.id} data-testid="opening-run" className={r.id === current?.id ? "bg-muted/50" : undefined} onClick={() => setSelected(r.id)}>
                        <TableCell>{dateFr(r.balance_date)}</TableCell>
                        <TableCell className="text-xs">{r.file_name ?? "—"}</TableCell>
                        <TableCell><Badge variant={r.status === "validated" ? "default" : "secondary"}>{STATUS[r.status]}</Badge></TableCell>
                        <TableCell className="text-right">{fmt(r.total_debit)}</TableCell>
                        <TableCell className="text-right">{fmt(r.total_credit)}</TableCell>
                        <TableCell className="text-xs">{r.status === "prepared" ? (r.blocking ?? tr("gl:opening_import.prete_a_valider")) : ""}</TableCell>
                        <TableCell className="flex justify-end gap-1">
                          {r.status === "prepared" && canValidate && !r.blocking && (
                            <Button size="sm" data-testid="opening-validate" disabled={own || blocked || decide.isPending}
                              title={own ? tr("gl:opening_import.une_autre_personne_valide_la_reprise") : blocked ? tr("gl:opening_concordance.validation_bloquee") : undefined}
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
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          {current && lines.length > 0 && (
            <Table data-testid="opening-rows" aria-label={tr("gl:opening_import.soldes_d_ouverture")}>
              <TableHeader><TableRow>
                <TableHead>{tr("gl:opening_import.ligne")}</TableHead><TableHead>{tr("gl:opening_import.compte")}</TableHead><TableHead>{tr("gl:opening_import.intitule")}</TableHead>
                <TableHead className="text-right">{tr("gl:opening_import.debit")}</TableHead><TableHead className="text-right">{tr("gl:opening_import.credit")}</TableHead><TableHead>{tr("gl:opening_import.controle")}</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {lines.map((l) => (
                  <TableRow key={l.id} className={l.status === "error" ? "text-destructive" : l.status === "ignored" ? "text-muted-foreground" : undefined}>
                    <TableCell>{l.row_no}</TableCell><TableCell>{l.account_code ?? "—"}</TableCell><TableCell>{l.label ?? ""}</TableCell>
                    <TableCell className="text-right">{fmt(l.debit)}</TableCell><TableCell className="text-right">{fmt(l.credit)}</TableCell>
                    <TableCell className="text-xs">{l.message ?? "OK"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
      <GlOpeningConcordance balanceDate={concordRun?.balance_date ?? null} importId={concordImport} />
    </div>
  );
}
