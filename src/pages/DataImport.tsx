import { useTranslation } from "react-i18next";
import { PageHeader } from "@/components/PageHeader";
import { useState, useMemo, useCallback, useRef } from "react";
import { InventoryItemsImportDialog } from "@/components/InventoryItemsImportDialog";
import Papa from "papaparse";
import { Link } from "react-router-dom";
import { Trans } from "react-i18next";
import { PageShell } from "@/components/PageShell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Progress } from "@/components/ui/progress";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { apiPost, isApiEnabled } from "@/api/client";
import { IMPORT_TEMPLATES, buildCsvTemplate, unmappedColumns, type ImportEntity } from "@/lib/import-templates";
import { Upload, Download, CheckCircle2, AlertTriangle, FileSpreadsheet, ArrowRight, ArrowLeft } from "lucide-react";

type Step = 1 | 2 | 3;
type Row = Record<string, string>;
type NumberFormat = "fr" | "en";

interface ImportResult {
  success: boolean;
  total: number;
  inserted: number;
  skipped: number;
  errors: Array<{ row: number; message: string }>;
}

/** La fonction nuage répond en JSON même quand elle refuse : reprendre le motif donné par la base. */
async function importInCloud(body: Record<string, unknown>): Promise<ImportResult> {
  const { data, error } = await supabase.functions.invoke("import-data", { body });
  if (!error) return data as ImportResult;
  const response: unknown = "context" in error ? error.context : null;
  const payload = response instanceof Response ? await response.json().catch(() => null) : null;
  throw new Error(typeof payload?.error === "string" ? payload.error : error.message);
}

