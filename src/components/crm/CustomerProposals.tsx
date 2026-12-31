import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CustomerFields } from "@/components/crm/CustomerFields";
import { CustomerPicker } from "@/components/crm/CustomerPicker";
import { useCrmCustomers, useCustomerProposals, useDecideCustomer, type CustomerDraft, type CustomerProposal, type CustomerProposals as Proposals } from "@/hooks/use-crm-data";
import { currencyChoices, useBaseCurrency, useExchangeRates } from "@/hooks/use-exchange-rates";
import { useMyAccess } from "@/hooks/use-my-access";
import { formatDateTime } from "@/lib/locale-format";

/** Clients proposés par le CRM, en attente d'une personne qui gère les fiches clients. */
export function CustomerProposals() {
  const { t } = useTranslation("crm");
  const { data, isError, isPending } = useCustomerProposals();
  const { data: access } = useMyAccess();
  const canDecide = access?.permissions.includes("customers.manage") ?? false;
  const [openId, setOpenId] = useState<string | null>(null);
  const open = data?.proposals.find((p) => p.id === openId);

  if (isError) return <p role="alert" className="py-6 text-center text-xs text-destructive">{t("proposals.unavailable")}</p>;
  if (isPending) return <p className="py-6 text-center text-xs text-muted-foreground">{t("shared.loading")}</p>;
  return (
    <div className="space-y-2" data-testid="crm-proposals">
      {!canDecide && data.proposals.length > 0 && <p className="text-xs text-muted-foreground">{t("proposals.right_required")}</p>}
      {data.proposals.length === 0 && <p className="py-6 text-center text-xs text-muted-foreground">{t("proposals.empty")}</p>}
      <ul className="divide-y rounded border empty:hidden">
        {data.proposals.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-xs">
            <div className="min-w-0 flex-1 basis-56 space-y-0.5 break-words">
              <p className="font-medium">{p.name}</p>
              <p className="text-muted-foreground">{t("proposals.from", { contact: p.contact_name, by: p.proposed_by_name || t("team.former_member"), date: formatDateTime(p.proposed_at) })}</p>
              {p.note && <p>{p.note}</p>}
              {p.matches.length > 0 && <p className="text-warning">{t("proposals.matches", { names: p.matches.map((m) => m.name).join(", ") })}</p>}
            </div>
            <Button size="sm" variant="outline" className="h-8 text-xs max-md:min-h-11" disabled={!canDecide} aria-label={t("proposals.process_named", { name: p.name })}
              onClick={() => setOpenId(p.id)}>{t("proposals.process")}</Button>
          </li>
        ))}
      </ul>
      {open && <DecideDialog key={open.id} proposal={open} defaults={data.defaults} onClose={() => setOpenId(null)} />}
    </div>
  );
}

const CHOICES = ["create", "link", "reject"] as const;

function DecideDialog({ proposal, defaults, onClose }: { proposal: CustomerProposal; defaults: Proposals["defaults"]; onClose: () => void }) {
  const { t } = useTranslation(["crm", "common"]);
  const decide = useDecideCustomer();
  const { data: customers = [] } = useCrmCustomers();
  const base = useBaseCurrency();
  const { data: rates = [] } = useExchangeRates();
  // Un client qui ressemble existe : le rattachement est proposé d'abord, pour ne pas créer de double.
  const [choice, setChoice] = useState<(typeof CHOICES)[number]>(proposal.matches.length ? "link" : "create");
  const [customerId, setCustomerId] = useState<string | null>(proposal.matches[0]?.id ?? null);
  const [reason, setReason] = useState("");
  const [draft, setDraft] = useState<CustomerDraft>({
    name: proposal.name, email: proposal.email ?? "", phone: proposal.phone ?? "", address: proposal.address ?? "", tax_id: proposal.tax_id ?? "",
  });
  const [limit, setLimit] = useState(String(defaults.credit_limit));
  const [terms, setTerms] = useState(String(defaults.payment_terms));
  const [currency, setCurrency] = useState(defaults.currency ?? base);
  const validTerms = /^\d+$/.test(terms) && Number(terms) <= 365;
  const validLimit = limit.trim() !== "" && Number(limit) >= 0;
  const ready = choice === "create" ? Boolean(draft.name.trim()) && validTerms && validLimit : choice === "link" ? Boolean(customerId) : Boolean(reason.trim());

  const send = () => decide.mutate(
    choice === "create" ? { id: proposal.id, decision: "create", data: { ...draft, credit_limit: Number(limit), payment_terms: Number(terms), currency: currency === base ? null : currency } }
      : choice === "link" ? { id: proposal.id, decision: "link", customerId: customerId! } : { id: proposal.id, decision: "reject", reason },
    { onSuccess: onClose });

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="w-[calc(100vw-1rem)] max-w-lg max-h-[90dvh] overflow-y-auto p-4 sm:p-6">
        <DialogHeader>
          <DialogTitle className="break-words text-sm">{t("crm:proposals.dialog_title", { name: proposal.name })}</DialogTitle>
          <DialogDescription className="text-xs">{t("crm:proposals.dialog_help", { contact: proposal.contact_name })}</DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (ready && !decide.isPending) send(); }}>
          <RadioGroup value={choice} onValueChange={(v) => setChoice(v as typeof choice)} aria-label={t("crm:proposals.decision")} className="gap-2">
            {CHOICES.map((c) => (
              <div key={c} className="flex items-center gap-2">
                <RadioGroupItem value={c} id={`crm-decide-${c}`} />
                <Label htmlFor={`crm-decide-${c}`} className="text-xs font-normal">{t(`crm:proposals.${c}`)}</Label>
              </div>
            ))}
          </RadioGroup>
          {choice === "create" && (
            <>
              <CustomerFields value={draft} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="crm-decide-terms" className="text-[11px]">{t("crm:customer.payment_terms")}</Label>
                  <Input id="crm-decide-terms" type="number" min={0} max={365} value={terms} aria-invalid={!validTerms} onChange={(e) => setTerms(e.target.value)} className="h-8 text-xs" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="crm-decide-limit" className="text-[11px]">{t("crm:customer.credit_limit", { currency: base })}</Label>
                  <Input id="crm-decide-limit" type="number" min={0} step="any" value={limit} aria-invalid={!validLimit} onChange={(e) => setLimit(e.target.value)} className="h-8 text-xs" />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="crm-decide-currency" className="text-[11px]">{t("crm:shared.currency")}</Label>
                  <Select value={currency} onValueChange={setCurrency}>
                    <SelectTrigger id="crm-decide-currency" className="h-8 text-xs"><SelectValue /></SelectTrigger>
                    <SelectContent>{currencyChoices(base, rates, currency).map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
            </>
          )}
          {choice === "link" && (
            <div className="space-y-1">
              <Label htmlFor="crm-decide-customer" className="text-[11px]">{t("crm:customer.label")}</Label>
              <CustomerPicker id="crm-decide-customer" customers={customers} value={customerId} onChange={setCustomerId} />
            </div>
          )}
          {choice === "reject" && (
            <div className="space-y-1">
              <Label htmlFor="crm-decide-reason" className="text-[11px]">{t("crm:proposals.reason")}</Label>
              <Input id="crm-decide-reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} className="h-8 text-xs" />
            </div>
          )}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onClose}>{t("common:actions.cancel")}</Button>
            <Button type="submit" size="sm" disabled={!ready || decide.isPending}>{t("common:decision.confirm")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
