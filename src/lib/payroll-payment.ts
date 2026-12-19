import { tr } from "@/i18n";
/** Modes de règlement des salaires (V173), identiques à la contrainte `employees_payment_method_check`. */
export const PAYMENT_METHODS = ["bank_transfer", "cheque", "cash", "mobile_money"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  get bank_transfer() { return tr("hr:payroll_payment.virement_bancaire"); }, get cheque() { return tr("hr:payroll_payment.cheque"); }, get cash() { return tr("hr:payroll_payment.especes"); }, get mobile_money() { return tr("hr:payroll_payment.mobile_money"); },
};

export const paymentMethodLabel = (m: string | null | undefined) =>
  PAYMENT_METHOD_LABELS[(m ?? "bank_transfer") as PaymentMethod] ?? m ?? "";

/**
 * Mode d'un lot, déduit comme le fait `create_payroll_payment_batch` : compte bancaire avec format = virements,
 * compte bancaire sans format = chèques, caisse = espèces, mobile money = mobile money.
 */
export function batchPaymentMethod(accountType: string | null | undefined, hasProfile: boolean): PaymentMethod | null {
  switch (accountType ?? "bank") {
    case "bank": return hasProfile ? "bank_transfer" : "cheque";
    case "cash": return "cash";
    case "mobile_money": return "mobile_money";
    default: return null;
  }
}

/** Un lot de virement attend l'émission du fichier ; les autres modes se soldent dès l'approbation. */
export const canRecordSettlement = (status: string, method: string | null | undefined) =>
  status === "sent" || (status === "approved" && (method ?? "bank_transfer") !== "bank_transfer");
