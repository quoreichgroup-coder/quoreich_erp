import { useTranslation } from "react-i18next";
import { Table } from "@/components/ui/table";
import { useState } from "react";
import { Loader2, Plus, Receipt, ShieldAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusBadge } from "@/components/StatusBadge";
import { useCreateTaxCode, useTaxCodes, useUpdateTaxCode } from "@/hooks/use-tax-codes";
import { useAccountingSetup } from "@/hooks/use-accounting-setup";
import { useGLAccounts } from "@/hooks/use-journal-data";
import { tr } from "@/i18n";
import { formatNumber } from "@/lib/locale-format";

const CODE = /^[A-Z][A-Z0-9_]*$/;

/**
 * Codes TVA de la société. Aucun code n'est créé d'office : un taux légal dépend du pays et se
 * valide localement. Le taux est figé après création ; un nouveau taux = un nouveau code.
 */
export function TaxCodesPanel() {
  const { t } = useTranslation(["platform", "gl"]);
  const codes = useTaxCodes();
  const setup = useAccountingSetup();
  const update = useUpdateTaxCode();
  const canEdit = Boolean(setup.data?.canEdit);

  if (codes.isLoading) {
    return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="w-4 h-4 animate-spin" /> {t("tax_codes.loading")}</p>;
  }
  if (codes.isError) {
    return (
      <div className="bg-card border border-destructive/40 rounded-lg p-4 space-y-2" role="alert">
        <p className="text-sm text-destructive">{t("tax_codes.load_error", { message: (codes.error as Error)?.message })}</p>
        <Button size="sm" variant="outline" onClick={() => codes.refetch()}>{t("common:actions.retry")}</Button>
      </div>
    );
  }
  const list = codes.data ?? [];

  return (
    <div className="bg-card border border-border rounded-lg p-5 space-y-4" data-testid="tax-codes-panel">
      <div className="space-y-1">
        <h3 className="text-sm font-semibold text-foreground flex items-center gap-1.5"><Receipt className="w-4 h-4" /> {t("tax_codes.title")}</h3>
        <p className="text-xs text-muted-foreground max-w-2xl">
          {t("tax_codes.description")}
        </p>
        <p className="text-xs text-muted-foreground flex items-start gap-1.5">
          <ShieldAlert className="w-3.5 h-3.5 mt-0.5 shrink-0" />
          {t("tax_codes.rates_help")}
        </p>
      </div>

      <div className="overflow-x-auto">
        <Table aria-label={t("tax_codes.title")} className="w-full text-xs">
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th className="py-2 pr-3 font-medium">{t("tax_codes.code")}</th>
              <th className="py-2 pr-3 font-medium">{t("tax_codes.label")}</th>
              <th className="py-2 pr-3 font-medium text-right">{t("tax_codes.rate")}</th>
              <th className="py-2 pr-3 font-medium">{t("tax_codes.account")}</th>
              <th className="py-2 pr-3 font-medium">{tr("gl:tax_codes.exigibility")}</th>
              <th className="py-2 pr-3 font-medium">{t("tax_codes.state")}</th>
              <th className="py-2"><span className="sr-only">{t("tax_codes.action")}</span></th>
            </tr>
          </thead>
          <tbody>
            {list.length === 0 && (
              <tr><td colSpan={7} className="py-3 text-muted-foreground" data-testid="tax-codes-empty">
                {t("tax_codes.none")}
              </td></tr>
            )}
            {list.map((row) => (
              <tr key={row.id} className="border-b border-border last:border-0" data-testid={`tax-code-${row.code}`}>
                <td className="py-2 pr-3 font-mono">{row.code}</td>
                <td className="py-2 pr-3 text-foreground">{row.name}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{formatNumber(row.rate, { minimumFractionDigits: 2, maximumFractionDigits: 3 })} %</td>
                <td className="py-2 pr-3 text-muted-foreground">{row.accountCode ?? t("tax_codes.output_vat_role")}</td>
                <td className="py-2 pr-3 text-muted-foreground">{row.exigibility === "receipt"
                  ? tr("gl:tax_codes.receipt_on", { account: row.deferredAccountCode ?? "" }) : tr("gl:tax_codes.debit")}</td>
                <td className="py-2 pr-3"><StatusBadge status={row.active ? "success" : "info"} label={row.active ? t("tax_codes.active") : t("tax_codes.inactive")} /></td>
                <td className="py-2 text-right">
                  {canEdit && (
                    <Button size="sm" variant="ghost" className="h-7 text-xs" disabled={update.isPending}
                      onClick={() => update.mutate({ id: row.id, name: row.name, active: !row.active, glAccountId: row.glAccountId })}>
                      {row.active ? t("tax_codes.deactivate") : t("tax_codes.reactivate")}
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>

      {canEdit ? <NewTaxCodeForm existing={list.map((row) => row.code)} /> : (
        <p className="text-xs text-muted-foreground" data-testid="tax-codes-readonly">{t("tax_codes.readonly")}</p>
      )}
    </div>
  );
}

function NewTaxCodeForm({ existing }: { existing: string[] }) {
  const { t } = useTranslation(["platform", "gl"]);
  const create = useCreateTaxCode();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [rate, setRate] = useState("");
  const [onReceipt, setOnReceipt] = useState(false);
  const [deferred, setDeferred] = useState("");
  const rateNum = Number(rate.replace(",", "."));
  const rateOk = rate !== "" && Number.isFinite(rateNum) && rateNum >= 0 && rateNum <= 100 && /^\d+([.,]\d{1,2})?$/.test(rate);
  const codeOk = CODE.test(code) && !existing.includes(code);
  const ok = codeOk && name.trim() && rateOk && (!onReceipt || (deferred && rateNum > 0));
  return (
    <form className="flex flex-wrap items-end gap-2 border-t border-border pt-3" data-testid="new-tax-code-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) create.mutate({ code, name, rate: rateNum, ...(onReceipt ? { exigibility: "receipt" as const, deferredAccountId: deferred } : {}) },
          { onSuccess: () => { setCode(""); setName(""); setRate(""); setOnReceipt(false); setDeferred(""); } });
      }}>
      <label className="block text-xs space-y-1"><span className="text-muted-foreground">{t("tax_codes.code")}</span>
        <Input id="new-tax-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder={t("tax_codes.code_placeholder")} className="h-8 w-28 font-mono text-xs" /></label>
      <label className="block text-xs space-y-1"><span className="text-muted-foreground">{t("tax_codes.label")}</span>
        <Input id="new-tax-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("tax_codes.name_placeholder")} className="h-8 w-44 text-xs" /></label>
      <label className="block text-xs space-y-1"><span className="text-muted-foreground">{t("tax_codes.rate_percent")}</span>
        <Input id="new-tax-rate" value={rate} onChange={(e) => setRate(e.target.value)} placeholder="18" inputMode="decimal" className="h-8 w-24 text-xs text-right" /></label>
      <label className="block text-xs space-y-1"><span className="text-muted-foreground">{tr("gl:tax_codes.exigibility")}</span>
        <select id="new-tax-exigibility" value={onReceipt ? "receipt" : "debit"} onChange={(e) => setOnReceipt(e.target.value === "receipt")}
          className="block h-8 rounded-md border border-input bg-background px-2 text-xs">
          <option value="debit">{tr("gl:tax_codes.debit")}</option><option value="receipt">{tr("gl:tax_codes.receipt")}</option>
        </select></label>
      {onReceipt && <DeferredAccountSelect value={deferred} onChange={setDeferred} />}
      <Button type="submit" size="sm" className="text-xs gap-1" disabled={!ok || create.isPending} data-testid="btn-create-tax-code">
        <Plus className="w-3.5 h-3.5" /> {t("tax_codes.create")}
      </Button>
      {code && existing.includes(code) && <p className="text-xs text-destructive w-full">{t("tax_codes.code_exists")}</p>}
      {rate !== "" && !rateOk && <p className="text-xs text-destructive w-full">{t("tax_codes.rate_format")}</p>}
      {onReceipt && <p className="text-xs text-muted-foreground w-full">{tr("gl:tax_codes.receipt_hint")}</p>}
    </form>
  );
}

/** Compte d'attente : bilan, ouvert aux écritures. La base refuse un compte déjà employé pour un autre usage. */
function DeferredAccountSelect({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { data: accounts = [] } = useGLAccounts();
  const usable = accounts.filter((a) => (a.account_type === "asset" || a.account_type === "liability") && !a.is_header && a.posting_mode !== "blocked");
  return (
    <label className="block text-xs space-y-1"><span className="text-muted-foreground">{tr("gl:tax_codes.deferred_account")}</span>
      <select id="new-tax-deferred" value={value} onChange={(e) => onChange(e.target.value)}
        className="block h-8 w-56 max-w-full rounded-md border border-input bg-background px-2 text-xs">
        <option value="">{tr("gl:tax_codes.choose_account")}</option>
        {usable.map((a) => <option key={a.id} value={a.id}>{a.code} {a.name}</option>)}
      </select></label>
  );
}
