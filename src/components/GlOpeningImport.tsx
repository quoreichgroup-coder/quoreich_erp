import { useState } from "react";
import { Check, Download, Loader2, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAuth } from "@/contexts/AuthContext";
import { useMyAccess } from "@/hooks/use-my-access";
import { useGLAccounts } from "@/hooks/use-journal-data";
import { useDecideGlOpening, useGlOpeningImports, useGlOpeningRows, usePrepareGlOpening, type GlOpeningImport } from "@/hooks/use-gl-opening";
import { detectOpeningColumns, missingOpeningColumns, openingRowsFromFile, openingTemplateRows, type OpeningRow } from "@/lib/gl-opening";
import { readTableFile, TABLE_FILE_ACCEPT } from "@/lib/table-file";
import { exportToXLSX } from "@/lib/xlsx";

const fmt = (n: number) => new Intl.NumberFormat("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(n) || 0);
const dateFr = (d: string) => d.split("-").reverse().join("/");
const STATUS: Record<GlOpeningImport["status"], string> = { prepared: "Préparée", validated: "Comptabilisée", cancelled: "Annulée" };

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
  const [balanceDate, setBalanceDate] = useState("");
  const [fileName, setFileName] = useState("");
  const [rows, setRows] = useState<OpeningRow[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const current = runs.find((r) => r.id === selected) ?? runs.find((r) => r.status === "prepared") ?? null;
  const { data: lines = [] } = useGlOpeningRows(current?.id ?? null);

  async function read(file: File) {
    setFileError(null); setRows([]); setFileName(file.name);
    try {
      const t = await readTableFile(file);
      const missing = missingOpeningColumns(detectOpeningColumns(t.headers));
      if (missing) { setFileError(missing); return; }
      const r = openingRowsFromFile(t);
      if (r.length === 0) setFileError("Aucune ligne avec un montant dans ce fichier");
      setRows(r);
    } catch (e: any) {
      setFileError(e?.message ?? "Fichier illisible");
    }
  }

  function template() {
    exportToXLSX(openingTemplateRows(accounts as any[]), [
      { key: "compte", header: "Compte", width: 12 }, { key: "intitule", header: "Intitulé", width: 40 },
      { key: "debit", header: "Débit", width: 16 }, { key: "credit", header: "Crédit", width: 16 },
    ], "modele-soldes-ouverture.xlsx", "Soldes d'ouverture");
  }

  return (
    <div className="flex max-w-5xl flex-col gap-4" data-testid="gl-opening">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Reprise des soldes d'ouverture</CardTitle>
          <CardDescription>
            Balance de clôture de l'ancien logiciel, comptes de bilan seulement, à la veille du premier exercice ouvert dans QERP.
            Une seule écriture d'ouverture est passée, après validation par une autre personne.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="opening-date">Date des soldes</Label>
              <Input id="opening-date" type="date" className="h-8 w-44 text-xs" value={balanceDate} onChange={(e) => setBalanceDate(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="opening-file">Fichier de balance (Excel ou CSV)</Label>
              <Input id="opening-file" type="file" accept={TABLE_FILE_ACCEPT} className="h-8 w-72 text-xs" disabled={!canPrepare}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); }} />
            </div>
            <Button size="sm" variant="outline" onClick={template} data-testid="opening-template">
              <Download className="mr-1 h-4 w-4" />Modèle (comptes de bilan)
            </Button>
            <Button size="sm" data-testid="opening-prepare" disabled={!canPrepare || !balanceDate || rows.length === 0 || prepare.isPending}
              onClick={() => prepare.mutate({ balanceDate, fileName, rows }, { onSuccess: (run) => { setSelected(run.id); setRows([]); } })}>
              {prepare.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Upload className="mr-1 h-4 w-4" />}Préparer la reprise
            </Button>
          </div>
          {!canPrepare && <p className="text-xs text-muted-foreground">Droit requis pour préparer : « accounting.import ».</p>}
          {fileError && <p className="text-xs text-destructive" role="alert">{fileError}</p>}
          {rows.length > 0 && <p className="text-xs text-muted-foreground">{rows.length} ligne(s) lue(s) dans {fileName}.</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle className="text-base">Reprises</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-3">
          {isPending ? <Loader2 className="h-4 w-4 animate-spin" />
            : error ? <p className="text-xs text-destructive">{(error as Error).message}</p>
            : runs.length === 0 ? <p className="text-xs text-muted-foreground">Aucune reprise.</p>
            : (
              <Table>
                <TableHeader><TableRow>
                  <TableHead>Date des soldes</TableHead><TableHead>Fichier</TableHead><TableHead>État</TableHead>
                  <TableHead className="text-right">Débit</TableHead><TableHead className="text-right">Crédit</TableHead><TableHead>Contrôle</TableHead><TableHead />
                </TableRow></TableHeader>
                <TableBody>
                  {runs.map((r) => {
                    const own = r.created_by === user?.id;
                    return (
                      <TableRow key={r.id} data-testid="opening-run" className={r.id === current?.id ? "bg-muted/50" : undefined} onClick={() => setSelected(r.id)}>
                        <TableCell>{dateFr(r.balance_date)}</TableCell>
                        <TableCell className="text-xs">{r.file_name ?? "—"}</TableCell>
                        <TableCell><Badge variant={r.status === "validated" ? "default" : "secondary"}>{STATUS[r.status]}</Badge></TableCell>
                        <TableCell className="text-right">{fmt(r.total_debit)}</TableCell>
                        <TableCell className="text-right">{fmt(r.total_credit)}</TableCell>
                        <TableCell className="text-xs">{r.status === "prepared" ? (r.blocking ?? "Prête à valider") : ""}</TableCell>
                        <TableCell className="flex justify-end gap-1">
                          {r.status === "prepared" && canValidate && !r.blocking && (
                            <Button size="sm" data-testid="opening-validate" disabled={own || decide.isPending} title={own ? "Une autre personne valide la reprise" : undefined}
                              onClick={(e) => { e.stopPropagation(); decide.mutate({ id: r.id, action: "validate" }); }}>
                              <Check className="mr-1 h-4 w-4" />Valider
                            </Button>
                          )}
                          {r.status === "prepared" && (canPrepare || canValidate) && (
                            <Button size="sm" variant="outline" data-testid="opening-cancel" disabled={decide.isPending}
                              onClick={(e) => { e.stopPropagation(); decide.mutate({ id: r.id, action: "cancel" }); }}>
                              <X className="mr-1 h-4 w-4" />Annuler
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
            <Table data-testid="opening-rows">
              <TableHeader><TableRow>
                <TableHead>Ligne</TableHead><TableHead>Compte</TableHead><TableHead>Intitulé</TableHead>
                <TableHead className="text-right">Débit</TableHead><TableHead className="text-right">Crédit</TableHead><TableHead>Contrôle</TableHead>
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
    </div>
  );
}
