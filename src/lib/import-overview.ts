/** Vues de la liste des dossiers d'import : chaque indicateur est aussi un filtre. */
export const IMPORT_VIEWS = ["all", "in_transit", "late", "customs", "to_allocate", "done"] as const;
export type ImportView = (typeof IMPORT_VIEWS)[number];
type ViewedFile = { status: string; tracking_state?: string | null };

export const isImportView = (value: string | null): value is ImportView => IMPORT_VIEWS.includes(value as ImportView);

/** « En retard » suit le calcul de la base (V131) ; un dossier terminé ou arrivé n'y figure plus. */
export function inImportView(file: ViewedFile, view: ImportView): boolean {
  switch (view) {
    case "in_transit": return file.status === "in_transit";
    case "late": return file.tracking_state === "overdue" || file.tracking_state === "delayed";
    case "customs": return file.status === "arrived";
    case "to_allocate": return file.status === "cleared";
    case "done": return file.status === "allocated" || file.status === "closed";
    default: return true;
  }
}
