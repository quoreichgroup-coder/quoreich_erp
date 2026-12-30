import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CommercialLinesEditor, CommercialTotals, toSalesLines } from "@/components/CommercialLinesEditor";
import { useConvertOpportunityToQuote, type CrmOpportunity } from "@/hooks/use-crm-data";
import { useDocumentPriceContext } from "@/hooks/use-document-item-price";
import { useMyAccess } from "@/hooks/use-my-access";
import { useTaxCodes } from "@/hooks/use-tax-codes";
import { documentPricesReady } from "@/lib/document-item-price";
import { emptyLine, invoiceTotals, type DraftLine } from "@/lib/invoice-lines";
import { localIsoDate } from "@/lib/locale-format";

const localDay = (days: number, now = new Date()) => localIsoDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));

/** Devis tiré d'une affaire ouverte : client, validité et lignes ; la devise est celle de l'affaire. */
export function CrmQuoteForm({ opportunity, customers, validityDays }: {
  opportunity: CrmOpportunity;
  customers: { id: string; name: string }[];
  validityDays: number;
}) {
  const { t } = useTranslation("crm");
  const convert = useConvertOpportunityToQuote();
  const { data: taxCodes = [] } = useTaxCodes();
  const [customerId, setCustomerId] = useState(opportunity.customer_id ?? "");
  const [validUntil, setValidUntil] = useState(() => localDay(validityDays));
  // L'affaire donne la première ligne : l'utilisateur ne ressaisit ni le libellé ni le montant.
  const [lines, setLines] = useState<DraftLine[]>(() => [{
    ...emptyLine(), description: opportunity.name, quantity: "1",
    unitPrice: opportunity.amount ? String(opportunity.amount) : "",
  }]);
  const today = localDay(0);
  // Le catalogue d'articles demande un droit du module Ventes ; sans lui, les lignes restent libres.
  const { data: access } = useMyAccess();
  const catalogue = access?.permissions.some((code) => code.startsWith("sales.")) ?? false;
  const priceContext = useDocumentPriceContext("sales", today, opportunity.currency);
  const ready = Boolean(customerId) && validUntil >= today
    && invoiceTotals(lines, taxCodes, priceContext).allValid && documentPricesReady(lines, priceContext);

  return (
    <form
      className="space-y-3"
      data-testid="crm-quote-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !convert.isPending) convert.mutate({ opportunityId: opportunity.id, customerId, validUntil, lines: toSalesLines(lines) });
      }}
    >
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="crm-quote-customer" className="text-[11px]">{t("detail.target_customer")}</Label>
          <Select value={customerId} onValueChange={setCustomerId}>
            <SelectTrigger id="crm-quote-customer" className="h-8 text-xs"><SelectValue placeholder={t("detail.select_customer")} /></SelectTrigger>
            <SelectContent>
              {customers.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="crm-quote-until" className="text-[11px]">{t("detail.valid_until")}</Label>
          <Input id="crm-quote-until" type="date" min={today} value={validUntil} onChange={(e) => setValidUntil(e.target.value)} className="h-8 text-xs" />
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground">{t("detail.quote_currency", { currency: opportunity.currency })}</p>
      <CommercialLinesEditor lines={lines} onChange={setLines} taxCodes={taxCodes} priceContext={catalogue ? priceContext : undefined} testId="crm-quote-lines" linePrefix="crm-quote-line" />
      <CommercialTotals lines={lines} taxCodes={taxCodes} currency={opportunity.currency} priceContext={priceContext} testId="crm-quote-totals" />
      <Button type="submit" size="sm" className="h-8 text-xs" disabled={!ready || convert.isPending}>
        <FileText className="w-3.5 h-3.5 mr-1" />
        {convert.isPending ? t("detail.converting") : t("detail.convert_to_quote")}
      </Button>
    </form>
  );
}
