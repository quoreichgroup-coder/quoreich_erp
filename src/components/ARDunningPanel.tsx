import { appConfirm } from "@/lib/app-dialogs";
import { day, LedgerList, RIGHT, text } from "@/components/ledger-grid";
import { ARListState } from "@/components/ARListState";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Loader2, Mail, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/StatusBadge";
import { supabase } from "@/integrations/supabase/client";
import { useTranslation } from "react-i18next";
import { tr } from "@/i18n";
import { lazyValue } from "@/i18n/lazy-value";
import { formatDateTime, formatNumber } from "@/lib/locale-format";

type Candidate = {
  invoice_id: string; invoice_number: string; customer_name: string; recipient: string; due_date: string;
  balance: number; currency: string; days_overdue: number; rule_id: string; rule_level: number; action: string;
  subject: string; message: string;
};
type Event = Candidate & { id: string; status: "pending" | "sending" | "sent" | "uncertain" | "failed"; created_at: string; sent_at: string | null; error_detail: string | null };

async function cloudDunning<T>(action: string, extra: Record<string, string> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke<T>("ar-dunning", { body: { action, ...extra } });
  if (error) throw new Error(error.message || tr("receivables:dunning.unavailable"));
  if (data == null) throw new Error(tr("receivables:dunning.no_data"));
  return data;
}

// Une fonction absente ou un mandataire peut répondre par un objet : on refuse la réponse plutôt que
// de laisser `.map` faire tomber tout l'onglet de contrôle.
async function list<T>(load: Promise<unknown>): Promise<T[]> {
  const data = await load;
  if (!Array.isArray(data)) throw new Error(tr("receivables:dunning.unexpected"));
  return data as T[];
}

const STATUS_LABELS = lazyValue<Record<Event["status"], string>>(() => ({ pending: tr("receivables:dunning.status_pending"), sending: tr("receivables:dunning.status_sending"), sent: tr("receivables:dunning.status_sent"), uncertain: tr("receivables:dunning.status_uncertain"), failed: tr("receivables:dunning.status_failed") }));

