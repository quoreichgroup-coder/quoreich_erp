import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FormDialog } from "@/components/maintenance/MaintenanceForms";
import { useMaintenanceRun } from "@/hooks/use-maintenance";
import { IMPORT_EXAMPLES, IMPORT_FIELDS, importRows, type ImportKind } from "@/lib/maintenance-import";
import { TABLE_FILE_ACCEPT, readTableFile } from "@/lib/table-file";
import { exportToXLSX } from "@/lib/xlsx";

import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
type Parsed = { name: string; rows: Record<string, unknown>[]; issues: string[]; missing: string[] };
// Nom du fichier modèle, stable quelle que soit la langue (le contenu du modèle reste les en-têtes reconnus).
const TITLE: Record<ImportKind, string> = { locations: "emplacements", objects: "équipements" };
const TITLE_TEXT: Record<ImportKind, string> = lazyValue(() => ({ locations: tr("maintenance:labels.import_kind.locations"), objects: tr("maintenance:labels.import_kind.objects") }));

/**
 * Import en masse (V266) : emplacements fonctionnels (le parent avant l'enfant) et équipements déjà créés dans Stocks.
 * La base refuse tout l'import à la première ligne fausse ; son message liste les lignes en cause.
 */
export function MasterDataImportDialog({ tenantId, onClose }: { tenantId: string; onClose: () => void }) {
  const { run, busy } = useMaintenanceRun(tenantId);
  const [files, setFiles] = useState<Partial<Record<ImportKind, Parsed>>>({});
  const [refusal, setRefusal] = useState<string | null>(null);
  // Fichiers en cours de lecture : l'import attend qu'ils soient tous lus, sinon il partirait sans l'un d'eux
  // (emplacements créés, équipements ignorés) alors que l'utilisateur a choisi les deux.
  const [reading, setReading] = useState<Partial<Record<ImportKind, boolean>>>({});
  const load = async (kind: ImportKind, file: File | undefined) => {
    setRefusal(null);
    if (!file) { setFiles((f) => ({ ...f, [kind]: undefined })); return; }
    setReading((r) => ({ ...r, [kind]: true }));
    try {
      const table = await readTableFile(file);
      setFiles((f) => ({ ...f, [kind]: { name: file.name, ...importRows(kind, table) } }));
    } catch (e) {
      setFiles((f) => ({ ...f, [kind]: { name: file.name, rows: [], issues: [(e as Error).message], missing: [] } }));
    } finally {
      setReading((r) => ({ ...r, [kind]: false }));
    }
  };
  const parsed = Object.values(files).filter(Boolean) as Parsed[];
  const ready = !Object.values(reading).some(Boolean) && parsed.length > 0 && parsed.every((p) => p.missing.length === 0 && p.issues.length === 0)
    && parsed.some((p) => p.rows.length > 0);
  const template = (kind: ImportKind) => exportToXLSX(IMPORT_EXAMPLES[kind],
    IMPORT_FIELDS[kind].map((f) => ({ key: f.label, header: f.label, width: 22 })), `modele-maintenance-${TITLE[kind]}`, TITLE[kind]);

  return <FormDialog title={tr("maintenance:import.importer_les_donnees_de_base")} busy={busy} canSubmit={ready} submitLabel={tr("maintenance:messages.importer")} onClose={onClose}
    onSubmit={async () => {
      setRefusal(null);
      const reply = await run("import_master_data", { locations: files.locations?.rows ?? [], objects: files.objects?.rows ?? [] });
      if (!reply) { setRefusal(tr("maintenance:messages.import_refuse_rien_n_a_ete_enregistre_corrigez")); return; }
      toast.success(tr("maintenance:tpl.import_done", { created: reply.locations_created, updated: reply.locations_updated, objects: reply.objects }));
      onClose();
    }}>
    <p className="text-sm text-muted-foreground">{tr("maintenance:import.excel_ou_csv_une_ligne_d_en_tetes_les")}</p>
    {(["locations", "objects"] as const).map((kind) => {
      const p = files[kind];
      return <div key={kind} className="space-y-1 rounded-md border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor={`eam-import-${kind}`}>{tr("maintenance:import.fichier_des")} {TITLE_TEXT[kind]}</Label>
          <Button type="button" size="sm" variant="ghost" onClick={() => template(kind)}>{tr("maintenance:import.modele_des")} {TITLE_TEXT[kind]} {tr("maintenance:import.excel")}</Button>
        </div>
        <Input id={`eam-import-${kind}`} type="file" accept={TABLE_FILE_ACCEPT} onChange={(e) => load(kind, e.target.files?.[0])} />
        {p && <div data-testid={`eam-import-${kind}-result`} className="text-xs">
          {p.missing.length > 0 && <p className="text-destructive">{tr("maintenance:import.colonne_s_introuvable_s")} {p.missing.join(", ")}{tr("maintenance:import.reprenez_les_en_tetes_du_modele")}</p>}
          {p.missing.length === 0 && <p className="text-muted-foreground">{p.rows.length} {tr("maintenance:import.ligne_s_reconnue_s")}</p>}
          {p.issues.slice(0, 10).map((m) => <p key={m} className="text-destructive">{m}</p>)}
          {p.issues.length > 10 && <p className="text-destructive">{tr("maintenance:import.et")} {p.issues.length - 10} {tr("maintenance:import.autre_s")}</p>}
        </div>}
      </div>;
    })}
    {refusal && <p role="alert" className="text-sm text-destructive">{refusal}</p>}
  </FormDialog>;
}
