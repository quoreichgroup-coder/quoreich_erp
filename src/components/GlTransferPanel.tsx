import { SidePanelContent } from "@/components/ui/side-panel";
import { useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { useTranslation } from "react-i18next";
import { useTenantId } from "@/hooks/use-tenant";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTenantCurrency } from "@/hooks/use-tenant-currency";
import { useGlTransferWorkflow, type TransferModule, type TransferPreview, type TransferSettings } from "@/hooks/use-gl-transfer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";

import { dateFr } from "@/lib/document-pdf";
import { formatNumber } from "@/lib/locale-format";
const message = (error: unknown) => error && typeof error === "object" && "message" in error && typeof error.message === "string" ? error.message : String(error);

export function GlTransferModulePanel() {
  const { t } = useTranslation(["modules", "common"]);
  const [module, setModule] = useState<TransferModule>("AP");
  // Clés du catalogue des modules (modules:catalog.<clé>.label), jamais des libellés déjà traduits.
  const modules: [TransferModule, string][] = [["AP", "AP"], ["AR", "AR"], ["PURCHASING", "Procurement"], ["INVENTORY", "Inventory"], ["TREASURY", "Treasury"], ["EXPENSES", "Expenses"], ["PAYROLL", "HR"], ["ASSETS", "FixedAssets"], ["MAINTENANCE", "Maintenance"], ["PRODUCTION", "Production"]];
  return <div className="flex min-w-0 flex-col gap-3">
    <Select value={module} onValueChange={(value) => setModule(value as TransferModule)}>
      <SelectTrigger aria-label={t("common:glTransfer.module")} className="sm:max-w-sm"><SelectValue /></SelectTrigger>
      <SelectContent><SelectGroup>{modules.map(([code, key]) => <SelectItem key={code} value={code}>{t(`modules:catalog.${key}.label`)}</SelectItem>)}</SelectGroup></SelectContent>
    </Select>
    <GlTransferPanel module={module} />
  </div>;
}

/** Tenant key resets drafts, errors and simulations immediately on company/module change. */
export function GlTransferPanel({ module }: { module: TransferModule }) {
  // Charge le catalogue du grand livre (suspend jusqu'au chargement) et rerend la page au changement de langue.
  useTranslation("gl");
  const { data: tenantId } = useTenantId();
  return <TransferContent key={`${tenantId}:${module}`} module={module} />;
}

/**
 * Transfert seul, sans les réglages : onglet « Comptabilisation » des Transactions d'un module. Rien ne s'affiche
 * sans le droit de transfert, ni quand les écritures passent au grand livre dès la validation.
 */
export function GlTransferAction({ module }: { module: TransferModule }) {
  const { data: tenantId } = useTenantId();
  const { data: access } = useMyAccess();
  if (!access?.permissions.includes("accounting.transfer")) return null;
  return <TransferContent key={`${tenantId}:${module}`} module={module} actionOnly />;
}

