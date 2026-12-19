import { Table, TableHeader, TableBody, TableHead, TableRow, TableCell } from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { CheckCircle2, Download, Lock, XCircle } from "lucide-react";
import { canDo, maskAmount, type HrPerms } from "@/lib/hr-roles";

import { tr } from "@/i18n";
export type PreviewColumn = { key: string; header: string };
export type PreviewRow = Record<string, string | number>;

export function PayrollExportPreviewDialog({
  open,
  onOpenChange,
  format,
  currency,
  title,
  perms,
  columns,
  rows,
  balanced,
  totalDebit,
  totalCredit,
  missingRoles = [],
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  format: "CSV" | "Excel" | "PDF";
  currency?: string | null;
  title: string;
  perms: HrPerms;
  columns: PreviewColumn[];
  rows: PreviewRow[];
  balanced?: boolean;
  totalDebit?: number;
  totalCredit?: number;
  /** Rôles comptables sans compte : l'écriture est alors refusée même si débit = crédit. */
  missingRoles?: string[];
  onConfirm: () => void;
}) {
  const allowed = canDo(perms, "export");
  const preview = rows.slice(0, 5);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="text-sm flex items-center gap-2">
            {tr("hr:payroll_export_preview_dialog.apercu_export")}{" "}{format} — {title}
            <Badge variant="outline" className="text-[10px]">
              {rows.length}{" "}{tr("hr:payroll_export_preview_dialog.ligne_s")}{" "}{columns.length}{" "}{tr("hr:payroll_export_preview_dialog.colonne_s")}
            </Badge>
          </DialogTitle>
        </DialogHeader>

        {!allowed && (
          <Alert variant="destructive">
            <Lock className="w-4 h-4" />
            <AlertTitle className="text-xs">{tr("hr:payroll_export_preview_dialog.export_verrouille")}</AlertTitle>
            <AlertDescription className="text-[11px]">
              {tr("hr:payroll_export_preview_dialog.le_droit_exporter_doit_etre_attribue")}
            </AlertDescription>
          </Alert>
        )}

        {balanced === false && missingRoles.length > 0 && (
          <Alert variant="destructive">
            <XCircle className="w-4 h-4" />
            <AlertTitle className="text-xs">{tr("hr:payroll_export_preview_dialog.parametrage_comptable_incomplet")}</AlertTitle>
            <AlertDescription className="text-[11px]">
              {tr("hr:payroll_export_preview_dialog.roles_sans_compte")}{" "}{missingRoles.join(", ")}{" "}{tr("hr:payroll_export_preview_dialog.l_export_reflete_l_etat_actuel")}
            </AlertDescription>
          </Alert>
        )}
        {balanced === false && missingRoles.length === 0 && (
          <Alert variant="destructive">
            <XCircle className="w-4 h-4" />
            <AlertTitle className="text-xs">{tr("hr:payroll_export_preview_dialog.ecriture_syscohada_desequilibree")}</AlertTitle>
            <AlertDescription className="text-[11px] font-mono">
              D {maskAmount(perms, totalDebit ?? 0)}{" "}{tr("hr:payroll_export_preview_dialog.c")}{" "}{maskAmount(perms, totalCredit ?? 0)} {currency?.trim() || tr("hr:payroll_export_preview_dialog.devise_non_enregistree")}{" "}{tr("hr:payroll_export_preview_dialog.l_export_reflete_l_etat_actuel")}
            </AlertDescription>
          </Alert>
        )}
        {balanced === true && (
          <Alert>
            <CheckCircle2 className="w-4 h-4" />
            <AlertTitle className="text-xs">{tr("hr:payroll_export_preview_dialog.ecriture_equilibree")}</AlertTitle>
            <AlertDescription className="text-[11px] font-mono">
              D {maskAmount(perms, totalDebit ?? 0)}{" "}{tr("hr:payroll_export_preview_dialog.c_2")}{" "}{maskAmount(perms, totalCredit ?? 0)} {currency?.trim() || tr("hr:payroll_export_preview_dialog.devise_non_enregistree")}
            </AlertDescription>
          </Alert>
        )}

        <div className="border border-border rounded-md overflow-auto max-h-[40vh]">
          <Table aria-label={tr("hr:payroll_export_preview_dialog.previsualisation_de_l_export_de_paie")} mobileColumns={columns.map((col, index) => ({ label: col.header, kind: index === 0 ? "primary" as const : undefined }))} className="w-full text-xs md:min-w-[40rem]">
            <TableHeader className="bg-muted/30">
              <TableRow className="border-b border-border">
                {columns.map((c) => (
                  <TableHead key={c.key} className="text-left px-3 py-2 text-muted-foreground uppercase tracking-wider text-[10px]">
                    {c.header}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {preview.length === 0 ? (
                <TableRow><TableCell colSpan={columns.length} className="px-3 py-6 text-center text-muted-foreground">{tr("hr:payroll_export_preview_dialog.aucune_ligne_a_exporter")}</TableCell></TableRow>
              ) : preview.map((r, i) => (
                <TableRow key={i} className="border-b border-border/50">
                  {columns.map((c) => (
                    <TableCell key={c.key} className="px-3 py-1.5 font-mono">{String(r[c.key] ?? "")}</TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        {rows.length > preview.length && (
          <p className="text-[11px] text-muted-foreground">
            {tr("hr:payroll_export_preview_dialog.apercu_des_5_premieres_lignes_le")}{" "}{rows.length}.
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>{tr("hr:payroll_export_preview_dialog.annuler")}</Button>
          <Button
            size="sm" className="gap-1"
            disabled={!allowed || rows.length === 0}
            onClick={() => { onConfirm(); onOpenChange(false); }}
          >
            <Download className="w-3 h-3" />{" "}{tr("hr:payroll_export_preview_dialog.telecharger")}{" "}{format}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
