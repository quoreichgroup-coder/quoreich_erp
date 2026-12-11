import { useId, useRef, useState, type RefObject } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useActiveModules } from "@/hooks/use-active-modules";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTenantId } from "@/hooks/use-tenant";
import { useTenantInfo } from "@/hooks/use-tenant-currency";
import { buildCsvTemplate } from "@/lib/import-templates";
import { invRpc } from "@/lib/inventory-api";
import { INVENTORY_QUERY_KEYS, invalidateDocumentPrices } from "@/lib/inventory-cache";
import {
  buildInventoryImportBatches, findDuplicateImportIdentifiers, inventoryImportFieldLabel,
  INVENTORY_IMPORT_LABELS, mapInventoryImportRows, readInventoryImportFile, suggestInventoryImportMapping,
  type InventoryImportBatch, type InventoryImportError, type InventoryImportField, type InventoryImportMapping,
  type InventoryImportMode, type InventoryImportPreview, type InventoryImportResult,
} from "@/lib/inventory-items-import";

type NumberFormat = "fr" | "en";
type BatchStatus = InventoryImportBatch & { preview?: InventoryImportPreview; result?: InventoryImportResult };
type Draft = {
  tenant: string;
  mode: InventoryImportMode;
  numberFormat: NumberFormat;
  currency: string | undefined;
  batches: BatchStatus[];
};

export type InventoryItemsImportDialogProps = {
  open: boolean;
  onClose: () => void;
  returnFocusRef: RefObject<HTMLElement | null>;
};

const controlClass = "min-h-10 w-full min-w-0 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const itemTypes: Record<string, string> = { stock: "Stocké", non_stock: "Non stocké", service: "Service" };

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob(["\uFEFF", buildCsvTemplate("items")], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "modele-articles.csv";
  link.click();
  URL.revokeObjectURL(url);
}

function sourceErrors(batch: BatchStatus, errors: InventoryImportError[]): InventoryImportError[] {
  return errors.map(error => ({ ...error, row: batch.rows[error.row - 1]?.line ?? error.row }));
}

