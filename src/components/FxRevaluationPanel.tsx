import { useTranslation } from "react-i18next";
import { LedgerList, RIGHT, text } from "@/components/ledger-grid";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { apiGet, apiPost, isApiEnabled } from "@/api/client";
import { useTenantId } from "@/hooks/use-tenant";
import { useBaseCurrency } from "@/hooks/use-exchange-rates";
import { useMyAccess } from "@/hooks/use-my-access";
import { cn } from "@/lib/utils";
import { formatDate, formatNumber } from "@/lib/locale-format";

/*
 * Réévaluation de clôture des créances et dettes en devise (V128) : aperçu au cours de clôture, écriture (478 / 479 sur
 * les comptes de tiers) contre-passée le lendemain, provision des pertes latentes (697 / 194) avec reprise de la
 * précédente (194 / 797). Droit currency.revaluation.
 */
const db = supabase as any;
const fmt = (n: number) => formatNumber(Number(n || 0), { maximumFractionDigits: 2 });

interface Item { kind: "ar" | "ap"; invoice_id: string; invoice_number: string; party_name: string; currency: string; invoice_rate: number;
  fx_outstanding: number; book_value: number; closing_rate: number | null; closing_value: number | null; difference: number | null }
interface Run { id: string; revaluation_date: string; reason: string; gains: number; losses: number; provision_amount: number }

