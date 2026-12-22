import { appConfirm } from "@/lib/app-dialogs";
import { Table } from "@/components/ui/table";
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
import { formatDate, formatDateTime, formatNumber } from "@/lib/locale-format";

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
  useTranslation("receivables");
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
      else toast.warning(`Envoi ${event.status === "uncertain" ? "incertain" : "en cours"} — consultez l’historique`);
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
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <Table aria-label={tr("receivables:dunning.title")} className="w-full text-xs"><thead><tr className="border-b bg-muted/30 text-left text-muted-foreground">
        {[tr("receivables:dunning.col_invoice"), tr("receivables:dunning.col_due"), tr("receivables:dunning.col_late"), tr("receivables:dunning.col_balance"), tr("receivables:dunning.col_recipient"), tr("receivables:dunning.col_preview"), tr("receivables:dunning.col_action")].map(h => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}
      </tr></thead><tbody>
        {candidates.isLoading ? <tr><td colSpan={7} className="p-6 text-center"><Loader2 className="mx-auto h-4 w-4 animate-spin" /></td></tr>
          : (candidates.data ?? []).length === 0 ? <tr><td colSpan={7} className="p-6 text-center text-muted-foreground">{tr("receivables:dunning.none")}</td></tr>
          : candidates.data!.map((item) => <tr key={`${item.invoice_id}-${item.rule_id}`} className="border-b last:border-0 align-top">
            <td className="px-3 py-2"><div className="font-medium">{item.invoice_number}</div><div className="text-muted-foreground">{item.customer_name} · {tr("receivables:dunning.level", { level: item.rule_level })}</div></td>
            <td className="px-3 py-2">{formatDate(item.due_date)}</td>
            <td className="px-3 py-2">{tr("receivables:dunning.days", { count: item.days_overdue })}</td><td className="px-3 py-2 tabular-nums">{money(item.balance, item.currency)}</td>
            <td className="px-3 py-2">{item.recipient}</td>
            <td className="px-3 py-2 min-w-64"><div className="font-medium">{item.subject}</div><p className="mt-1 max-w-sm whitespace-pre-wrap text-muted-foreground">{item.message}</p></td>
            <td className="px-3 py-2"><Button size="sm" disabled={!delivery.data?.configured || send.isPending} onClick={async () => {
              if ((await appConfirm(tr("receivables:dunning.confirm", { level: item.rule_level, recipient: item.recipient, invoice: item.invoice_number }))))
                send.mutate({ invoiceId: item.invoice_id, ruleId: item.rule_id });
            }}><Mail className="mr-1.5 h-3.5 w-3.5" />{tr("receivables:dunning.send")}</Button></td>
          </tr>)}
      </tbody></Table>
    </div>
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <h3 id="ar-dunning-history" className="border-b p-3 text-sm font-semibold">{tr("receivables:dunning.history")}</h3>
      {history.isError && <div role="alert" className="border-b p-3 text-xs text-destructive">{tr("receivables:dunning.history_error")}</div>}
      <Table aria-labelledby="ar-dunning-history" className="w-full text-xs"><thead><tr className="border-b bg-muted/30 text-left text-muted-foreground">{[tr("receivables:dunning.col_date"), tr("receivables:dunning.col_invoice"), tr("receivables:dunning.col_recipient"), tr("receivables:dunning.col_level"), tr("receivables:dunning.col_status"), tr("receivables:dunning.col_detail")].map(h => <th key={h} className="px-3 py-2 font-medium">{h}</th>)}</tr></thead>
        <tbody>{history.isLoading ? <tr><td colSpan={6} className="p-5 text-center"><Loader2 className="mx-auto h-4 w-4 animate-spin" /></td></tr>
          : (history.data ?? []).length === 0 ? <tr><td colSpan={6} className="p-5 text-center text-muted-foreground">{tr("receivables:dunning.no_history")}</td></tr>
          : history.data!.map(row => <tr key={row.id} className="border-b last:border-0"><td className="px-3 py-2">{formatDateTime(row.created_at)}</td><td className="px-3 py-2">{row.invoice_number} · {row.customer_name}</td><td className="px-3 py-2">{row.recipient}</td><td className="px-3 py-2">{row.rule_level}</td><td className="px-3 py-2"><StatusBadge status={row.status === "sent" ? "success" : row.status === "pending" || row.status === "sending" ? "warning" : row.status === "failed" ? "error" : "warning"} label={STATUS_LABELS[row.status] ?? row.status} /></td><td className="px-3 py-2 text-muted-foreground">{row.error_detail || (row.sent_at ? formatDateTime(row.sent_at) : "—")}</td></tr>)}
        </tbody></Table>
    </div>
  </div>;
}