function TransferContent({ module, actionOnly = false }: { module: TransferModule; actionOnly?: boolean }) {
  const { t } = useTranslation("common");
  const workflow = useGlTransferWorkflow(module);
  const { data: access } = useMyAccess();
  const currency = useTenantCurrency();
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));
  const [preview, setPreview] = useState<TransferPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const inFlight = useRef(false);
  const dateId = useId();
  const busy = workflow.simulate.isPending || workflow.transfer.isPending || workflow.save.isPending;
  const run = async (action: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true; setError(null); setResult(null);
    try { await action(); } catch (err) { setError(message(err)); } finally { inFlight.current = false; }
  };
  if (!access?.permissions.includes("accounting.transfer")) return <p className="text-sm text-muted-foreground">{t("glTransfer.denied")}</p>;
  if (actionOnly && !workflow.settings.error && workflow.settings.data?.timing !== "on_request") return null;
  return <Card data-testid={`gl-transfer-${module}`}>
    <CardHeader><CardTitle>{t("glTransfer.title")}</CardTitle><CardDescription>{t(actionOnly ? "glTransfer.actionDescription" : "glTransfer.description")}</CardDescription></CardHeader>
    <CardContent className="flex min-w-0 flex-col gap-4">
      {workflow.settings.error ? <Alert variant="destructive"><AlertDescription>{message(workflow.settings.error)} <Button variant="outline" onClick={() => void workflow.settings.refetch()}>{t("glTransfer.retry")}</Button></AlertDescription></Alert>
        : workflow.settings.data ? !actionOnly && <SettingsForm key={JSON.stringify(workflow.settings.data)} values={workflow.settings.data} disabled={busy}
          onSave={(values) => void run(async () => { await workflow.save.mutateAsync(values); setPreview(null); setResult(t("glTransfer.saved")); })} />
          : <p role="status">{t("glTransfer.loading")}</p>}
      {workflow.settings.data && <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-0 flex-col gap-2"><Label htmlFor={dateId}>{t("glTransfer.until")}</Label><Input id={dateId} type="date" value={to} disabled={busy} onChange={(event) => { setTo(event.target.value); setPreview(null); }} /></div>
        <Button ref={trigger} variant="outline" disabled={busy || !/^\d{4}-\d{2}-\d{2}$/.test(to)} onClick={() => void run(async () => { setPreview(await workflow.simulate.mutateAsync(to)); })}>{t("glTransfer.simulate")}</Button>
      </div>}
      {error && !preview && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {result && <p role="status">{result}</p>}
      <TransferDialog preview={preview} error={error} busy={busy} trigger={trigger}
        description={t("glTransfer.previewDescription", { count: preview?.entry_count ?? 0, currency, date: dateFr(preview?.to ?? "") })}
        onClose={() => { setPreview(null); setError(null); }} onResimulate={() => void run(async () => setPreview(await workflow.simulate.mutateAsync(to)))}
        onConfirm={() => void run(async () => {
          if (!preview) return;
          const posted = await workflow.transfer.mutateAsync({ to: preview.to, token: preview.token });
          setPreview(null); setResult(t("glTransfer.completed", { count: posted.posted + posted.grouped }));
        })} />
    </CardContent>
  </Card>;
}

type DialogPreview = Pick<TransferPreview, "entry_count" | "rows">;