export default function DataImport() {
  const { t } = useTranslation("platform");
  const [step, setStep] = useState<Step>(1);
  const [entity, setEntity] = useState<ImportEntity>("customers");
  const [numberFormat, setNumberFormat] = useState<NumberFormat>("fr");
  const [fileName, setFileName] = useState<string>("");
  const [rows, setRows] = useState<Row[]>([]);
  const [headers, setHeaders] = useState<string[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const importArticlesTrigger = useRef<HTMLButtonElement>(null);
  const [importArticles, setImportArticles] = useState<"unused" | "open" | "closed">("unused");

  const template = IMPORT_TEMPLATES[entity];
  const targetFields = useMemo(() => [...template.required, ...template.optional], [template]);

  const handleDownloadTemplate = () => {
    const csv = buildCsvTemplate(entity);
    const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `template-${entity}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFile = useCallback(
    (file: File) => {
      if (entity === "items") return;
      setFileName(file.name);
      Papa.parse<Row>(file, {
        header: true,
        skipEmptyLines: true,
        complete: (results) => {
          const data = results.data.filter((r) => Object.values(r).some((v) => v !== ""));
          const detectedHeaders = results.meta.fields ?? [];
          setHeaders(detectedHeaders);
          setRows(data);
          // Auto-map: same name match
          const auto: Record<string, string> = {};
          targetFields.forEach((tf) => {
            const match = detectedHeaders.find((h) => h.trim().toLowerCase() === tf.toLowerCase());
            if (match) auto[tf] = match;
          });
          setMapping(auto);
          setStep(2);
        },
        error: (err) => {
          toast.error(t("import.read_error"), { description: err.message });
        },
      });
    },
    [entity, targetFields, t],
  );

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  };

  const previewMapped = useMemo(() => {
    return rows.slice(0, 5).map((r) => {
      const out: Row = {};
      targetFields.forEach((tf) => {
        const src = mapping[tf];
        out[tf] = src ? (r[src] ?? "") : "";
      });
      return out;
    });
  }, [rows, mapping, targetFields]);

  const missingRequired = template.required.filter((f) => !mapping[f]);
  const missingFields = missingRequired.join(", ");
  const unmapped = useMemo(() => unmappedColumns(headers, rows, mapping), [headers, rows, mapping]);
  const partlyPaid = unmapped.refused.some((h) => h.trim().toLowerCase() === "amount_paid");

  const handleImport = async () => {
    if (entity === "items") return;
    if (missingRequired.length) {
      toast.error(t("import.mapping_incomplete"), { description: t("import.missing_fields_toast", { missingFields }) });
      return;
    }
    setImporting(true);
    try {
      const payloadRows = rows.map((r) => {
        const out: Record<string, string> = {};
        targetFields.forEach((tf) => {
          const src = mapping[tf];
          if (src && r[src] !== undefined && r[src] !== "") out[tf] = r[src];
        });
        return out;
      });

      const payload = { entity, rows: payloadRows, number_format: numberFormat };
      const data = isApiEnabled() ? await apiPost<ImportResult>("/api/v1/import", payload) : await importInCloud(payload);
      setResult(data);
      setStep(3);
      toast.success(t("import.done"), { description: t("import.inserted_count", { inserted: data.inserted }) });
    } catch (e) {
      toast.error(t("import.error"), { description: (e as Error).message });
    } finally {
      setImporting(false);
    }
  };

  const reset = () => {
    setStep(1);
    setFileName("");
    setRows([]);
    setHeaders([]);
    setMapping({});
    setNumberFormat("fr");
    setResult(null);
  };

  return (
    <PageShell>
      <div className="space-y-1">
        <PageHeader className="mb-4" title={<>{t("import.title")}</>} />
        <p className="text-sm text-muted-foreground">
          {t("import.description")}
        </p>
      </div>
      {/* Stepper */}
      <div className="mb-6 flex flex-wrap items-center justify-center gap-3" aria-label={t("import.steps")}>
        {[1, 2, 3].map((s) => (
          <div key={s} className="flex items-center gap-2">
            <div
              className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-semibold ${
                step >= s ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
              }`}
            >
              {step > s ? <CheckCircle2 className="w-4 h-4" /> : s}
            </div>
            <span className={`text-sm ${step >= s ? "font-medium" : "text-muted-foreground"}`}>
              {s === 1 ? t("import.step_upload") : s === 2 ? t("import.step_mapping") : t("import.step_result")}
            </span>
            {s < 3 && <ArrowRight className="w-4 h-4 text-muted-foreground" />}
          </div>
        ))}
      </div>

      {/* STEP 1 */}
      {step === 1 && (
        <Card>
          <CardHeader>
            <CardTitle>{t("import.step1_title")}</CardTitle>
            <CardDescription>
              {t("import.step1_help")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-2 max-w-sm">
              <label htmlFor="import-entity" className="text-sm font-medium">{t("import.data_type")}</label>
              <Select value={entity} onValueChange={(v) => setEntity(v as ImportEntity)}>
                <SelectTrigger id="import-entity">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.values(IMPORT_TEMPLATES).map((entry) => (
                    <SelectItem key={entry.key} value={entry.key}>
                      {t(`import.entity.${entry.key}.label`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">{t(`import.entity.${entity}.description`)}</p>
            </div>

            {entity === "items" ? (
              <Button ref={importArticlesTrigger} onClick={() => setImportArticles("open")}>
                <Upload className="mr-2 size-4" aria-hidden /> {t("import.import_items")}
              </Button>
            ) : <>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" onClick={handleDownloadTemplate}>
                  <Download className="w-4 h-4 mr-2" />
                  {t("import.download_template")}
                </Button>
                <div className="flex flex-wrap gap-1">
                  {template.required.map((f) => (
                    <Badge key={f} variant="secondary">
                      {f} *
                    </Badge>
                  ))}
                </div>
              </div>

              <div
                onDrop={onDrop}
                onDragOver={(e) => e.preventDefault()}
                className="border-2 border-dashed border-border rounded-lg p-10 text-center hover:border-primary transition-colors cursor-pointer"
                onClick={() => document.getElementById("file-input")?.click()}
              >
                <FileSpreadsheet className="w-12 h-12 mx-auto text-muted-foreground mb-3" />
                <p className="font-medium mb-1">{t("import.drop_file")}</p>
                <p className="text-sm text-muted-foreground">{t("import.or_browse")}</p>
                <input
                  id="file-input"
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleFile(f);
                  }}
                />
              </div>
            </>}
          </CardContent>
        </Card>
      )}
      {importArticles !== "unused" && <InventoryItemsImportDialog open={importArticles === "open"}
        onClose={() => setImportArticles("closed")} returnFocusRef={importArticlesTrigger} />}

      {/* STEP 2 */}
      {step === 2 && (
        <Card>
          <CardHeader>
            <CardTitle>{t("import.step2_title")}</CardTitle>
            <CardDescription>
              <Trans t={t} i18nKey="import.file_summary" values={{ fileName, n: rows.length }} components={{ file: <span className="font-medium" /> }} />
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="grid max-w-sm gap-2">
              <Label htmlFor="import-number-format">{t("import.number_format")}</Label>
              <Select value={numberFormat} onValueChange={(value) => setNumberFormat(value as NumberFormat)} disabled={importing}>
                <SelectTrigger id="import-number-format">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="fr">{t("import.number_format_fr")}</SelectItem>
                  <SelectItem value="en">{t("import.number_format_en")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {missingRequired.length > 0 && (
              <Alert variant="destructive">
                <AlertTriangle className="w-4 h-4" />
                <AlertTitle>{t("import.mapping_incomplete")}</AlertTitle>
                <AlertDescription>
                  {t("import.missing_fields", { missingFields })}
                </AlertDescription>
              </Alert>
            )}

            {unmapped.refused.length > 0 && (
              <Alert variant="destructive">
                <AlertTriangle className="w-4 h-4" />
                <AlertTitle>{t("import.refused_columns_title")}</AlertTitle>
                <AlertDescription>
                  {t("import.refused_columns", { columns: unmapped.refused.join(", ") })}
                  {partlyPaid && <> {t("import.refused_paid")}{" "}
                    <Link className="underline" to={entity === "ap_invoices" ? "/payables/transactions?tab=opening" : "/receivables/transactions?tab=opening"}>
                      {t("import.opening_balances")}
                    </Link></>}
                </AlertDescription>
              </Alert>
            )}
            {unmapped.unread.length > 0 && (
              <p className="text-sm text-muted-foreground" role="status">{t("import.unread_columns", { columns: unmapped.unread.join(", ") })}</p>
            )}
            {entity.endsWith("_invoices") && <p className="text-sm text-muted-foreground">{t("import.invoice_help")}</p>}

            <div className="grid md:grid-cols-2 gap-3">
              {targetFields.map((tf) => {
                const isRequired = template.required.includes(tf);
                return (
                  <div key={tf} className="flex items-center gap-3">
                    <div className="flex-1">
                      <label className="text-sm font-medium">
                        {tf}
                        {isRequired && <span className="text-destructive ml-1">*</span>}
                      </label>
                    </div>
                    <Select
                      value={mapping[tf] ?? "__none__"}
                      onValueChange={(v) =>
                        setMapping((prev) => {
                          const next = { ...prev };
                          if (v === "__none__") delete next[tf];
                          else next[tf] = v;
                          return next;
                        })
                      }
                    >
                      <SelectTrigger aria-label={t("import.source_column_for", { tf })} className="flex-1">
                        <SelectValue placeholder={t("import.ignore")} />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">{t("import.ignore")}</SelectItem>
                        {headers.map((h) => (
                          <SelectItem key={h} value={h}>
                            {h}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                );
              })}
            </div>

            <div>
              <h4 className="text-sm font-semibold mb-2">{t("import.preview")}</h4>
              <div className="border rounded-lg overflow-x-auto">
                <Table aria-label={t("import.preview_table")}>
                  <TableHeader>
                    <TableRow>
                      {targetFields.map((tf) => (
                        <TableHead key={tf}>{tf}</TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {previewMapped.map((r, i) => (
                      <TableRow key={i}>
                        {targetFields.map((tf) => (
                          <TableCell key={tf} className="text-xs">
                            {r[tf] || <span className="text-muted-foreground">—</span>}
                          </TableCell>
                        ))}
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>

            <div className="flex justify-between flex-wrap gap-3">
              <Button variant="outline" onClick={reset}>
                <ArrowLeft className="w-4 h-4 mr-2" />
                {t("import.restart")}
              </Button>
              <Button onClick={handleImport} disabled={importing || missingRequired.length > 0 || unmapped.refused.length > 0}>
                <Upload className="w-4 h-4 mr-2" />
                {importing ? t("import.importing") : t("import.import_rows", { n: rows.length })}
              </Button>
            </div>
            {importing && <Progress value={60} />}
          </CardContent>
        </Card>
      )}

      {/* STEP 3 */}
      {step === 3 && result && (
        <Card>
          <CardHeader>
            <CardTitle>{t("import.step3_title")}</CardTitle>
            <CardDescription>{t("import.step3_help")}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-3 gap-4">
              <div className="border rounded-lg p-4 text-center">
                <div className="text-3xl font-bold">{result.total}</div>
                <div className="text-xs text-muted-foreground mt-1">{t("import.rows_processed")}</div>
              </div>
              <div className="border rounded-lg p-4 text-center">
                <div className="text-3xl font-bold text-success">{result.inserted}</div>
                <div className="text-xs text-muted-foreground mt-1">{t("import.rows_inserted")}</div>
              </div>
              <div className="border rounded-lg p-4 text-center">
                <div className="text-3xl font-bold text-destructive">{result.skipped}</div>
                <div className="text-xs text-muted-foreground mt-1">{t("import.rows_skipped")}</div>
              </div>
            </div>

            {result.errors.length > 0 && (
              <div>
                <h4 className="text-sm font-semibold mb-2">{t("import.error_details")}</h4>
                <div className="border rounded-lg max-h-64 overflow-y-auto">
                  <Table aria-label={t("import.results_table")}>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-20">{t("import.row")}</TableHead>
                        <TableHead>{t("import.error_column")}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {result.errors.map((e, i) => (
                        <TableRow key={i}>
                          <TableCell>{e.row}</TableCell>
                          <TableCell className="text-xs">{e.message}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            )}

            <div className="flex justify-end">
              <Button onClick={reset}>{t("import.new_import")}</Button>
            </div>
          </CardContent>
        </Card>
      )}
    </PageShell>
  );
}
