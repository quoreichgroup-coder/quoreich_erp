import { describe, expect, it } from "vitest";
import { normalizeRow, prepareImportRows } from "../../../supabase/functions/import-data/lib";

const invoice = {
  invoice_number: "INV-1",
  customer_id: "11111111-1111-1111-1111-111111111111",
  due_date: "2026-12-31",
};

describe("import row decimals", () => {
  it.each([
    "12,50",
    "1 234,50",
    "1\u00a0234,50",
    "1\u202f234,50",
  ])("normalizes French amount %s exactly", (value) => {
    const expected = value === "12,50" ? "12.50" : "1234.50";
    expect(normalizeRow("ar_invoices", { ...invoice, total: value }, "fr").total).toBe(expected);
  });

  it("normalizes English grouping and decimal separators", () => {
    expect(normalizeRow("ar_invoices", { ...invoice, total: "1,234.50" }, "en").total).toBe("1234.50");
  });

  it.each([
    ["1,234.50", "fr"],
    ["1 234,50", "en"],
    ["12,50", "en"],
    ["1 23,50", "fr"],
    ["1,23,456.50", "en"],
    ["1\t234,50", "fr"],
    ["12.50 USD", "en"],
    ["12,50", undefined],
  ] as const)("rejects invalid or ambiguous %s in %s with the field name", (value, format) => {
    expect(() => normalizeRow("ar_invoices", { ...invoice, total: value }, format)).toThrow(/total/);
  });

  it.each([NaN, Infinity, -Infinity, 9_007_199_254_740_992, 900_719_925_474_099.25])(
    "rejects unsafe raw JavaScript number %s",
    (value) => {
      expect(() => normalizeRow("ar_invoices", { ...invoice, total: "1", tax_amount: value }, "en")).toThrow(/tax_amount/);
    },
  );

  it("preserves large decimal strings and accepts canonical numbers without a format", () => {
    expect(normalizeRow("ar_invoices", {
      ...invoice, subtotal: 0.5, tax_amount: "9007199254740993.25", total: "9007199254740993.75",
    })).toMatchObject({ tax_amount: "9007199254740993.25", subtotal: "0.5" });
  });

  it("distinguishes an explicit zero price from a blank amount", () => {
    const result = normalizeRow("ar_invoices", { ...invoice, total: "-0,00", tax_amount: " \u202f" }, "fr");
    expect(result.total).toBe("0.00");
    expect(result).not.toHaveProperty("tax_amount");
  });

  it("keeps signs on invoice amounts and explicit zero subtotals", () => {
    expect(normalizeRow("ar_invoices", { ...invoice, total: "-12,50", subtotal: "0" }, "fr"))
      .toMatchObject({ total: "-12.50", subtotal: "0", tax_amount: "-12.50" });
  });

  it("completes the missing net or tax amount from the total", () => {
    expect(normalizeRow("ar_invoices", { ...invoice, total: "118 000", tax_amount: "18 000" }, "fr"))
      .toMatchObject({ subtotal: "100000.00", tax_amount: "18000", total: "118000" });
    expect(normalizeRow("ap_invoices", { ...invoice, customer_id: "", supplier_id: invoice.customer_id, total: "118000", subtotal: "100000" }))
      .toMatchObject({ subtotal: "100000", tax_amount: "18000.00" });
  });

  it.each([
    { total: "118000", subtotal: "100000", tax_amount: "17000" },
    { total: "100", subtotal: "120" },
    { total: "0", tax_amount: "18" },
  ])("refuses inconsistent amounts %o", (amounts) => {
    expect(() => normalizeRow("ar_invoices", { ...invoice, ...amounts })).toThrow(/Montants incohérents/);
  });

  it("reads French dates day first and only sends ISO dates", () => {
    expect(normalizeRow("ar_invoices", { ...invoice, total: "1", invoice_date: "05/02/2026", due_date: "10/03/26" }, "fr"))
      .toMatchObject({ invoice_date: "2026-02-05", due_date: "2026-03-10" });
    expect(normalizeRow("ar_invoices", { ...invoice, total: "1", invoice_date: " ", due_date: "46024" }, "en"))
      .toEqual({ ...invoice, total: "1", subtotal: "1", due_date: "2026-01-02" });
    for (const [date, format] of [["31/02/2026", "fr"], ["bientôt", "fr"], ["05/02/2026", "en"], ["2026-13-01", undefined]] as const) {
      expect(() => normalizeRow("ar_invoices", { ...invoice, total: "1", due_date: date }, format)).toThrow(/due_date — Date/);
    }
  });

  it("refuses unsupported columns instead of ignoring them", () => {
    expect(() => normalizeRow("ar_invoices", { ...invoice, total: "100000", amount_paid: "40 000" }, "fr")).toThrow(/reprise des soldes d'ouverture/);
    expect(() => normalizeRow("ar_invoices", { ...invoice, total: "1", status: "paid" })).toThrow(/prise\(s\) en charge.*status/);
    expect(() => normalizeRow("customers", { name: "A", credit_limit: "5" })).toThrow(/credit_limit/);
    expect(normalizeRow("ar_invoices", { ...invoice, total: "1", amount_paid: "0", status: "" })).not.toHaveProperty("amount_paid");
  });

  it("sends the amounts of a foreign currency invoice in that currency", () => {
    expect(normalizeRow("ar_invoices", { ...invoice, total: "118", tax_amount: "18", currency: "EUR" }))
      .toMatchObject({ currency: "EUR", fx_subtotal: "100.00", fx_tax_amount: "18" });
  });

  it("finds the party by name or tax number, and refuses an unknown or shared one", () => {
    const parties = [{ id: "a", name: "SODIGAZ", tax_id: "BF1" }, { id: "b", name: "Kossodo", tax_id: null }, { id: "c", name: "kossodo ", tax_id: null }];
    const batch = prepareImportRows("ar_invoices", ["sodigaz", "bf1", "Kossodo", "Inconnu"]
      .map((customer_id) => ({ ...invoice, customer_id, total: "1" })), undefined, parties);
    expect(batch.validRows.map((r) => r.customer_id)).toEqual(["a", "a"]);
    expect(batch.errors).toEqual([
      { row: 3, message: expect.stringContaining("Plusieurs tiers") }, { row: 4, message: expect.stringContaining("Aucun tiers") },
    ]);
  });

  it("uses invoice defaults for blank optional amounts", () => {
    const row = normalizeRow("ar_invoices", { ...invoice, total: "12.50", subtotal: "", tax_amount: " " });
    expect(row.subtotal).toBe("12.50");
    expect(row).not.toHaveProperty("tax_amount");
  });

  it.each([
    ["ar_invoices", "total", "10000000000000000.00"],
    ["ar_invoices", "subtotal", "9999999999999999.995"],
    ["ap_invoices", "tax_amount", "-9999999999999999.995"],
  ] as const)("rejects %s %s outside numeric(18,2): %s", (entity, field, amount) => {
    expect(() => normalizeRow(entity, {
      ...invoice, supplier_id: invoice.customer_id, total: "12.50", [field]: amount,
    }, "en")).toThrow(new RegExp(field));
  });

  it("preserves the exact scale of invoice amounts that fit after storage rounding", () => {
    const row = normalizeRow("ar_invoices", {
      ...invoice, total: "9999999999999999.9949", tax_amount: "0.00",
      subtotal: "9999999999999999.9949",
    }, "en");
    expect(row).toMatchObject({
      total: "9999999999999999.9949",
      subtotal: "9999999999999999.9949",
      tax_amount: "0.00",
    });
  });

  it("excludes overflowing invoice rows while retaining a valid row in the same batch", () => {
    const batch = prepareImportRows("ar_invoices", [
      { ...invoice, total: "10000000000000000.00" },
      { ...invoice, total: "12.50", subtotal: "9999999999999999.995" },
      { ...invoice, total: "9999999999999999.9949" },
    ], "en");

    expect(batch.errors).toEqual([
      { row: 1, message: expect.stringContaining("total") },
      { row: 2, message: expect.stringContaining("subtotal") },
    ]);
    expect(batch.validRows).toEqual([
      { ...invoice, total: "9999999999999999.9949", subtotal: "9999999999999999.9949" },
    ]);
  });

  it("reports missing required fields alongside malformed amounts", () => {
    expect(() => normalizeRow("ar_invoices", {
      ...invoice, due_date: "", total: "12,50 USD",
    }, "fr")).toThrow(/(?=.*due_date)(?=.*total)/);
  });

  it("diagnoses a missing required total once, alongside other amount errors", () => {
    expect(() => normalizeRow("ar_invoices", {
      ...invoice, total: "", tax_amount: "invalid",
    }, "fr")).toThrow(/^(?=.*tax_amount)(?=.*total)(?!.*total.*total)/);
  });

  it("treats BOM and Unicode line separators as surrounding whitespace", () => {
    const row = normalizeRow("ar_invoices", {
      ...invoice, total: "\uFEFF\u202812,50\u2029", tax_amount: "\u2029\uFEFF\u2028",
    }, "fr");
    expect(row.total).toBe("12.50");
    expect(row).not.toHaveProperty("tax_amount");
  });

  it("includes each malformed invoice amount field", () => {
    expect(() => normalizeRow("ar_invoices", {
      ...invoice, total: "12,50 USD", tax_amount: "???",
    }, "fr")).toThrow(/(?=.*total)(?=.*tax_amount)/);
  });

  it("keeps zero and default payment terms distinct", () => {
    expect(normalizeRow("customers", { name: "Company", payment_terms: 0 }, "fr").payment_terms).toBe(0);
    expect(normalizeRow("customers", { name: "Company", payment_terms: " " }, "fr").payment_terms).toBe(30);
  });
});
