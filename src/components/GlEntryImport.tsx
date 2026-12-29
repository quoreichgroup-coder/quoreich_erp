import { useState } from "react";
import { Check, Download, Loader2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { amount, day, LedgerList } from "@/components/ledger-grid";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuth } from "@/contexts/AuthContext";
import { useMyAccess } from "@/hooks/use-my-access";
import { useGLAccounts } from "@/hooks/use-journal-data";
import { useDecideGlEntryImport, useGlEntryImportRows, useGlEntryImports, usePrepareGlEntryImport, type GlEntryImport as Run } from "@/hooks/use-gl-entry-import";
import { detectEntryImportColumns, entryImportRowsFromFile, entryImportTemplateRows, missingEntryImportColumns, type EntryImportRow } from "@/lib/gl-entry-import";
import { readTableFile, TABLE_FILE_ACCEPT } from "@/lib/table-file";
import { exportToXLSX } from "@/lib/xlsx";
import { tr } from "@/i18n";
import { formatDate, formatNumber } from "@/lib/locale-format";
import { lazyValue } from "@/i18n/lazy-value";

const fmt = (n: number) => formatNumber(Number(n) || 0, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const STATUS: Record<Run["status"], string> = lazyValue(() => ({ prepared: tr("gl:entry_import.prepare"), validated: tr("gl:entry_import.importe"), cancelled: tr("gl:entry_import.annule") }));

const control = (r: Run) => (r.status === "prepared" ? r.blocking ?? tr("gl:entry_import.pret_a_valider") : "");

/**
 * V420 (WP32) — import d'écritures courantes depuis un fichier, colonnes détectées sans profil :
 * préparer (contrôle par ligne et par pièce dans la base), puis une autre personne valide = une écriture par pièce.
 */
export function GlEntryImport() {
  const { user } = useAuth();
  const { data: access } = useMyAccess();
  const perms = access?.permissions ?? [];
  const canPrepare = perms.includes("accounting.import");
  const canValidate = perms.includes("accounting.import_validate");
  const { data: accounts = [] } = useGLAccounts();
  const { data: runs = [], isPending, error } = useGlEntryImports();
  const prepare = usePrepareGlEntryImport();
  const decide = useDecideGlEntryImport();
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<EntryImportRow[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const current = runs.find((r) => r.id === selected) ?? runs.find((r) => r.status === "prepared") ?? null;
  const { data: lines = [] } = useGlEntryImportRows(current?.id ?? null);

  async function read(file: File) {
    setFileError(null); setRows([]); setFileName(file.name);
    try {
      const t = await readTableFile(file);
      const missing = missingEntryImportColumns(detectEntryImportColumns(t.headers));
      if (missing) { setFileError(missing); return; }
      const r = entryImportRowsFromFile(t);
      if (r.length === 0) setFileError(tr("gl:entry_import.aucune_ligne"));
      setRows(r);
    } catch (e: any) {
      setFileError(e?.message ?? tr("gl:entry_import.fichier_illisible"));
    }
  }

  function template() {
    exportToXLSX(entryImportTemplateRows(accounts), [
      { key: "piece", header: tr("gl:entry_import.piece"), width: 14 }, { key: "date", header: tr("gl:entry_import.date"), width: 12 },
      { key: "compte", header: tr("gl:entry_import.compte"), width: 12 }, { key: "libelle", header: tr("gl:entry_import.libelle"), width: 36 },
      { key: "debit", header: tr("gl:entry_import.debit"), width: 14 }, { key: "credit", header: tr("gl:entry_import.credit"), width: 14 },
      { key: "journal", header: tr("gl:entry_import.journal"), width: 10 }, { key: "section", header: tr("gl:entry_import.section"), width: 24 },
    ], "modele-import-ecritures.xlsx", tr("gl:entry_import.titre"));
  }

  return (
    <div className="flex max-w-5xl flex-col gap-4" data-testid="gl-entry-import">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{tr("gl:entry_import.titre")}</CardTitle>
          <CardDescription>{tr("gl:entry_import.description")}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="entry-import-file">{tr("gl:entry_import.fichier_excel_ou_csv")}</Label>
              <Input id="entry-import-file" type="file" accept={TABLE_FILE_ACCEPT} className="h-8 w-full sm:w-72 text-xs" disabled={!canPrepare}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); }} />
            </div>
            <Button size="sm" variant="outline" onClick={template} data-testid="entry-import-template">
              <Download className="mr-1 h-4 w-4" />{tr("gl:entry_import.modele")}
            </Button>
            <Button size="sm" data-testid="entry-import-prepare" disabled={!canPrepare || rows.length === 0 || prepare.isPending}
              onClick={() => prepare.mutate({ fileName, rows }, { onSuccess: (run) => { setSelected(run.id); setRows([]); } })}>
              {prepare.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Upload className="mr-1 h-4 w-4" />}{tr("gl:entry_import.preparer")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">{tr("gl:entry_import.colonnes_facultatives")}</p>
          {!canPrepare && <p className="text-xs text-muted-foreground">{tr("gl:entry_import.droit_requis")}</p>}
          {fileError && <p className="text-xs text-destructive" role="alert">{fileError}</p>}
          {rows.length > 0 && <p className="text-xs text-muted-foreground">{tr("gl:entry_import.lignes_lues", { count: rows.length, file: fileName })}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">{tr("gl:entry_import.imports")}</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3 overflow-x-auto">
          {isPending ? <Loader2 className="h-4 w-4 animate-spin" />
            : error ? <p className="text-xs text-destructive">{(error as Error).message}</p>
            : runs.length === 0 ? <p className="text-xs text-muted-foreground">{tr("gl:entry_import.aucun_import")}</p>
            : (
              <LedgerList<Run> id="gl-entry-imports" label={tr("gl:entry_import.imports")} empty="" rows={runs} rowKey={(r) => r.id} rowTestId="entry-import-run" onRow={(r) => setSelected(r.id)} rowClass={(r) => (r.id === current?.id ? "bg-muted/50" : undefined)} columns={[
                { key: "file", label: tr("gl:entry_import.fichier"), kind: "primary", text: (r) => r.file_name, cell: (r) => r.file_name ?? "—" },
                { key: "date", label: tr("gl:entry_import.prepare_le"), text: (r) => formatDate(r.created_at), sort: (r) => r.created_at, cell: (r) => formatDate(r.created_at) },
                { key: "state", label: tr("gl:entry_import.etat"), filter: "values", text: (r) => STATUS[r.status], cell: (r) => <Badge variant={r.status === "validated" ? "default" : "secondary"}>{STATUS[r.status]}</Badge> },
                amount("pieces", tr("gl:entry_import.pieces"), (r) => r.piece_count),
                amount("debit", tr("gl:entry_import.debit"), (r) => r.total_debit),
                { key: "check", label: tr("gl:entry_import.controle"), wide: true, text: control, cell: control },
                { key: "action", label: "", kind: "actions", pin: "end", cell: (r) => {
                  const own = r.created_by === user?.id;
                  return <div className="flex justify-end gap-1">
                    {r.status === "prepared" && canValidate && !r.blocking && (
                      <Button size="sm" data-testid="entry-import-validate" disabled={own || decide.isPending}
                        title={own ? tr("gl:entry_import.une_autre_personne_valide") : undefined}
                        onClick={(e) => { e.stopPropagation(); decide.mutate({ id: r.id, action: "validate" }); }}>
                        <Check className="mr-1 h-4 w-4" />{tr("gl:entry_import.valider")}
                      </Button>
                    )}
                    {r.status === "prepared" && (canPrepare || canValidate) && (
                      <Button size="sm" variant="outline" data-testid="entry-import-cancel" disabled={decide.isPending}
                        onClick={(e) => { e.stopPropagation(); decide.mutate({ id: r.id, action: "cancel" }); }}>
                        <X className="mr-1 h-4 w-4" />{tr("gl:entry_import.annuler")}
                      </Button>
                    )}
                  </div>;
                } },
              ]} />
            )}
          {current && lines.length > 0 && (
            <LedgerList<(typeof lines)[number]> id="gl-entry-import-rows" label={tr("gl:entry_import.lignes")} testId="entry-import-rows" empty="" scope={current.id} rows={lines} rowKey={(l) => l.id}
              rowClass={(l) => (l.status === "error" ? "text-destructive" : l.status === "ignored" ? "text-muted-foreground" : undefined)} columns={[
                { key: "row", label: tr("gl:entry_import.ligne"), kind: "primary", text: (l) => String(l.row_no), sort: (l) => l.row_no, cell: (l) => l.row_no },
                { key: "piece", label: tr("gl:entry_import.piece"), filter: "values", text: (l) => l.piece, cell: (l) => l.piece ?? "—" },
                day("date", tr("gl:entry_import.date"), (l) => l.entry_date),
                { key: "account", label: tr("gl:entry_import.compte"), filter: "values", text: (l) => l.account_code, cell: (l) => l.account_code ?? "—" },
                { key: "label", label: tr("gl:entry_import.libelle"), wide: true, text: (l) => l.label, cell: (l) => l.label ?? "" },
                { key: "journal", label: tr("gl:entry_import.journal"), filter: "values", text: (l) => l.journal_code ?? "", cell: (l) => l.journal_code ?? "—" },
                { key: "sections", label: tr("gl:entry_import.section"), filter: "values", text: (l) => l.sections ?? "", cell: (l) => l.sections ?? "—" },
                amount("debit", tr("gl:entry_import.debit"), (l) => l.debit),
                amount("credit", tr("gl:entry_import.credit"), (l) => l.credit),
                { key: "check", label: tr("gl:entry_import.controle"), wide: true, text: (l) => l.message ?? "OK", cell: (l) => l.message ?? "OK" },
              ]} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
