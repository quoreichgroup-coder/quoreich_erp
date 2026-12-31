import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { apiGet, isApiEnabled } from "@/api/client";
import { moduleRpc } from "@/api/rpc";
import { supabase } from "@/integrations/supabase/client";
import { useTenantId } from "@/hooks/use-tenant";
import { encodePaymentFile, type PaymentFile } from "@/hooks/use-hr-payments";
import { tr } from "@/i18n";
import { withCatalog } from "@/lib/catalog-message";
import { allPages } from "@/lib/all-pages";
import type { Installment, PaymentProposal, PaymentTerm, PaymentTransfer, ProposalLine, TransferFormat } from "@/lib/ap-payments";

/* Conditions, échéances et paiements groupés des fournisseurs (V625 à V628) : écritures par les seules fonctions de la base. */
const AP = "/api/v1/ap";
const db = supabase as any;
const KEY = "ap-payment-proposals";

/** Toutes les pages d'une table au nuage, la route de l'API sur site. La clé porte la société. */
function useRead<T>(key: string[], route: string, page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>, enabled = true) {
  const { data: tenantId } = useTenantId();
  return useQuery({
    queryKey: [...key, tenantId], enabled: enabled && !!tenantId, retry: false,
    queryFn: () => (isApiEnabled() ? apiGet<T[]>(`${AP}/${route}`) : allPages<T>(page)),
  });
}

export const usePaymentTerms = () => useRead<PaymentTerm>(["ap-payment-terms"], "payment-terms", (from, to) =>
  db.from("ap_payment_terms").select("*, lines:ap_payment_term_lines(line_no, percentage, days, end_of_month)").order("code").order("id")
    .order("line_no", { referencedTable: "ap_payment_term_lines" }).range(from, to));

export const useOpenInstallments = () => useRead<Installment>(["ap-invoices", "installments"], "installments", (from, to) =>
  db.from("ap_installment_status").select("*").eq("approval_status", "approved").not("status", "in", "(paid,cancelled)").gt("outstanding", 0)
    .order("due_date").order("invoice_id").order("installment_no").range(from, to));

export const useInvoiceInstallments = (invoiceId: string) => useRead<Installment>(["ap-invoices", "installments", invoiceId], `invoices/${encodeURIComponent(invoiceId)}/installments`, (from, to) =>
  db.from("ap_installment_status").select("*").eq("invoice_id", invoiceId).order("installment_no").range(from, to));

export const usePaymentProposals = () => useRead<PaymentProposal>([KEY], "payment-proposals", (from, to) =>
  db.from("ap_payment_proposals").select("*").order("created_at", { ascending: false }).order("id").range(from, to));

export const useProposalLines = (id: string) => useRead<ProposalLine>([KEY, "lines", id], `payment-proposals/${encodeURIComponent(id)}/lines`, (from, to) =>
  db.from("ap_payment_proposal_lines").select("*, invoice:ap_invoices(invoice_number, invoice_date), supplier:suppliers(name)").eq("proposal_id", id).order("due_date").order("id").range(from, to));

export const useProposalTransfers = (id: string) => useRead<PaymentTransfer>([KEY, "transfers", id], `payment-proposals/${encodeURIComponent(id)}/transfers`, (from, to) =>
  db.from("ap_payment_transfers").select("*").eq("proposal_id", id).order("line_number").range(from, to));

export const useTransferFormats = () => useRead<TransferFormat>(["ap-transfer-formats"], "transfer-formats", (from, to) =>
  db.from("ap_transfer_formats").select("*, accounts:ap_transfer_format_accounts(bank_account_id)").order("code").range(from, to));

/** Une écriture : message de la base en cas de refus, relecture dans tous les cas (un refus signale souvent une autre version). */
function useWrite<A, R = unknown>(fn: string, args: (a: A) => Record<string, unknown>, keys: string[], done: (r: R, a: A) => string | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (a: A) => {
      const { data, error } = await moduleRpc("ap", fn, args(a));
      if (error) throw new Error(error.message);
      return data as R;
    },
    onSuccess: (r, a) => { void withCatalog("payables", () => { const message = done(r, a); if (message) toast.success(message); }); },
    onError: (e: Error) => { toast.error(e.message); },
    onSettled: () => { for (const key of keys) void qc.invalidateQueries({ queryKey: [key] }); },
  });
}

export const useSavePaymentTerm = () => useWrite<{ id: string | null; data: object }>("save_ap_payment_term", (a) => ({ _id: a.id, _data: a.data }), ["ap-payment-terms"], () => tr("payables:payment_settings.term_saved"));
export const useSaveTransferFormat = () => useWrite<{ id: string | null; data: object }>("save_ap_transfer_format", (a) => ({ _id: a.id, _data: a.data }), ["ap-transfer-formats"], () => tr("payables:payment_settings.format_saved"));

export const useCreateProposal = () => useWrite<Record<string, unknown>, string>("create_ap_payment_proposal", (data) => ({ _data: data }), [KEY], () => tr("payables:proposals.created"));
export const useSetProposalLine = () => useWrite<{ id: string; included: boolean; amount: number | null; note: string | null; version: number }>("set_ap_payment_proposal_line",
  (a) => ({ _line_id: a.id, _included: a.included, _amount: a.amount, _note: a.note, _expected_version: a.version }), [KEY], () => null);

export type ProposalAction = "refresh" | "submit" | "recall" | "approve" | "return" | "cancel" | "mark_sent";
export const useProposalAction = () => useWrite<{ id: string; action: ProposalAction; reason?: string; version: number }>("ap_payment_proposal_action",
  (a) => ({ _id: a.id, _action: a.action, _reason: a.reason ?? null, _expected_version: a.version }), [KEY], (_, a) => tr(`payables:proposals.done_${a.action}`));

export type TransferOrderLine = { reference: string; beneficiary_name: string; bank_name: string | null; bank_swift: string | null; account: string; amount: number };
export const useTransferOrder = () => useWrite<string, TransferOrderLine[]>("ap_transfer_order", (id) => ({ _id: id }), [], () => null);

export function useTransferFile() {
  return useWrite<{ id: string; version: number }, PaymentFile>("generate_ap_payment_file", (a) => ({ _id: a.id, _expected_version: a.version }), [KEY], (file) => {
    // Le fichier est déjà rangé dans la base : un caractère hors du jeu de la banque se corrige sans perdre l'ordre.
    try {
      const url = URL.createObjectURL(new Blob([encodePaymentFile(file.content, file.encoding)], { type: "text/plain" }));
      const link = document.createElement("a");
      link.href = url; link.download = file.file_name; link.click();
      URL.revokeObjectURL(url);
      return tr("payables:proposals.file_ready", { name: file.file_name });
    } catch (e) { toast.error((e as Error).message); return null; }
  });
}

// Un virement payé crée des règlements : soldes, balance âgée et trésorerie changent aussi.
const PAID_KEYS = [KEY, "ap-invoices", "ap-payments", "ap-aging", "ap-payable-ledger", "treasury-accounts", "bank-transactions", "journal-entries", "supplier-overview", "upcoming-ap-payments"];
export const useRecordTransferResults = () => useWrite<{ id: string; results: { transfer_id: string; status: string; reason?: string }[]; date: string; rate: number | null; version: number }, { paid: number; rejected: number }>(
  "record_ap_transfer_results", (a) => ({ _id: a.id, _results: a.results, _result_date: a.date, _exchange_rate: a.rate, _expected_version: a.version }), PAID_KEYS,
  (r) => tr("payables:proposals.results_saved", { paid: r.paid, rejected: r.rejected }));