export function FxRevaluationPanel() {
  const { t } = useTranslation("platform");
  const { data: tenantId } = useTenantId();
  const currency = useBaseCurrency();
  const qc = useQueryClient();
  const access = useMyAccess();
  const canPost = access.data?.permissions.includes("currency.revaluation") ?? false;
  const [date, setDate] = useState(`${new Date().getFullYear() - 1}-12-31`);
  const [reason, setReason] = useState(t("fx_revaluation.default_reason"));
  const items = useQuery({
    queryKey: ["fx-revaluation-items", tenantId, date],
    enabled: Boolean(tenantId && date),
    retry: false,
    queryFn: async (): Promise<Item[]> => {
      if (isApiEnabled()) return apiGet<Item[]>(`/api/v1/fx-revaluation/items?date=${date}`);
      const { data, error } = await db.rpc("fx_revaluation_items", { _date: date });
      if (error) throw error;
      return data ?? [];
    },
  });
  const runs = useQuery({
    queryKey: ["fx-revaluation-runs", tenantId],
    enabled: Boolean(tenantId),
    queryFn: async (): Promise<Run[]> => {
      if (isApiEnabled()) return apiGet<Run[]>("/api/v1/fx-revaluation/runs");
      const { data, error } = await db.from("fx_revaluation_runs").select("id, revaluation_date, reason, gains, losses, provision_amount").order("revaluation_date", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
  const post = useMutation({
    mutationFn: async () => {
      if (isApiEnabled()) { await apiPost("/api/v1/fx-revaluation/runs", { date, reason }); return; }
      const { error } = await db.rpc("post_fx_revaluation", { _date: date, _reason: reason });
      if (error) throw error;
    },
    onSuccess: () => {
      for (const k of ["fx-revaluation-runs", "fx-revaluation-items", "journal-entries"]) qc.invalidateQueries({ queryKey: [k] });
      toast.success(t("fx_revaluation.posted"));
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const rows = items.data ?? [];
  const gains = rows.reduce((sum, r) => sum + Math.max(Number(r.difference ?? 0), 0), 0);
  const losses = rows.reduce((sum, r) => sum + Math.max(-Number(r.difference ?? 0), 0), 0);
  const missing = [...new Set(rows.filter((r) => r.closing_rate == null).map((r) => r.currency))];
  const missingCurrencies = missing.join(", ");
  const done = (runs.data ?? []).some((r) => r.revaluation_date === date);

  return (
    <div className="bg-card border border-border rounded-lg p-4 space-y-3" data-testid="fx-revaluation">
      <div>
        <h3 className="text-sm font-semibold">{t("fx_revaluation.title")}</h3>
        <p className="text-xs text-muted-foreground">{t("fx_revaluation.description")}</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1"><Label className="text-xs" htmlFor="fx-rev-date">{t("fx_revaluation.closing_date")}</Label>
          <Input id="fx-rev-date" type="date" className="h-8 text-xs w-40" value={date} onChange={(e) => setDate(e.target.value)} /></div>
        <div className="space-y-1 flex-1 min-w-[200px]"><Label className="text-xs" htmlFor="fx-rev-reason">{t("fx_revaluation.reason")}</Label>
          <Input id="fx-rev-reason" className="h-8 text-xs" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
        {canPost && <Button size="sm" className="h-8 text-xs" data-testid="fx-revaluation-post"
          disabled={post.isPending || done || missing.length > 0 || !reason.trim() || rows.length === 0} onClick={() => post.mutate()}>
          {post.isPending && <Loader2 className="w-3 h-3 mr-1 animate-spin" />}{t("fx_revaluation.revalue_at", { date: formatDate(date) })}</Button>}
      </div>
      {missing.length > 0 && <p className="text-xs text-destructive" role="alert">{t("fx_revaluation.missing_rate", { missingCurrencies })}</p>}
      {done && <p className="text-xs text-muted-foreground">{t("fx_revaluation.already_done")}</p>}
      {items.isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : items.error ? <p className="text-xs text-destructive">{(items.error as Error).message}</p> : (
        <div className="overflow-x-auto">
          <LedgerList<(typeof rows)[number]> id="fx-revaluation" rows={rows} rowKey={(r) => r.invoice_id} testId="fx-revaluation-items" label={t("fx_revaluation.title")} empty={t("fx_revaluation.none")}
            columns={[
              text("piece", t("fx_revaluation.document"), (r) => `${r.kind === "ar" ? t("fx_revaluation.customer") : t("fx_revaluation.supplier")} · ${r.invoice_number}`, { kind: "primary" }), text("party", t("fx_revaluation.party"), (r) => r.party_name, { filter: "values" }),
              { key: "due", label: t("fx_revaluation.outstanding"), ...RIGHT, text: (r) => `${fmt(r.fx_outstanding)} ${r.currency}`, sort: (r) => Number(r.fx_outstanding) },
              { key: "origin", label: t("fx_revaluation.original_rate"), ...RIGHT, text: (r) => fmt(r.invoice_rate) }, { key: "closing", label: t("fx_revaluation.closing_rate"), ...RIGHT, text: (r) => r.closing_rate == null ? "—" : fmt(r.closing_rate) },
              { key: "book", label: t("fx_revaluation.book_value"), ...RIGHT, text: (r) => fmt(r.book_value), sort: (r) => Number(r.book_value) }, { key: "value", label: t("fx_revaluation.closing_value"), ...RIGHT, text: (r) => r.closing_value == null ? "—" : fmt(r.closing_value), sort: (r) => Number(r.closing_value ?? 0) },
              { key: "gap", label: t("fx_revaluation.difference"), ...RIGHT, text: (r) => r.difference == null ? "—" : fmt(r.difference), sort: (r) => Number(r.difference ?? 0), cell: (r) => <span className={cn(Number(r.difference) < 0 && "text-destructive")}>{r.difference == null ? "—" : fmt(r.difference)}</span> },
            ]} />
          {rows.length > 0 && <p className="flex flex-wrap justify-between gap-2 border-t-2 border-border p-2 text-xs font-medium"><span>{t("fx_revaluation.totals")}</span>
            <span className="tabular-nums" data-testid="fx-revaluation-totals">{fmt(gains)} / {fmt(losses)}</span></p>}
        </div>
      )}
      {(runs.data ?? []).length > 0 && (
        <div className="text-xs">
          <p className="font-medium mb-1">{t("fx_revaluation.runs")}</p>
          <ul className="space-y-0.5">{(runs.data ?? []).map((r) => (
            <li key={r.id} data-testid="fx-revaluation-run">{t("fx_revaluation.run_line", { revaluation_date: formatDate(r.revaluation_date), reason: r.reason, gains: fmt(r.gains), losses: fmt(r.losses), provision_amount: fmt(r.provision_amount), currency })}</li>
          ))}</ul>
        </div>
      )}
    </div>
  );
}
