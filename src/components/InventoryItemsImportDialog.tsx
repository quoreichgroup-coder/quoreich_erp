import { lazyValue } from "@/i18n/lazy-value";
import { tr } from "@/i18n";
import { useTranslation } from "react-i18next";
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
import { separators } from "@/lib/locale-format";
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
const itemTypes: Record<string, string> = lazyValue(() => ({ stock: tr("inventory:items_import.stocked"), non_stock: tr("inventory:items_import.non_stock"), service: tr("inventory:items_import.service") }));

function downloadTemplate() {
  const url = URL.createObjectURL(new Blob(["\uFEFF", buildCsvTemplate("items")], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = tr("inventory:items_import.template_file");
  link.click();
  URL.revokeObjectURL(url);
}

function sourceErrors(batch: BatchStatus, errors: InventoryImportError[]): InventoryImportError[] {
  return errors.map(error => ({ ...error, row: batch.rows[error.row - 1]?.line ?? error.row }));
}

function ErrorList({ errors }: { errors: InventoryImportError[] }) {
  useTranslation("inventory");
  if (!errors.length) return null;
  return (
    <details open className="rounded-md border border-destructive/40 p-3">
      <summary className="cursor-pointer text-sm font-medium text-destructive">
        {tr("inventory:items_import.corrections", { count: errors.length })}
      </summary>
      <div className="mt-2 max-h-64 overflow-auto">
        <Table aria-label={tr("inventory:items_import.file_diagnostics")}>
          <TableHeader><TableRow><TableHead>{tr("inventory:items_import.line")}</TableHead><TableHead>{tr("inventory:items_import.column")}</TableHead><TableHead>{tr("inventory:items_import.reason")}</TableHead></TableRow></TableHeader>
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
  useTranslation("inventory");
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
  const restriction = tenant.isError || access.isError || modules.isError ? tr("inventory:items_import.the_company_or_the_import_rights")
    : !tenant.data || access.isPending || modules.isPending ? tr("inventory:items_import.checking_the_company_and_rights")
    : !moduleActive ? tr("inventory:items_import.the_inventory_module_is_inactive_in")
    : !canImport ? tr("inventory:items_import.the_import_and_catalogue_management_rights")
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
        ? String(cause.message) : tr("inventory:items_import.the_operation_failed");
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
      if (activeTenant.current !== scope) throw new Error(tr("inventory:items_import.the_active_company_changed_while_the"));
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
        if (activeTenant.current !== plan.tenant) throw new Error(tr("inventory:items_import.the_active_company_has_changed_the"));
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
          if (received?.batch_id !== batch.id) throw new Error(tr("inventory:items_import.batch_preview_not_found_try_the"));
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
          if (previous !== undefined) duplicates.push({ row: line, field: "code", message: tr("inventory:items_import.already", { line: previous }) });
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
          if (activeTenant.current !== draft.tenant) throw new Error(tr("inventory:items_import.the_active_company_has_changed_the"));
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
          if (result?.batch_id !== batch.id) throw new Error(tr("inventory:items_import.batch_result_unavailable_try_again_with"));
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
          <DialogTitle>{tr("inventory:items_import.import_the_item_catalogue")}</DialogTitle>
          <DialogDescription>
            {tr("inventory:items_import.preview_your_csv_file_or_the")}
          </DialogDescription>
        </DialogHeader>

        {restriction ? (
          <Alert role="status">
            <AlertDescription>{restriction}</AlertDescription>
            {(tenant.isError || access.isError || modules.isError) && <Button variant="outline" size="sm" className="mt-2"
              onClick={() => void Promise.all([tenant.refetch(),access.refetch(),modules.refetch()])}>{tr("inventory:items_import.retry")}</Button>}
          </Alert>
        ) : scopeChanged ? (
          <Alert variant="destructive">
            <AlertDescription>{tr("inventory:items_import.the_active_company_has_changed_the_2")}</AlertDescription>
          </Alert>
        ) : (
          <>
            {company.data?.name && <p className="text-sm text-muted-foreground">{tr("inventory:items_import.active_company", { name: company.data.name })}</p>}
            {!draft && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-end gap-3">
                  <div className="min-w-0 flex-1 space-y-1">
                    <Label htmlFor={id + "-file"}>{tr("inventory:items_import.catalogue_file")}</Label>
                    <Input id={id + "-file"} type="file" accept=".csv,.xlsx" disabled={!!busy}
                      onChange={event => {
                        const selected = event.target.files?.[0];
                        event.target.value = "";
                        if (selected) read(selected);
                      }} />
                  </div>
                  <Button type="button" variant="outline" onClick={downloadTemplate}>
                    <Download className="size-4" aria-hidden /> {tr("inventory:items_import.csv_template")}
                  </Button>
                </div>
                <p className="text-sm text-muted-foreground">
                  {tr("inventory:items_import.for_opening_stock_create_the_items")}
                </p>
                {file && (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor={id + "-mode"}>{tr("inventory:items_import.operation")}</Label>
                        <select id={id + "-mode"} className={controlClass} value={mode} disabled={!!busy}
                          onChange={event => { setMode(event.target.value as InventoryImportMode); clearPreview(); }}>
                          <option value="create">{tr("inventory:items_import.create_items")}</option>
                          <option value="update">{tr("inventory:items_import.update_items")}</option>
                        </select>
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={id + "-format"}>{tr("inventory:items_import.number_format")}</Label>
                        <select id={id + "-format"} className={controlClass} value={format} disabled={!!busy}
                          onChange={event => { setFormat(event.target.value as NumberFormat); clearPreview(); }}>
                          <option value="fr">{tr("inventory:items_import.french_1_234_56")}</option>
                          <option value="en">{tr("inventory:items_import.english_1_234_56")}</option>
                        </select>
                      </div>
                    </div>
                    <p className="break-words text-sm font-medium">{tr("inventory:items_import.file_line", { name: file.name, n: file.records.length })}</p>
                    <p className="text-sm text-muted-foreground">
                      {mode === "create"
                        ? tr("inventory:items_import.the_name_is_required_if_the")
                        : tr("inventory:items_import.give_the_code_or_external_reference")}
                    </p>
                    <fieldset className="space-y-2 rounded-md border p-3">
                      <legend className="px-1 text-sm font-medium">{tr("inventory:items_import.match_the_columns")}</legend>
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
                              <option value="">{tr("inventory:items_import.ignore_the_column")}</option>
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
                        {company.isPending ? <p role="status">{tr("inventory:items_import.loading_the_company_currency")}</p>
                          : currency ? <div className="flex items-center gap-2">
                            <Checkbox id={id + "-currency"} checked={confirmedCurrency === currency}
                              onCheckedChange={checked => setConfirmedCurrency(checked === true ? currency : undefined)} />
                            <Label htmlFor={id + "-currency"}>{tr("inventory:items_import.use_currency", { currency })}</Label>
                          </div> : <>
                            <p role="status">{tr("inventory:items_import.company_currency_unavailable_check_the_connection")}</p>
                            <Button variant="outline" size="sm" onClick={() => void company.refetch()}>{tr("inventory:items_import.reload_the_currency")}</Button>
                          </>}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {draft && (
              <div className="space-y-3">
                <p className="text-sm">{tr("inventory:items_import.batches", { count: draft.batches.length })}</p>
                <div className="overflow-x-auto rounded-md border">
                  <Table aria-label={tr("inventory:items_import.batch_progress")}>
                    <TableHeader><TableRow><TableHead>{tr("inventory:items_import.batch")}</TableHead><TableHead>{tr("inventory:items_import.preview")}</TableHead><TableHead>{tr("inventory:items_import.application")}</TableHead></TableRow></TableHeader>
                    <TableBody>
                      {draft.batches.map((batch,i) => (
                        <TableRow key={batch.id}>
                          <TableCell>{i+1}</TableCell>
                          <TableCell>{batch.preview ? tr("inventory:items_import.valid_lines", { valid: batch.preview.valid, total: batch.preview.total }) : tr("inventory:items_import.to_preview")}</TableCell>
                          <TableCell>{batch.result ? batch.result.errors.length ? tr("inventory:items_import.batch_refused") :
                            tr("inventory:items_import.done_line", { inserted: batch.result.inserted, updated: batch.result.updated }) : tr("inventory:items_import.pending")}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                {sample.length > 0 && !appliedAttempt && (
                  <div className="space-y-2">
                    <p className="text-sm font-medium">{tr("inventory:items_import.sample", { n: sample.length })}</p>
                    <div className="max-h-56 overflow-auto rounded-md border">
                      <Table aria-label={tr("inventory:items_import.catalogue_preview")}>
                        <TableHeader><TableRow>
                          <TableHead>{tr("inventory:items_import.line")}</TableHead><TableHead>{tr("inventory:items_import.item")}</TableHead><TableHead>{tr("inventory:items_import.type")}</TableHead>
                          <TableHead>{tr("inventory:items_import.unit")}</TableHead><TableHead>{tr("inventory:items_import.category")}</TableHead><TableHead>{tr("inventory:items_import.selling_price")}</TableHead>
                        </TableRow></TableHeader>
                        <TableBody>{sample.map(row => <TableRow key={row.sourceLine}>
                          <TableCell>{row.sourceLine}</TableCell>
                          <TableCell><span className="font-medium">{row.name}</span><br /><span className="text-muted-foreground">{row.code ?? tr("inventory:items_import.automatic_code")}</span></TableCell>
                          <TableCell>{itemTypes[row.item_type] ?? row.item_type}</TableCell>
                          <TableCell>{row.unit ?? "—"}</TableCell>
                          <TableCell>{row.category ?? "—"}</TableCell>
                          <TableCell>{row.selling_price !== null ? row.selling_price.replace(".", separators().decimal) + " " + (row.sales_price_currency ?? "") : "—"}</TableCell>
                        </TableRow>)}</TableBody>
                      </Table>
                    </div>
                  </div>
                )}
                {appliedAttempt && <p role="status" className="text-sm font-medium">
                  {tr("inventory:items_import.done_confirmed", { inserted: lastResults.reduce((sum,row) => sum + row.inserted,0), updated: lastResults.reduce((sum,row) => sum + row.updated,0) })}
                </p>}
                {appliedAttempt && !complete && !busy && <p className="text-sm text-muted-foreground">
                  {lastResults.length > 0 && applyErrors.length > 0
                    ? tr("inventory:items_import.to_correct_the_file_take_only")
                    : tr("inventory:items_import.the_retry_uses_the_same_batch")}
                </p>}
              </div>
            )}
            <ErrorList errors={allErrors} />
          </>
        )}

        {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
        {busy && <p role="status" className="text-sm">{busy === "file" ? tr("inventory:items_import.reading_the_file") : busy === "preview" ? tr("inventory:items_import.validating_the_batches") : tr("inventory:items_import.applying_the_batches")}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={!!busy} onClick={close}>{tr("inventory:items_import.close")}</Button>
          {!restriction && scopeChanged && <Button variant="outline" disabled={!!busy} onClick={restart}>{tr("inventory:items_import.new_file")}</Button>}
          {!restriction && !scopeChanged && <>
            {draft && !appliedAttempt && <Button variant="outline" disabled={!!busy} onClick={clearPreview}>{tr("inventory:items_import.change_the_matching")}</Button>}
            {(complete || (appliedAttempt && applyErrors.length > 0)) &&
              <Button variant="outline" disabled={!!busy} onClick={restart}>{tr("inventory:items_import.new_file")}</Button>}
            {(!draft && file || mayPreview && draft) && <Button disabled={!mayPreview || !!(currencyNeeded && company.isPending)}
              onClick={preview}>{draft ? tr("inventory:items_import.retry_the_preview") : tr("inventory:items_import.preview_2")}</Button>}
            {mayApply && <Button disabled={!!busy} onClick={apply}>{appliedAttempt ? tr("inventory:items_import.retry_the_application") : tr("inventory:items_import.apply_the_batches")}</Button>}
          </>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
