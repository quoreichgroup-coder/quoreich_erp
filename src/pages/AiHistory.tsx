import { PageHeader } from "@/components/PageHeader";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { PageShell } from "@/components/PageShell";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription,
} from "@/components/ui/sheet";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  useAiHistoryInfinite,
  useCashflowForecast,
  useGLAnomalyDetection,
  type AiHistoryRow,
  type CashflowParams,
} from "@/hooks/use-ai-insights";
import { format } from "date-fns";
import { enGB, fr } from "date-fns/locale";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import {
  ArrowLeft, History, Sparkles, Eye, Clock, Bot, User,
  CalendarIcon, RotateCw, X, Loader2, ChevronDown,
} from "lucide-react";
import { Trans, useTranslation } from "react-i18next";
import { lazyValue } from "@/i18n/lazy-value";
import { i18n, tr } from "@/i18n";

const dateLocale = () => (i18n.language === "en" ? enGB : fr);
const dayText = (date: Date) => format(date, "dd MMM yyyy", { locale: dateLocale() });
const dayTimeText = (date: Date) => format(date, "dd MMM yyyy HH:mm", { locale: dateLocale() });

const TYPE_LABEL = lazyValue((): Record<string, string> => ({
  cashflow_forecast: tr("pilotage:ai_history.type_cashflow"),
  gl_anomaly_detection: tr("pilotage:ai_history.type_anomalies"),
}));

const STATUS_VARIANT: Record<string, "default" | "destructive" | "secondary" | "outline"> = {
  success: "default",
  partial: "secondary",
  error: "destructive",
};

const PAGE_SIZE = 25;

