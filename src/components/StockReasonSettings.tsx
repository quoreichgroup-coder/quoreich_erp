import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Pencil, Plus } from "lucide-react";
import { tr } from "@/i18n";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAnalyticsSetup } from "@/hooks/use-analytics-setup";
import {
  useAdjustmentReasons, useInventorySettings, useSaveAdjustmentReason, useUpdateInventorySettings, type AdjustmentReason, type AdjustmentReasonInput,
} from "@/hooks/use-inventory-data";
import { useGLAccounts } from "@/hooks/use-journal-data";
import { usableValues } from "@/lib/analytics-setup";
import { localIsoDate } from "@/lib/locale-format";

const NO_SECTION = "–";

const t = (key: string, options?: Record<string, unknown>) => tr(`inventory:reasons.${key}`, options);
const field = "block h-11 w-full min-w-0 max-w-full rounded-md border border-input bg-background px-2 text-base sm:h-9 sm:text-sm";

/** V574 : où va l'écart entre le prix de la commande et celui de la facture. */
export function PriceVarianceSettings({ disabled }: { disabled: boolean }) {
  useTranslation("inventory");
  const settings = useInventorySettings();
  const update = useUpdateInventorySettings();
  const [draft, setDraft] = useState<string | null>(null);
  const saved = String(settings.data?.price_variance ?? "expense");
  const value = draft ?? saved;
  return <Card>
    <CardHeader><CardTitle className="text-sm">{t("variance_title")}</CardTitle></CardHeader>
    <CardContent className="space-y-3">
      <div className="space-y-1"><Label htmlFor="stock-price-variance">{t("variance_label")}</Label>
        <select id="stock-price-variance" className={field} value={value} disabled={disabled || update.isPending} onChange={(e) => setDraft(e.target.value)}>
          <option value="expense">{t("variance_expense")}</option><option value="stock">{t("variance_stock")}</option>
        </select>
        <p className="text-xs text-muted-foreground">{t(value === "stock" ? "variance_stock_help" : "variance_expense_help")}</p></div>
      <Button size="sm" disabled={disabled || update.isPending || value === saved} onClick={() => update.mutate({ price_variance: value }, { onSuccess: () => setDraft(null) })}>{t("save")}</Button>
    </CardContent>
  </Card>;
}

