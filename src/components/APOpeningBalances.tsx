/*
 * Reprise des dettes fournisseurs (V330, BL-PRC-11, option A) : source « fournisseurs » de la vue commune des reprises.
 * Le 401 vient du solde d'ouverture du grand livre ; le rapprochement montre la balance âgée face au compte fournisseurs.
 */
import { OpeningBalances, type OpeningSource } from "@/components/OpeningBalances";
import { useAPAging, useAPGeneralSettings, useAPPayableLedger } from "@/hooks/use-ap-data";
import { useAPOpeningBatches, useAPOpeningBatchInvoices, useCancelAPOpeningBatch, useImportAPOpening } from "@/hooks/use-ap-opening";

const AP: OpeningSource = {
  kind: "ap", ns: "payables", permission: "ap.opening_import", templateFile: "modele-reprise-dettes-fournisseurs",
  useSettings: useAPGeneralSettings, useBatches: useAPOpeningBatches, useInvoices: useAPOpeningBatchInvoices,
  useImport: useImportAPOpening, useCancel: useCancelAPOpeningBatch,
  useReconciliation: (date) => {
    const { data: aging = [] } = useAPAging(date);
    const { data: ledger = 0 } = useAPPayableLedger(date);
    return { aging: aging.reduce((s, r) => s + Number(r.outstanding), 0), ledger: Number(ledger) };
  },
};

export const APOpeningBalances = () => <OpeningBalances source={AP} />;
