// Unit tests for the import-data column allowlist.
// Pure logic only — no network, no Deno.serve.
import {
  assert,
  assertEquals,
  assertThrows,
} from "https://deno.land/std@0.224.0/assert/mod.ts";
import { allowedFields, normalizeRow } from "./lib.ts";

Deno.test("normalizeRow refuses fields outside the customers allowlist", () => {
  // ── forbidden fields a malicious CSV might inject ──
  for (const field of ["id", "tenant_id", "credit_limit", "status", "created_at"]) {
    assertThrows(() => normalizeRow("customers", { name: "ACME", [field]: "x" }), Error, field);
  }
  const out = normalizeRow("customers", { name: "ACME", email: "a@b.co", status: "" });

  assertEquals(out.name, "ACME");
  assertEquals(out.email, "a@b.co");
  assertEquals(out.payment_terms, 30); // default applied
  assert(!("status" in out), "a blank unsupported column is not sent");
});

Deno.test("normalizeRow refuses fields outside the ar_invoices allowlist", () => {
  const invoice = {
    invoice_number: "INV-001",
    customer_id: "11111111-1111-1111-1111-111111111111",
    due_date: "2026-12-31",
    total: "1500.75",
  };
  // ── forbidden fields ──
  for (const [field, value] of Object.entries({
    amount_paid: 1_500_000, payment_status: "paid", approval_status: "approved", created_by: "attacker-uid",
  })) assertThrows(() => normalizeRow("ar_invoices", { ...invoice, [field]: value }), Error, field);
  const out = normalizeRow("ar_invoices", { ...invoice, amount_paid: "0" });

  assertEquals(out.invoice_number, "INV-001");
  assertEquals(out.total, "1500.75");
  assertEquals(out.subtotal, "1500.75"); // defaulted from total
  assert(!("amount_paid" in out));
});

Deno.test("allowedFields never grants write access to immutable columns", () => {
  const forbidden = [
    "id",
    "tenant_id",
    "created_at",
    "updated_at",
    "status",
    "approval_status",
    "amount_paid",
    "credit_limit",
    "created_by",
  ];
  for (const [entity, fields] of Object.entries(allowedFields)) {
    for (const f of forbidden) {
      assert(
        !fields.includes(f),
        `${entity} allowlist must not include "${f}"`,
      );
    }
  }
});

Deno.test("catalogue items are absent from direct insert allowlists", () => {
  assertEquals(Object.hasOwn(allowedFields, "items"), false);
});