export function ARDunningPanel() {
  useTranslation(["receivables", "maintenance"]);
  const { data: tenantId } = useTenantId();
  const qc = useQueryClient();
  const enabled = Boolean(tenantId);
  const cloud = !isApiEnabled();
  const candidates = useQuery({
    queryKey: ["ar-dunning-candidates", tenantId], enabled, retry: false,
    queryFn: () => list<Candidate>(cloud ? cloudDunning("candidates") : apiGet("/api/v1/ar/dunning/candidates")),
  });
  const history = useQuery({
    queryKey: ["ar-dunning-history", tenantId], enabled, retry: false,
    queryFn: () => list<Event>(cloud ? cloudDunning("history") : apiGet("/api/v1/ar/dunning/history")),
  });
  const delivery = useQuery({
    queryKey: ["ar-dunning-smtp", tenantId], enabled, retry: false,
    queryFn: () => cloud ? cloudDunning<{ configured: boolean }>("status") : apiGet<{ configured: boolean }>("/api/v1/ar/dunning/status"),
  });
  const send = useMutation({
    mutationFn: ({ invoiceId, ruleId }: { invoiceId: string; ruleId: string }) =>
      cloud
        ? cloudDunning<Event>("send", { invoice_id: invoiceId, rule_id: ruleId })
        : apiPost<Event>(`/api/v1/ar/dunning/${invoiceId}/send`, { rule_id: ruleId }),
    onSuccess: (event) => {
      if (event.status === "sent") toast.success(tr("receivables:dunning.sent_toast"));
      else if (event.status === "failed") toast.error(tr("receivables:dunning.failed_toast"));
      else toast.warning(tr(`receivables:dunning.${event.status === "uncertain" ? "uncertain_toast" : "sending_toast"}`));
      qc.invalidateQueries({ queryKey: ["ar-dunning-candidates", tenantId] });
      qc.invalidateQueries({ queryKey: ["ar-dunning-history", tenantId] });
    },
    onError: (error: Error) => toast.error(error.message || tr("receivables:dunning.send_error")),
  });
  const money = (value: number, currency: string) => `${formatNumber(Number(value), { maximumFractionDigits: 2 })} ${currency}`;
  const probe = useMutation({
    mutationFn: () => cloud ? cloudDunning<{ ok: boolean }>("probe") : apiPost<{ ok: boolean }>("/api/v1/ar/dunning/probe", {}),
    onSuccess: (result) => toast[result.ok ? "success" : "error"](result.ok ? tr("receivables:dunning.probe_ok") : tr("receivables:dunning.probe_ko")),
    onError: (error: Error) => toast.error(error.message || tr("receivables:dunning.probe_error")),
  });

  return <div className="space-y-4">
    <div className="rounded-lg border border-border bg-card p-4 flex flex-wrap items-start justify-between gap-4">
      <div><h2 className="text-sm font-semibold">{tr("receivables:dunning.title")}</h2>
        <p className="mt-1 text-xs text-muted-foreground">{tr("receivables:dunning.hint")}</p></div>
      <div className="flex flex-wrap gap-2">
        {delivery.data?.configured && <Button size="sm" variant="outline" onClick={() => probe.mutate()} disabled={probe.isPending}>
          {probe.isPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Mail className="mr-1.5 h-3.5 w-3.5" />}{tr("receivables:dunning.probe")}
        </Button>}
        <Button size="sm" variant="outline" onClick={() => { void candidates.refetch(); void history.refetch(); }} disabled={!enabled || candidates.isFetching}>
          {candidates.isFetching ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />}{tr("receivables:dunning.refresh")}
        </Button>
      </div>
    </div>
    {enabled && delivery.data?.configured === false && <div role="status" className="rounded-md border border-warning/40 bg-warning/5 p-3 text-xs flex items-center gap-2"><AlertTriangle className="h-4 w-4 text-warning" />{tr("receivables:dunning.smtp_missing")}</div>}
    {candidates.isError && <div role="alert" className="text-xs text-destructive">{tr("receivables:dunning.load_error")}</div>}
    <div className="min-w-0 rounded-lg border border-border bg-card">
      <LedgerList<Candidate> id="ar-dunning" label={tr("receivables:dunning.title")} rows={candidates.data ?? []} rowKey={(c) => `${c.invoice_id}-${c.rule_id}`} rowTestId="ar-dunning-row" rowClass={() => "align-top"}
        empty={<ARListState loading={candidates.isLoading}>{tr("receivables:dunning.none")}</ARListState>}
        columns={[
          { key: "invoice", label: tr("receivables:dunning.col_invoice"), kind: "primary", text: (c) => `${c.invoice_number} ${c.customer_name}`,
            cell: (c) => <><div className="font-medium">{c.invoice_number}</div><div className="font-normal text-muted-foreground">{c.customer_name} · {tr("receivables:dunning.level", { level: c.rule_level })}</div></> },
          day("due", tr("receivables:dunning.col_due"), (c) => c.due_date),
          { key: "late", label: tr("receivables:dunning.col_late"), ...RIGHT, text: (c) => tr("receivables:dunning.days", { count: c.days_overdue }), sort: (c) => c.days_overdue },
          { key: "balance", label: tr("receivables:dunning.col_balance"), ...RIGHT, text: (c) => money(c.balance, c.currency), sort: (c) => Number(c.balance) },
          text("recipient", tr("receivables:dunning.col_recipient"), (c) => c.recipient, { wide: true, cellClassName: "break-words" }),
          { key: "preview", label: tr("receivables:dunning.col_preview"), wide: true, cellClassName: "md:min-w-56", text: (c) => c.subject,
            cell: (c) => <><div className="font-medium">{c.subject}</div><p className="mt-1 max-w-sm whitespace-pre-wrap text-muted-foreground">{c.message}</p></> },
          { key: "actions", label: tr("receivables:dunning.col_action"), kind: "actions", pin: "end", cell: (c) => <Button size="sm" disabled={!delivery.data?.configured || send.isPending} onClick={async () => {
            if ((await appConfirm(tr("receivables:dunning.confirm", { level: c.rule_level, recipient: c.recipient, invoice: c.invoice_number }))))
              send.mutate({ invoiceId: c.invoice_id, ruleId: c.rule_id });
          }}><Mail className="mr-1.5 h-3.5 w-3.5" />{tr("receivables:dunning.send")}</Button> },
        ]} />
    </div>
    <div className="min-w-0 rounded-lg border border-border bg-card">
      <h3 className="border-b p-3 text-sm font-semibold">{tr("receivables:dunning.history")}</h3>
      {history.isError && <div role="alert" className="border-b p-3 text-xs text-destructive">{tr("receivables:dunning.history_error")}</div>}
      <LedgerList<Event> id="ar-dunning-history" label={tr("receivables:dunning.history")} rows={history.data ?? []} rowKey={(e) => e.id} rowTestId="ar-dunning-history-row"
        empty={<ARListState loading={history.isLoading}>{tr("receivables:dunning.no_history")}</ARListState>}
        columns={[
          { key: "date", label: tr("receivables:dunning.col_date"), cellClassName: "tabular-nums md:whitespace-nowrap", text: (e) => formatDateTime(e.created_at), sort: (e) => e.created_at },
          text("invoice", tr("receivables:dunning.col_invoice"), (e) => `${e.invoice_number} · ${e.customer_name}`, { kind: "primary" }),
          text("recipient", tr("receivables:dunning.col_recipient"), (e) => e.recipient, { wide: true, cellClassName: "break-words" }),
          { key: "level", label: tr("receivables:dunning.col_level"), ...RIGHT, text: (e) => String(e.rule_level), sort: (e) => e.rule_level },
          { key: "status", label: tr("receivables:dunning.col_status"), filter: "values", text: (e) => STATUS_LABELS[e.status] ?? e.status,
            cell: (e) => <StatusBadge status={e.status === "sent" ? "success" : e.status === "failed" ? "error" : "warning"} label={STATUS_LABELS[e.status] ?? e.status} /> },
          { key: "detail", label: tr("receivables:dunning.col_detail"), wide: true, cellClassName: "text-muted-foreground", text: (e) => e.error_detail || (e.sent_at ? formatDateTime(e.sent_at) : "—") },
        ]} />
    </div>
  </div>;
}
