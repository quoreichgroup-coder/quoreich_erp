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

type Parsed = { name: string; rows: Record<string, unknown>[]; issues: string[]; missing: string[] };
const TITLE: Record<ImportKind, string> = { locations: "emplacements", objects: "équipements" };

/**
 * Import en masse (V251) : emplacements fonctionnels (le parent avant l'enfant) et équipements déjà créés dans Stocks.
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

  return <FormDialog title="Importer les données de base" busy={busy} canSubmit={ready} submitLabel="Importer" onClose={onClose}
    onSubmit={async () => {
      setRefusal(null);
      const reply = await run("import_master_data", { locations: files.locations?.rows ?? [], objects: files.objects?.rows ?? [] });
      if (!reply) { setRefusal("Import refusé : rien n'a été enregistré. Corrigez le fichier d'après le message, puis réessayez."); return; }
      toast.success(`Import terminé : ${reply.locations_created} emplacement(s) créé(s), ${reply.locations_updated} mis à jour, ${reply.objects} équipement(s) décrit(s)`);
      onClose();
    }}>
    <p className="text-sm text-muted-foreground">Excel ou CSV, une ligne d'en-têtes. Les équipements doivent déjà exister dans Stocks → Matériel.
      Un code déjà connu est mis à jour.</p>
    {(["locations", "objects"] as const).map((kind) => {
      const p = files[kind];
      return <div key={kind} className="space-y-1 rounded-md border p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor={`eam-import-${kind}`}>Fichier des {TITLE[kind]}</Label>
          <Button type="button" size="sm" variant="ghost" onClick={() => template(kind)}>Modèle des {TITLE[kind]} (Excel)</Button>
        </div>
        <Input id={`eam-import-${kind}`} type="file" accept={TABLE_FILE_ACCEPT} onChange={(e) => load(kind, e.target.files?.[0])} />
        {p && <div data-testid={`eam-import-${kind}-result`} className="text-xs">
          {p.missing.length > 0 && <p className="text-destructive">Colonne(s) introuvable(s) : {p.missing.join(", ")}. Reprenez les en-têtes du modèle.</p>}
          {p.missing.length === 0 && <p className="text-muted-foreground">{p.rows.length} ligne(s) reconnue(s).</p>}
          {p.issues.slice(0, 10).map((m) => <p key={m} className="text-destructive">{m}</p>)}
          {p.issues.length > 10 && <p className="text-destructive">… et {p.issues.length - 10} autre(s).</p>}
        </div>}
      </div>;
    })}
    {refusal && <p role="alert" className="text-sm text-destructive">{refusal}</p>}
  </FormDialog>;
}
