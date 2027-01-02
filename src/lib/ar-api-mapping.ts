/**
 * Adaptation des vues de l'API Java AR vers la forme `ARInvoice` que les écrans consomment déjà.
 * Logique pure : aucun accès réseau, testable seule.
 */
import type { ApiSchemas } from "@/api";

type ArInvoiceView = ApiSchemas["ArInvoiceView"];
type CustomerView = ApiSchemas["CustomerView"];

export interface MappedARInvoice {
  id: string;
  /** Écriture de la facture émise (aperçu comptable du panneau). */
  journal_entry_id?: string | null;
  tenant_id: string;
  invoice_number: string;
  customer_id: string;
  invoice_date: string;
  due_date: string;
  subtotal: number;
  tax_amount: number;
  total: number;
  amount_paid: number;
  status: string;
  created_by: string;
  created_at: string;
  customer?: { id: string; name: string; credit_limit: number; payment_terms: number; address: string | null; tax_id: string | null; phone: string | null; email: string | null };
  /** Facture en devise (V125). */
  currency?: string | null;
  exchange_rate?: number | null;
  fx_subtotal?: number | null;
  fx_tax_amount?: number | null;
  fx_total?: number | null;
  /** Lot de saisie (V492). */
  entry_batch_id?: string | null;
}

/**
 * `tenant_id` et `created_by` ne sont pas exposés par l'API (la société est
 * implicite, jamais un paramètre) : ils restent vides plutôt qu'inventés. Les écrans AR ne les
 * lisent pas.
 */
export function toARInvoice(view: ArInvoiceView, customers: ReadonlyMap<string, CustomerView>): MappedARInvoice {
  const customer = customers.get(view.customerId);
  return {
    id: view.id,
    tenant_id: "",
    invoice_number: view.invoiceNumber,
    customer_id: view.customerId,
    invoice_date: view.invoiceDate,
    due_date: view.dueDate,
    subtotal: view.subtotal,
    tax_amount: view.taxAmount,
    total: view.total,
    amount_paid: view.amountPaid,
    status: view.status,
    created_by: "",
    created_at: view.createdAt,
    journal_entry_id: view.journalEntryId ?? null,
    currency: view.currency ?? null,
    exchange_rate: view.exchangeRate ?? null,
    fx_subtotal: view.fxSubtotal ?? null,
    fx_tax_amount: view.fxTaxAmount ?? null,
    fx_total: view.fxTotal ?? null,
    entry_batch_id: view.entryBatchId ?? null,
    customer: customer
      ? { id: customer.id, name: customer.name, credit_limit: customer.creditLimit, payment_terms: customer.paymentTerms,
          address: customer.address ?? null, tax_id: customer.taxId ?? null, phone: customer.phone ?? null, email: customer.email ?? null }
      : undefined,
  };
}