export default function AiHistory() {
  useTranslation("pilotage");
  const [type, setType] = useState<"all" | AiHistoryRow["analysis_type"]>("all");
  const [dateFrom, setDateFrom] = useState<Date | undefined>();
  const [dateTo, setDateTo] = useState<Date | undefined>();
  const dateFromIso = useMemo(() => {
    if (!dateFrom) return undefined;
    const d = new Date(dateFrom); d.setHours(0, 0, 0, 0);
    return d.toISOString();
  }, [dateFrom]);
  const dateToIso = useMemo(() => {
    if (!dateTo) return undefined;
    const d = new Date(dateTo); d.setHours(23, 59, 59, 999);
    return d.toISOString();
  }, [dateTo]);

  const {
    data, isLoading, fetchNextPage, hasNextPage, isFetchingNextPage,
  } = useAiHistoryInfinite({
    type: type === "all" ? undefined : type,
    pageSize: PAGE_SIZE,
    dateFrom: dateFromIso,
    dateTo: dateToIso,
  });

  const rows = useMemo(() => data?.pages.flatMap((p) => p.rows) ?? [], [data]);

  const [selected, setSelected] = useState<AiHistoryRow | null>(null);
  const [confirmRow, setConfirmRow] = useState<AiHistoryRow | null>(null);
  const [rerunningId, setRerunningId] = useState<string | null>(null);

  const cashflow = useCashflowForecast();
  const anomalies = useGLAnomalyDetection();
  const isRerunning = !!rerunningId;

  const stats = useMemo(() => ({
    total: rows.length,
    scheduled: rows.filter((r) => r.trigger_source === "scheduled").length,
    errors: rows.filter((r) => r.status === "error").length,
  }), [rows]);

  const runAnalysis = async (row: AiHistoryRow) => {
    setRerunningId(row.id);
    try {
      if (row.analysis_type === "cashflow_forecast") {
        await cashflow.mutateAsync(row.params as CashflowParams);
      } else {
        await anomalies.mutateAsync(row.params as { days?: number });
      }
      toast.success(tr("pilotage:ai_history.rerun_done"), { description: tr("pilotage:ai_history.rerun_done_detail", { type: TYPE_LABEL[row.analysis_type] }) });
    } catch (e) {
      toast.error(tr("pilotage:ai_history.rerun_failed"), { description: e instanceof Error ? e.message : tr("pilotage:ai_history.unknown_error") });
    } finally {
      setRerunningId(null);
      setConfirmRow(null);
    }
  };

  const clearDates = () => { setDateFrom(undefined); setDateTo(undefined); };

  return (
    <PageShell>
      {isRerunning && (
        <div className="fixed top-0 left-0 right-0 z-50 bg-primary/10 border-b border-primary/20 backdrop-blur">
          <div className="flex items-center justify-center gap-2 py-2 text-sm">
            <Loader2 className="w-4 h-4 animate-spin text-primary" />
            <span className="font-medium">{tr("pilotage:ai_history.running")}</span>
            <span className="text-muted-foreground">{tr("pilotage:ai_history.running_hint")}</span>
          </div>
        </div>
      )}

      <div className="space-y-6">
        <div className="flex items-center justify-between gap-4 flex-wrap">
          <div>
            <Button asChild variant="ghost" size="sm" className="mb-2 -ml-2">
              <Link to="/"><ArrowLeft className="w-4 h-4 mr-1" /> {tr("pilotage:ai_history.back")}</Link>
            </Button>
            <div className="flex items-center gap-2">
              <History className="w-6 h-6 text-primary" />
              <PageHeader className="mb-4" title={<>{tr("pilotage:ai_history.title")}</>} />
            </div>
            <p className="text-sm text-muted-foreground mt-1">
              {tr("pilotage:ai_history.description")}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <Card>
            <CardHeader className="pb-2"><CardDescription>{tr("pilotage:ai_history.shown")}</CardDescription></CardHeader>
            <CardContent><div className="text-2xl font-semibold">{stats.total}</div></CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardDescription>{tr("pilotage:ai_history.scheduled_plural")}</CardDescription></CardHeader>
            <CardContent>
              <div className="text-2xl font-semibold flex items-center gap-2">
                <Bot className="w-5 h-5 text-primary" /> {stats.scheduled}
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardDescription>{tr("pilotage:ai_history.failures")}</CardDescription></CardHeader>
            <CardContent>
              <div className={`text-2xl font-semibold ${stats.errors > 0 ? "text-destructive" : ""}`}>
                {stats.errors}
              </div>
            </CardContent>
          </Card>
        </div>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <CardTitle className="text-base flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-primary" /> {tr("pilotage:ai_history.runs")}
              </CardTitle>
              <div className="flex items-center gap-2 flex-wrap">
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" size="sm" className={cn("justify-start text-left font-normal", !dateFrom && "text-muted-foreground")}>
                      <CalendarIcon className="w-4 h-4 mr-2" />
                      {dateFrom ? dayText(dateFrom) : tr("pilotage:ai_history.date_from")}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar mode="single" selected={dateFrom} onSelect={setDateFrom} initialFocus className={cn("p-3 pointer-events-auto")} />
                  </PopoverContent>
                </Popover>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="outline" size="sm" className={cn("justify-start text-left font-normal", !dateTo && "text-muted-foreground")}>
                      <CalendarIcon className="w-4 h-4 mr-2" />
                      {dateTo ? dayText(dateTo) : tr("pilotage:ai_history.date_to")}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar mode="single" selected={dateTo} onSelect={setDateTo} initialFocus className={cn("p-3 pointer-events-auto")} />
                  </PopoverContent>
                </Popover>
                {(dateFrom || dateTo) && (
                  <Button variant="ghost" size="sm" onClick={clearDates}>
                    <X className="w-4 h-4" />
                  </Button>
                )}
                <Tabs value={type} onValueChange={(v) => setType(v as typeof type)}>
                  <TabsList>
                    <TabsTrigger value="all">{tr("common:table.all")}</TabsTrigger>
                    <TabsTrigger value="cashflow_forecast">{tr("pilotage:shared.treasury")}</TabsTrigger>
                    <TabsTrigger value="gl_anomaly_detection">{tr("pilotage:ai_history.gl_anomalies")}</TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <Table aria-label={tr("pilotage:ai_history.title")}>
              <TableHeader>
                <TableRow>
                  <TableHead>{tr("pilotage:shared.date")}</TableHead>
                  <TableHead>{tr("pilotage:shared.type")}</TableHead>
                  <TableHead>{tr("pilotage:ai_history.source")}</TableHead>
                  <TableHead>{tr("pilotage:shared.status")}</TableHead>
                  <TableHead className="text-right">{tr("pilotage:ai_history.duration")}</TableHead>
                  <TableHead className="text-right">{tr("pilotage:ai_history.actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading && (
                  Array.from({ length: 5 }).map((_, i) => (
                    <TableRow key={`sk-${i}`}>
                      <TableCell><Skeleton className="h-4 w-32" /></TableCell>
                      <TableCell><Skeleton className="h-5 w-28" /></TableCell>
                      <TableCell><Skeleton className="h-4 w-20" /></TableCell>
                      <TableCell><Skeleton className="h-5 w-16" /></TableCell>
                      <TableCell className="text-right"><Skeleton className="h-4 w-10 ml-auto" /></TableCell>
                      <TableCell className="text-right"><Skeleton className="h-8 w-40 ml-auto" /></TableCell>
                    </TableRow>
                  ))
                )}
                {!isLoading && rows.length === 0 && (
                  <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground py-8">
                    {tr("pilotage:ai_history.empty")}
                  </TableCell></TableRow>
                )}
                {rows.map((r) => {
                  const isThisRunning = rerunningId === r.id;
                  return (
                    <TableRow key={r.id} className="cursor-pointer" onClick={() => setSelected(r)}>
                      <TableCell className="text-sm">
                        {dayTimeText(new Date(r.created_at))}
                      </TableCell>
                      <TableCell><Badge variant="outline">{TYPE_LABEL[r.analysis_type]}</Badge></TableCell>
                      <TableCell>
                        {r.trigger_source === "scheduled" ? (
                          <span className="inline-flex items-center gap-1 text-xs"><Bot className="w-3 h-3" /> {tr("pilotage:ai_history.scheduled")}</span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs"><User className="w-3 h-3" /> {tr("pilotage:ai_history.manual")}</span>
                        )}
                      </TableCell>
                      <TableCell>
                        {isThisRunning ? (
                          <Badge variant="secondary" className="gap-1">
                            <Loader2 className="w-3 h-3 animate-spin" /> {tr("pilotage:ai_history.in_progress")}
                          </Badge>
                        ) : (
                          <Badge variant={STATUS_VARIANT[r.status] ?? "outline"}>{r.status}</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground tabular-nums">
                        {r.duration_ms ? `${(r.duration_ms / 1000).toFixed(1)}s` : "—"}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={isRerunning}
                            onClick={(e) => { e.stopPropagation(); setConfirmRow(r); }}
                            title={tr("pilotage:ai_history.rerun_hint")}
                          >
                            {isThisRunning ? (
                              <Loader2 className="w-4 h-4 mr-1 animate-spin" />
                            ) : (
                              <RotateCw className="w-4 h-4 mr-1" />
                            )}
                            {tr("pilotage:ai_history.rerun")}
                          </Button>
                          <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); setSelected(r); }}>
                            <Eye className="w-4 h-4 mr-1" /> {tr("pilotage:ai_history.detail")}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
                {isFetchingNextPage && (
                  Array.from({ length: 3 }).map((_, i) => (
                    <TableRow key={`sk-next-${i}`}>
                      <TableCell><Skeleton className="h-4 w-32" /></TableCell>
                      <TableCell><Skeleton className="h-5 w-28" /></TableCell>
                      <TableCell><Skeleton className="h-4 w-20" /></TableCell>
                      <TableCell><Skeleton className="h-5 w-16" /></TableCell>
                      <TableCell className="text-right"><Skeleton className="h-4 w-10 ml-auto" /></TableCell>
                      <TableCell className="text-right"><Skeleton className="h-8 w-40 ml-auto" /></TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>

            <div className="flex justify-center pt-4">
              {hasNextPage ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => fetchNextPage()}
                  disabled={isFetchingNextPage}
                >
                  {isFetchingNextPage ? (
                    <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> {tr("pilotage:shared.loading_dots")}</>
                  ) : (
                    <><ChevronDown className="w-4 h-4 mr-2" /> {tr("pilotage:ai_history.load_more")}</>
                  )}
                </Button>
              ) : rows.length > 0 ? (
                <p className="text-xs text-muted-foreground">{tr("pilotage:ai_history.all_loaded")}</p>
              ) : null}
            </div>
          </CardContent>
        </Card>
      </div>

      <Sheet open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <SheetContent className="w-full sm:max-w-2xl overflow-y-auto">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-primary" />
              {selected ? TYPE_LABEL[selected.analysis_type] : ""}
            </SheetTitle>
            {selected && (
              <SheetDescription className="flex items-center gap-2 text-xs">
                <Clock className="w-3 h-3" />
                {format(new Date(selected.created_at), `dd MMM yyyy '${tr("pilotage:ai_history.at")}' HH:mm:ss`, { locale: dateLocale() })}
                {" · "}
                {selected.trigger_source === "scheduled" ? tr("pilotage:ai_history.run_scheduled") : tr("pilotage:ai_history.run_manual")}
              </SheetDescription>
            )}
          </SheetHeader>
          {selected && (
            <div className="space-y-4 mt-6">
              <div className="flex justify-end">
                <Button
                  size="sm"
                  disabled={isRerunning}
                  onClick={() => setConfirmRow(selected)}
                >
                  {rerunningId === selected.id ? (
                    <><Loader2 className="w-4 h-4 mr-1 animate-spin" /> {tr("pilotage:ai_history.executing")}</>
                  ) : (
                    <><RotateCw className="w-4 h-4 mr-1" /> {tr("pilotage:ai_history.rerun_this")}</>
                  )}
                </Button>
              </div>
              {selected.error_message && (
                <div className="border border-destructive/30 bg-destructive/5 p-3 rounded text-sm">
                  <strong className="text-destructive">{tr("pilotage:ai_history.error_label")}</strong> {selected.error_message}
                </div>
              )}
              <Section title={tr("common:workspace.settings")} json={selected.params} />
              <Section title={tr("pilotage:ai_history.inputs")} json={selected.inputs} />
              <Section title={tr("pilotage:ai_history.result")} json={selected.result} />
            </div>
          )}
        </SheetContent>
      </Sheet>

      <AlertDialog open={!!confirmRow} onOpenChange={(o) => !o && !isRerunning && setConfirmRow(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{tr("pilotage:ai_history.confirm_title")}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmRow && (
                <>
                  <Trans i18nKey="pilotage:ai_history.confirm_text" components={{ b: <strong /> }} values={{
                    type: TYPE_LABEL[confirmRow.analysis_type],
                    date: format(new Date(confirmRow.created_at), `dd MMM yyyy '${tr("pilotage:ai_history.at")}' HH:mm`, { locale: dateLocale() }),
                  }} />
                  <br /><br />
                  {tr("pilotage:ai_history.confirm_note")}
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isRerunning}>{tr("common:actions.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={isRerunning}
              onClick={(e) => { e.preventDefault(); if (confirmRow) runAnalysis(confirmRow); }}
            >
              {isRerunning ? (
                <><Loader2 className="w-4 h-4 mr-1 animate-spin" /> {tr("pilotage:ai_history.in_progress_dots")}</>
              ) : (
                <><RotateCw className="w-4 h-4 mr-1" /> {tr("pilotage:ai_history.confirm")}</>
              )}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageShell>
  );
}

function Section({ title, json }: { title: string; json: unknown }) {
  return (
    <div>
      <div className="text-xs font-medium uppercase text-muted-foreground mb-2">{title}</div>
      <pre className="text-xs bg-muted p-3 rounded overflow-x-auto max-h-72 overflow-y-auto">
        {JSON.stringify(json, null, 2)}
      </pre>
    </div>
  );
}