/** V574 : motifs d'ajustement de la société, chacun avec un compte et une section facultatifs. */
export function StockReasonSettings({ disabled }: { disabled: boolean }) {
  useTranslation("inventory");
  const reasons = useAdjustmentReasons();
  const settings = useInventorySettings();
  const update = useUpdateInventorySettings();
  const [editing, setEditing] = useState<AdjustmentReason | "new" | null>(null);
  const rows = reasons.data ?? [];
  const off = disabled || update.isPending || !reasons.isSuccess;
  const active = rows.filter((r) => r.is_active);
  const choice = (id: string, key: "count_reason_id" | "scrap_reason_id", options: AdjustmentReason[]) =>
    <div className="space-y-1"><Label htmlFor={id}>{t(key)}</Label>
      <select id={id} className={field} disabled={off} value={String(settings.data?.[key] ?? "")} onChange={(e) => update.mutate({ [key]: e.target.value || null })}>
        <option value="">{t("no_reason")}</option>
        {options.map((r) => <option key={r.id} value={r.id}>{r.code} {r.label}</option>)}
      </select></div>;
  return <Card className="min-w-0 lg:col-span-2" data-testid="stock-reasons">
    <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0">
      <CardTitle className="text-sm">{t("title")}</CardTitle>
      <Button size="sm" className="gap-1.5" disabled={off} onClick={() => setEditing("new")}><Plus className="h-3.5 w-3.5" aria-hidden="true" />{t("add")}</Button>
    </CardHeader>
    <CardContent className="space-y-4">
      {reasons.isError && <Alert variant="destructive"><AlertDescription>{reasons.error.message}</AlertDescription></Alert>}
      {reasons.isSuccess && !rows.length && <p className="text-sm text-muted-foreground">{t("empty")}</p>}
      {rows.length > 0 && <div className="overflow-x-auto"><Table aria-label={t("title")}>
        <TableHeader><TableRow>{["code", "label", "direction", "account", "section", "status"].map((k) => <TableHead key={k} className="text-xs">{t(k)}</TableHead>)}
          <TableHead><span className="sr-only">{t("edit")}</span></TableHead></TableRow></TableHeader>
        <TableBody>{rows.map((r) => <TableRow key={r.id}>
          <TableCell className="whitespace-nowrap text-sm font-medium">{r.code}</TableCell>
          <TableCell className="min-w-40 text-sm">{r.label}</TableCell>
          <TableCell className="whitespace-nowrap text-sm">{t(`dir_${r.direction}`)}</TableCell>
          <TableCell className="min-w-40 text-sm">{r.account ? `${r.account.code} ${r.account.name}` : <span className="text-muted-foreground">{t("default_account")}</span>}</TableCell>
          <TableCell className="min-w-32 text-sm">{r.section ? `${r.section.code} ${r.section.name}` : NO_SECTION}</TableCell>
          <TableCell><Badge variant={r.is_active ? "secondary" : "outline"}>{t(r.is_active ? "active" : "inactive")}</Badge></TableCell>
          <TableCell className="text-right"><Button size="sm" variant="outline" className="h-11 gap-1.5 sm:h-8" disabled={off} aria-label={t("edit_named", { label: r.label })} onClick={() => setEditing(r)}>
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />{t("edit")}</Button></TableCell>
        </TableRow>)}</TableBody>
      </Table></div>}
      <div className="flex items-center justify-between gap-3">
        <Label htmlFor="stock-reason-list" className="min-w-0">{t("from_list")}</Label>
        <Switch id="stock-reason-list" disabled={off || (!active.length && !settings.data?.adjustment_reason_from_list)} checked={Boolean(settings.data?.adjustment_reason_from_list)}
          onCheckedChange={(v) => update.mutate({ adjustment_reason_from_list: v })} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {choice("stock-count-reason", "count_reason_id", active.filter((r) => r.direction === "both"))}
        {choice("stock-scrap-reason", "scrap_reason_id", active.filter((r) => r.direction !== "in"))}
      </div>
    </CardContent>
    {editing && <ReasonDialog key={editing === "new" ? "new" : editing.id} reason={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
  </Card>;
}

function ReasonDialog({ reason, onClose }: { reason: AdjustmentReason | null; onClose: () => void }) {
  const save = useSaveAdjustmentReason();
  const accounts = useGLAccounts();
  const analytics = useAnalyticsSetup();
  const [draft, setDraft] = useState<AdjustmentReasonInput>({
    code: reason?.code ?? "", label: reason?.label ?? "", direction: reason?.direction ?? "both", account_id: reason?.account_id ?? null,
    analytic_value_id: reason?.analytic_value_id ?? null, is_active: reason?.is_active ?? true,
  });
  const usable = (accounts.data ?? []).filter((a) => ["expense", "revenue"].includes(a.account_type) && ((a.is_active && !a.is_header && a.posting_mode !== "blocked") || a.id === reason?.account_id));
  const axes = (analytics.data?.axes ?? []).filter((a) => a.active);
  const ready = draft.code.trim() !== "" && draft.label.trim() !== "";
  return <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
    <DialogContent className="max-w-lg">
      <DialogHeader><DialogTitle className="text-sm">{t(reason ? "edit_title" : "add_title")}</DialogTitle>
        <DialogDescription className="text-xs">{t("dialog_help")}</DialogDescription></DialogHeader>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1"><Label htmlFor="reason-code">{t("code")}</Label>
          <Input id="reason-code" className="h-11 sm:h-9" maxLength={20} value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value.toUpperCase() })} /></div>
        <div className="space-y-1"><Label htmlFor="reason-label">{t("label")}</Label>
          <Input id="reason-label" className="h-11 sm:h-9" value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} /></div>
        <div className="space-y-1 sm:col-span-2"><Label htmlFor="reason-direction">{t("direction")}</Label>
          <select id="reason-direction" className={field} value={draft.direction} onChange={(e) => setDraft({ ...draft, direction: e.target.value as AdjustmentReasonInput["direction"] })}>
            {(["both", "out", "in"] as const).map((d) => <option key={d} value={d}>{t(`dir_${d}`)}</option>)}</select></div>
        <div className="space-y-1 sm:col-span-2"><Label htmlFor="reason-account">{t("account")}</Label>
          <select id="reason-account" className={field} disabled={!accounts.isSuccess} value={draft.account_id ?? ""} onChange={(e) => setDraft({ ...draft, account_id: e.target.value || null })}>
            <option value="">{t("default_account")}</option>
            {usable.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}</select>
          {accounts.isError && <p role="alert" className="text-xs text-destructive">{accounts.error.message}</p>}</div>
        {axes.length > 0 && <div className="space-y-1 sm:col-span-2"><Label htmlFor="reason-section">{t("section")}</Label>
          <select id="reason-section" className={field} value={draft.analytic_value_id ?? ""} onChange={(e) => setDraft({ ...draft, analytic_value_id: e.target.value || null })}>
            <option value="">{t("no_section")}</option>
            {axes.map((axis) => <optgroup key={axis.id} label={axis.name}>{usableValues(axis, localIsoDate()).map((v) => <option key={v.id} value={v.id}>{v.code} {v.name}</option>)}</optgroup>)}</select></div>}
        <div className="flex items-center justify-between gap-3 sm:col-span-2"><Label htmlFor="reason-active">{t("active")}</Label>
          <Switch id="reason-active" checked={draft.is_active} onCheckedChange={(v) => setDraft({ ...draft, is_active: v })} /></div>
      </div>
      <DialogFooter>
        <Button size="sm" variant="outline" onClick={onClose}>{t("cancel")}</Button>
        <Button size="sm" disabled={!ready || save.isPending} onClick={() => save.mutate({ id: reason?.id, ...draft }, { onSuccess: onClose })}>{t("save")}</Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
