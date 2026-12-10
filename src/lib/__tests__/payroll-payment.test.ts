import { describe, expect, it } from "vitest";
import { batchPaymentMethod, canRecordSettlement, paymentMethodLabel } from "@/lib/payroll-payment";

describe("payroll payment method", () => {
  it("derives the batch method from the treasury account and the file format", () => {
    expect(batchPaymentMethod("bank", true)).toBe("bank_transfer");
    expect(batchPaymentMethod("bank", false)).toBe("cheque");
    expect(batchPaymentMethod("cash", false)).toBe("cash");
    expect(batchPaymentMethod("mobile_money", false)).toBe("mobile_money");
    expect(batchPaymentMethod("credit_card", false)).toBeNull();
  });

  it("lets a batch without file be settled once approved, a transfer batch only once sent", () => {
    expect(canRecordSettlement("approved", "bank_transfer")).toBe(false);
    expect(canRecordSettlement("sent", "bank_transfer")).toBe(true);
    expect(canRecordSettlement("approved", "cash")).toBe(true);
    expect(canRecordSettlement("draft", "cash")).toBe(false);
    expect(canRecordSettlement("approved", undefined)).toBe(false);
  });

  it("labels methods in French, transfer by default", () => {
    expect(paymentMethodLabel("cheque")).toBe("Chèque");
    expect(paymentMethodLabel(null)).toBe("Virement bancaire");
  });
});
