/*
 * Reprise des créances clients (V543) : source « clients » de la vue commune des reprises. Le 411 vient du solde
 * d'ouverture du grand livre ; avoirs et acomptes non utilisés comptent des deux côtés du rapprochement (ledgerGap).
 */
import { OpeningBalances, type OpeningSource } from "@/components/OpeningBalances";
import { useARAgingAt, useARGeneralSettings, useARLedgerAt } from "@/hooks/use-ar-data";
import { useAROpeningBatches, useAROpeningBatchInvoices, useCancelAROpeningBatch, useImportAROpening } from "@/hooks/use-ap-opening";
import { ledgerGap } from "@/lib/ar-aging";

const AR: OpeningSource = {
  kind: "ar", ns: "receivables", permission: "ar.opening_import", templateFile: "modele-reprise-creances-clients",
  useSettings: useARGeneralSettings, useBatches: useAROpeningBatches, useInvoices: useAROpeningBatchInvoices,
  useImport: useImportAROpening, useCancel: useCancelAROpeningBatch,
  useReconciliation: (date) => {
    const { data: docs = [] } = useARAgingAt(date);
    const { data: ledger = null } = useARLedgerAt(date);
    const gap = ledgerGap(docs, ledger ?? { receivable: 0, receivable_pending: 0, advances: 0, advances_pending: 0 })!;
    return { aging: gap.aging, ledger: gap.books };
  },
};

export const AROpeningBalances = () => <OpeningBalances source={AR} />;