function ErrorList({ errors }: { errors: InventoryImportError[] }) {
  if (!errors.length) return null;
  return (
    <details open className="rounded-md border border-destructive/40 p-3">
      <summary className="cursor-pointer text-sm font-medium text-destructive">
        {errors.length} correction{errors.length === 1 ? "" : "s"} à apporter
      </summary>
      <div className="mt-2 max-h-64 overflow-auto">
        <Table aria-label="Diagnostics du fichier">
          <TableHeader><TableRow><TableHead>Ligne</TableHead><TableHead>Colonne</TableHead><TableHead>Motif</TableHead></TableRow></TableHeader>
          <TableBody>
            {errors.map(({ row, field, message }, i) => (
              <TableRow key={i}>
                <TableCell>{row}</TableCell>
                <TableCell className="break-words">{inventoryImportFieldLabel(field)}</TableCell>
                <TableCell className="break-words">{message}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </details>
  );
}

export function InventoryItemsImportDialog({ open, onClose, returnFocusRef }: InventoryItemsImportDialogProps) {
  const id = useId();
  const cache = useQueryClient();
  const tenant = useTenantId();
  const company = useTenantInfo();
  const access = useMyAccess();
  const modules = useActiveModules();

  const [file, setFile] = useState<Awaited<ReturnType<typeof readInventoryImportFile>> | null>(null);
  const [fileTenant, setFileTenant] = useState<string>();
  const [mapping, setMapping] = useState<InventoryImportMapping>({});
  const [mode, setMode] = useState<InventoryImportMode>("create");
  const [format, setFormat] = useState<NumberFormat>("fr");
  const [confirmedCurrency, setConfirmedCurrency] = useState<string>();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [problems, setProblems] = useState<InventoryImportError[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"file" | "preview" | "apply" | null>(null);
  const busyRef = useRef(false);
  const activeTenant = useRef(tenant.data);
  activeTenant.current = tenant.data;
  const [appliedAttempt, setAppliedAttempt] = useState(false);

  const permissions = access.data?.permissions ?? [];
  const canImport = permissions.includes("inventory.import") && permissions.includes("inventory.manage_catalog");
  const moduleActive = modules.data?.includes("Inventory");
  const scopeChanged = !!fileTenant && fileTenant !== tenant.data;
  const currency = company.isError ? undefined : company.data?.currency?.match(/^[A-Z]{3}$/)?.[0];
  const priceHeader = Object.keys(mapping).find(header => mapping[header] === "selling_price");
  const currencyHeader = Object.keys(mapping).find(header => mapping[header] === "sales_price_currency");
  const currencyNeeded = mode === "create" && priceHeader && file?.records.some(({ values }) =>
    values[priceHeader]?.trim() && !(currencyHeader && values[currencyHeader]?.trim()));
  const previewComplete = !!draft && draft.batches.every(batch => batch.preview);
  const complete = !!draft && draft.batches.every(batch => batch.result && !batch.result.errors.length);
  const previewErrors = draft?.batches.flatMap(batch => sourceErrors(batch,batch.preview?.errors ?? [])) ?? [];
  const applyErrors = draft?.batches.flatMap(batch => sourceErrors(batch,batch.result?.errors ?? [])) ?? [];
  const allErrors = [...problems, ...previewErrors, ...applyErrors].sort((a,b) => a.row - b.row);
  const restriction = tenant.isError || access.isError || modules.isError ? "Impossible de vérifier la société ou les droits d’import."
    : !tenant.data || access.isPending || modules.isPending ? "Vérification de la société et des droits…"
    : !moduleActive ? "Le module Stocks est inactif dans cette société."
    : !canImport ? "Les droits d’import et de gestion du catalogue sont requis."
    : undefined;

  const run = async (phase: NonNullable<typeof busy>, job: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(phase);
    setError("");
    try {
      await job();
    } catch (cause) {
      const reason = typeof cause === "object" && cause !== null && "message" in cause
        ? String(cause.message) : "L’opération a échoué.";
      setError(reason);
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const clearPreview = () => {
    setDraft(null);
    setError("");
    setProblems([]);
    setAppliedAttempt(false);
  };

  const restart = () => {
    setFile(null);
    setFileTenant(undefined);
    setMapping({});
    setConfirmedCurrency(undefined);
    clearPreview();
  };

  const read = (selected: File) => {
    if (!tenant.data || restriction || draft) return;
    const scope = tenant.data;
    void run("file", async () => {
      const parsed = await readInventoryImportFile(selected);
      if (activeTenant.current !== scope) throw new Error("La société active a changé pendant la lecture du fichier.");
      setFile(parsed);
      setFileTenant(scope);
      setMapping(suggestInventoryImportMapping(parsed.headers));
      setProblems([]);
    });
  };

  const preview = () => {
    if (!file || !fileTenant || scopeChanged || restriction) return;
    void run("preview", async () => {
      let plan = draft;
      if (!plan) {
        const rows = mapInventoryImportRows(file,mapping,format);
        const duplicates = findDuplicateImportIdentifiers(rows);
        setProblems(duplicates);
        if (duplicates.length) return;
        plan = {
          tenant: fileTenant, mode, numberFormat: format,
          currency: currencyNeeded && confirmedCurrency === currency ? currency : undefined,
          batches: buildInventoryImportBatches(rows,mode),
        };
        setDraft(plan);
      }

      const resolvedIds = new Map<string, number>();
      const duplicates: InventoryImportError[] = [];
      for (const [index,batch] of plan.batches.entries()) {
        if (activeTenant.current !== plan.tenant) throw new Error("La société active a changé. L’import est suspendu.");
        let result = batch.preview;
        if (!result) {
          const response = await invRpc("inventory_import", {
            _action: "preview",
            _data: {
              batch_id: batch.id, expected_tenant_id: plan.tenant, mode: plan.mode, number_format: plan.numberFormat,
              rows: batch.rows.map(row => row.data),
              ...(plan.currency ? { default_sales_currency: plan.currency } : {}),
            },
          });
          if (response.error) throw response.error;
          const received = response.data as InventoryImportPreview;
          if (received?.batch_id !== batch.id) throw new Error("Aperçu du lot introuvable. Réessayez l’aperçu.");
          result = received;
          setDraft(previous => previous && ({
            ...previous,
            batches: previous.batches.map((entry,i) => i === index ? { ...entry, preview: received } : entry),
          }));
        }

        for (const row of result.rows) {
          if (!row.item_id) continue;
          const line = batch.rows[row.row - 1].line;
          const previous = resolvedIds.get(row.item_id);
          if (previous !== undefined) duplicates.push({ row: line, field: "code", message: "Cet article figure déjà à la ligne " + previous + "." });
          else resolvedIds.set(row.item_id,line);
        }
      }
      setProblems(duplicates);
    });
  };

  const apply = () => {
    if (!draft || !previewComplete || restriction || scopeChanged || previewErrors.length || problems.length) return;
    setAppliedAttempt(true);
    void run("apply", async () => {
      try {
        for (const [index,batch] of draft.batches.entries()) {
          if (batch.result && !batch.result.errors.length) continue;
          if (activeTenant.current !== draft.tenant) throw new Error("La société active a changé. L’import est suspendu.");
          if (batch.result) {
            setDraft(previous => previous && ({
              ...previous, batches: previous.batches.map((entry,i) => i === index ? { ...entry, result: undefined } : entry),
            }));
          }
          const { data, error: refusal } = await invRpc("inventory_import", {
            _action: "apply",
            _data: { batch_id: batch.id, expected_tenant_id: draft.tenant },
          });
          if (refusal) throw refusal;
          const result = data as InventoryImportResult;
          if (result?.batch_id !== batch.id) throw new Error("Résultat du lot indisponible. Réessayez avec le même lot.");
          setDraft(previous => previous && ({
            ...previous,
            batches: previous.batches.map((entry,i) => i === index ? { ...entry, result } : entry),
          }));
          if (result.errors.length) break;
        }
      } finally {
        void invalidateDocumentPrices(cache);
        void Promise.all(INVENTORY_QUERY_KEYS.map(key => cache.invalidateQueries({ queryKey: [key] })));
      }
    });
  };

  const lastResults = draft?.batches.flatMap(batch => batch.result && !batch.result.errors.length ? [batch.result] : []) ?? [];
  const sample = draft?.batches.flatMap(batch => (batch.preview?.rows ?? []).map(row => ({
    ...row, sourceLine: batch.rows[row.row - 1]?.line ?? row.row,
  }))).sort((a,b) => a.sourceLine - b.sourceLine).slice(0,10) ?? [];
  const mayPreview = !!file && !busy && !scopeChanged && (!draft || !previewComplete);
  const mayApply = previewComplete && !complete && !previewErrors.length && !problems.length && !scopeChanged;
  const close = () => { if (!busyRef.current) onClose(); };

  return (
    <Dialog open={open} onOpenChange={next => { if (!next) close(); }}>
      <DialogContent className="max-w-4xl" returnFocusRef={returnFocusRef}>
        <DialogHeader>
          <DialogTitle>Importer le catalogue d’articles</DialogTitle>
          <DialogDescription>
            Prévisualisez votre fichier CSV ou la première feuille d’un classeur Excel avant de publier les lots.
          </DialogDescription>
        </DialogHeader>

        {restriction ? (
          <Alert role="status">
            <AlertDescription>{restriction}</AlertDescription>
            {(tenant.isError || access.isError || modules.isError) && <Button variant="outline" size="sm" className="mt-2"
              onClick={() => void Promise.all([tenant.refetch(),access.refetch(),modules.refetch()])}>Réessayer</Button>}
          </Alert>
        ) : scopeChanged ? (
          <Alert variant="destructive">
            <AlertDescription>La société active a changé. Les lots précédents restent liés à la société d’origine.</AlertDescription>
          </Alert>
        ) : (
          <>
            {company.data?.name && <p className="text-sm text-muted-foreground">Société active · {company.data.name}</p>}
            {!draft && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-end gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <Label htmlFor={id + "-file"}>Fichier du catalogue</Label>
                    <Input id={id + "-file"} type="file" accept=".csv,.xlsx" disabled={!!busy}
                      onChange={event => {
                        const selected = event.target.files?.[0];
                        event.target.value = "";
                        if (selected) read(selected);
                      }} />
                  </div>
                  <Button type="button" variant="outline" onClick={downloadTemplate}>
                    <Download className="size-4" aria-hidden /> Modèle CSV
                  </Button>
                </div>
                <p className="text-sm text-muted-foreground">
                  Pour l’ouverture des stocks, créez les articles ici, puis saisissez les quantités et les coûts dans un ajustement de stock autorisé.
                </p>
                {file && (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor={id + "-mode"}>Opération</Label>
                        <select id={id + "-mode"} className={controlClass} value={mode} disabled={!!busy}
                          onChange={event => { setMode(event.target.value as InventoryImportMode); clearPreview(); }}>
                          <option value="create">Créer des articles</option>
                          <option value="update">Mettre à jour des articles</option>
                        </select>
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={id + "-format"}>Format des nombres</Label>
                        <select id={id + "-format"} className={controlClass} value={format} disabled={!!busy}
                          onChange={event => { setFormat(event.target.value as NumberFormat); clearPreview(); }}>
                          <option value="fr">Français (1 234,56)</option>
                          <option value="en">Anglais (1,234.56)</option>
                        </select>
                      </div>
                    </div>
                    <p className="break-words text-sm font-medium">{file.name} · {file.records.length} lignes</p>
                    <p className="text-sm text-muted-foreground">
                      {mode === "create"
                        ? "Le nom est requis. Si le code est vide, le catalogue l’attribue à la publication."
                        : "Indiquez le code ou la référence externe d’un article existant. Les cellules vides conservent la valeur actuelle. Associez chaque prix de vente à sa devise."}
                    </p>
                    <fieldset className="space-y-2 rounded-md border p-3">
                      <legend className="px-1 text-sm font-medium">Associer les colonnes</legend>
                      <div className="grid gap-3 sm:grid-cols-2">
                        {file.headers.map((header,i) => (
                          <div key={header} className="min-w-0 space-y-1">
                            <Label className="break-words" htmlFor={id + "-column-" + i}>{header}</Label>
                            <select id={id + "-column-" + i} className={controlClass} value={mapping[header] ?? ""} disabled={!!busy}
                              onChange={event => {
                                const next = { ...mapping };
                                const field = event.target.value as InventoryImportField;
                                if (field) next[header] = field;
                                else delete next[header];
                                clearPreview();
                                setMapping(next);
                              }}>
                              <option value="">Ignorer la colonne</option>
                              {Object.entries(INVENTORY_IMPORT_LABELS).map(([field,label]) => (
                                <option key={field} value={field} disabled={mapping[header] !== field && Object.values(mapping).includes(field as InventoryImportField)}>{label}</option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>
                    </fieldset>
                    {currencyNeeded && (
                      <div className="space-y-2 rounded-md border p-3 text-sm">
                        {company.isPending ? <p role="status">Chargement de la devise de la société…</p>
                          : currency ? <div className="flex items-center gap-2">
                            <Checkbox id={id + "-currency"} checked={confirmedCurrency === currency}
                              onCheckedChange={checked => setConfirmedCurrency(checked === true ? currency : undefined)} />
                            <Label htmlFor={id + "-currency"}>Utiliser {currency} pour les prix de vente sans devise</Label>
                          </div> : <>
                            <p role="status">Devise de la société indisponible. Vérifiez la connexion ou renseignez les devises dans le fichier.</p>
                            <Button variant="outline" size="sm" onClick={() => void company.refetch()}>Recharger la devise</Button>
                          </>}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {draft && (
              <div className="space-y-3">
                <p className="text-sm">{draft.batches.length} lot{draft.batches.length === 1 ? "" : "s"} de 500 lignes maximum. Chaque lot est validé en une seule transaction.</p>
                <div className="overflow-x-auto rounded-md border">
                  <Table aria-label="Suivi des lots">
                    <TableHeader><TableRow><TableHead>Lot</TableHead><TableHead>Aperçu</TableHead><TableHead>Application</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {draft.batches.map((batch,i) => (
                        <TableRow key={batch.id}>
                          <TableCell>{i+1}</TableCell>
                          <TableCell>{batch.preview ? batch.preview.valid + " / " + batch.preview.total + " lignes valides" : "À prévisualiser"}</TableCell>
                          <TableCell>{batch.result ? batch.result.errors.length ? "Lot refusé" :
                            batch.result.inserted + " créations, " + batch.result.updated + " mises à jour" : "En attente"}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {sample.length > 0 && !appliedAttempt && (
                  <div className="space-y-2">
                    <p className="text-sm font-medium">Extrait des lignes valides · {sample.length} lignes affichées au maximum</p>
                    <div className="max-h-56 overflow-auto rounded-md border">
                      <Table aria-label="Aperçu du catalogue">
                        <TableHeader><TableRow>
                          <TableHead>Ligne</TableHead><TableHead>Article</TableHead><TableHead>Type</TableHead>
                          <TableHead>Unité</TableHead><TableHead>Catégorie</TableHead><TableHead>Prix de vente</TableHead>
                        </TableRow></TableHeader>
                        <TableBody>{sample.map(row => <TableRow key={row.sourceLine}>
                          <TableCell>{row.sourceLine}</TableCell>
                          <TableCell><span className="font-medium">{row.name}</span><br /><span className="text-muted-foreground">{row.code ?? "Code automatique"}</span></TableCell>
                          <TableCell>{itemTypes[row.item_type] ?? row.item_type}</TableCell>
                          <TableCell>{row.unit ?? "—"}</TableCell>
                          <TableCell>{row.category ?? "—"}</TableCell>
                          <TableCell>{row.selling_price !== null ? row.selling_price.replace(".",",") + " " + (row.sales_price_currency ?? "") : "—"}</TableCell>
                        </TableRow>)}</TableBody>
                      </Table>
                    </div>
                  </div>
                )}
                {appliedAttempt && <p role="status" className="text-sm font-medium">
                  {lastResults.reduce((sum,row) => sum + row.inserted,0)} créations, {lastResults.reduce((sum,row) => sum + row.updated,0)} mises à jour confirmées.
                </p>}
                {appliedAttempt && !complete && !busy && <p className="text-sm text-muted-foreground">
                  {lastResults.length > 0 && applyErrors.length > 0
                    ? "Pour corriger le fichier, reprenez uniquement les lignes des lots non appliqués."
                    : "La reprise utilise les mêmes identifiants de lot et confirme les écritures qui ont déjà abouti."}
                </p>}
              </div>
            )}
            <ErrorList errors={allErrors} />
          </>
        )}

        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {busy && <p role="status" className="text-sm">{busy === "file" ? "Lecture du fichier…" : busy === "preview" ? "Validation des lots…" : "Application des lots…"}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={!!busy} onClick={close}>Fermer</Button>
          {!restriction && scopeChanged && <Button variant="outline" disabled={!!busy} onClick={restart}>Nouveau fichier</Button>}
          {!restriction && !scopeChanged && <>
            {draft && !appliedAttempt && <Button variant="outline" disabled={!!busy} onClick={clearPreview}>Modifier le mapping</Button>}
            {(complete || (appliedAttempt && applyErrors.length > 0)) &&
              <Button variant="outline" disabled={!!busy} onClick={restart}>Nouveau fichier</Button>}
            {(!draft && file || mayPreview && draft) && <Button disabled={!mayPreview || !!(currencyNeeded && company.isPending)}
              onClick={preview}>{draft ? "Réessayer l’aperçu" : "Prévisualiser"}</Button>}
            {mayApply && <Button disabled={!!busy} onClick={apply}>{appliedAttempt ? "Réessayer l’application" : "Appliquer les lots"}</Button>}
          </>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