/** Simulation d'un transfert : comptes débités et crédités, puis confirmation. Commune au module entier et à une sélection. */
export function TransferDialog({ preview, error, busy, trigger, description, notice, entryName, entryRank, onClose, onResimulate, onConfirm }: {
  preview: DialogPreview | null; error: string | null; busy: boolean; trigger: RefObject<HTMLButtonElement | null>; description: string; notice?: ReactNode;
  /** Nom d'une écriture transférée telle quelle ; absent, la colonne « Écriture » n'est pas montrée. */
  entryName?: (id: string) => string | undefined;
  /** Rang d'une écriture dans la sélection (ordre des dates, celui des numéros de pièce). */
  entryRank?: (id: string) => number;
  onClose: () => void; onResimulate: () => void; onConfirm: () => void;
}) {
  const { t } = useTranslation("common");
  const fmt = (n: number) => formatNumber(Number(n), { maximumFractionDigits: 2 });
  const total = (side: "debit" | "credit") => fmt(preview?.rows.reduce((s, r) => s + Number(r[side]), 0) ?? 0);
  // Débits puis crédits de chaque écriture, l'ordre de lecture habituel.
  const rows = preview?.rows.map((row, n) => ({ row, n })).sort((a, b) => a.row.period.localeCompare(b.row.period) || a.row.journal_code.localeCompare(b.row.journal_code)
    || (entryRank?.(a.row.group_key) ?? 0) - (entryRank?.(b.row.group_key) ?? 0) || a.row.group_key.localeCompare(b.row.group_key) || Number(!Number(a.row.debit)) - Number(!Number(b.row.debit)) || a.n - b.n).map(({ row }) => row) ?? [];
  const heads: { key: string; right?: boolean }[] = [{ key: "period" }, { key: "journal" }, ...(entryName ? [{ key: "entry" }] : []), { key: "account" }, { key: "analytics" }, { key: "debit", right: true }, { key: "credit", right: true }];
  return <Dialog open={Boolean(preview)} onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <SidePanelContent size="document" readOnly returnFocusRef={trigger} onEscapeKeyDown={(event) => { if (busy) event.preventDefault(); }} onInteractOutside={(event) => { if (busy) event.preventDefault(); }}>
      <DialogHeader><DialogTitle>{t("glTransfer.previewTitle")}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {notice}
      <div className="min-w-0">
        <Table className="md:text-xs" aria-label={t("glTransfer.previewTitle")} mobileColumns={heads.map(({ key }) => ({
          label: t(`glTransfer.${key}`), kind: key === "account" ? "primary" as const : undefined, wide: ["account", "analytics", "entry"].includes(key) }))}>
          <TableHeader><TableRow>{heads.map(({ key, right }) => <TableHead key={key} className={right ? "p-2 text-right" : "p-2"}>{t(`glTransfer.${key}`)}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{rows.map((row, index) => <TableRow key={index}>
            <TableCell className="p-2">{row.period}</TableCell><TableCell className="p-2">{row.journal_code}</TableCell>
            {entryName && <TableCell className="p-2">{row.grouped ? t("glTransfer.grouped", { count: row.entry_count }) : entryName(row.group_key) ?? "—"}</TableCell>}
            <TableCell className="p-2">{row.account_code} · {row.account_name}</TableCell>
            <TableCell className="p-2">{[row.cost_center, row.department, row.project, ...(row.analytics ?? []).map((a) => `${a.axis_label}: ${a.value_label}`)].filter(Boolean).join(" · ") || "—"}</TableCell>
            <TableCell className="whitespace-nowrap p-2 text-right tabular-nums">{Number(row.debit) ? fmt(row.debit) : ""}</TableCell><TableCell className="whitespace-nowrap p-2 text-right tabular-nums">{Number(row.credit) ? fmt(row.credit) : ""}</TableCell>
          </TableRow>)}</TableBody>
          <TableFooter><TableRow><TableHead className="p-2" colSpan={heads.length - 2}>{t("glTransfer.total")}</TableHead>
            <TableCell className="whitespace-nowrap p-2 text-right tabular-nums"><span className="md:sr-only">{t("glTransfer.debit")} : </span>{total("debit")}</TableCell>
            <TableCell className="whitespace-nowrap p-2 text-right tabular-nums"><span className="md:sr-only">{t("glTransfer.credit")} : </span>{total("credit")}</TableCell></TableRow></TableFooter>
        </Table>
        {preview?.entry_count === 0 && <p className="p-3">{t("glTransfer.empty")}</p>}
      </div>
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={onClose}>{t("glTransfer.cancel")}</Button>
        {error && <Button variant="outline" disabled={busy} onClick={onResimulate}>{t("glTransfer.resimulate")}</Button>}
        <Button disabled={busy || !preview?.entry_count || Boolean(error)} onClick={onConfirm}>{t("glTransfer.confirm")}</Button>
      </DialogFooter>
    </SidePanelContent>
  </Dialog>;
}

function SettingsForm({ values, disabled, onSave }: { values: TransferSettings; disabled: boolean; onSave: (values: TransferSettings) => void }) {
  const { t } = useTranslation("common");
  const [draft, setDraft] = useState(values);
  const id = useId();
  return <form className="flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); onSave(draft); }}>
    <div className="grid min-w-0 gap-3 lg:grid-cols-3">
      {([ ["timing", ["on_post", "on_request"]], ["batch_mode", ["append", "new"]], ["consolidation", ["none", "account_period", "account_period_source"]] ] as const).map(([field, choices]) =>
        <div key={field} className="flex min-w-0 flex-col gap-2"><Label htmlFor={`${id}-${field}`}>{t(`glTransfer.${field}`)}</Label>
          <Select disabled={disabled} value={draft[field]} onValueChange={(value) => setDraft((previous) => ({ ...previous, [field]: value }))}>
            <SelectTrigger id={`${id}-${field}`}><SelectValue /></SelectTrigger><SelectContent><SelectGroup>{choices.map((value) => <SelectItem key={value} value={value}>{t(`glTransfer.${value}`)}</SelectItem>)}</SelectGroup></SelectContent>
          </Select>
        </div>)}
    </div>
    <p className="text-sm text-muted-foreground">{t("glTransfer.openItems")}</p>
    <Button type="submit" variant="outline" disabled={disabled || JSON.stringify(values) === JSON.stringify(draft)} className="self-start">{t("glTransfer.save")}</Button>
  </form>;
}
