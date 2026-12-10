import { expect, it } from "vitest";
import { buildCompanyCashFlow } from "@/lib/treasury-cashflow";

it("ne mélange pas les devises et conserve les flux historiques des comptes inactifs", () => {
  const accounts = [{ id: "base", currency: "XOF" }, { id: "old", currency: "XOF" }, { id: "foreign", currency: "EUR" }];
  const txs = [{ bank_account_id: "base", transaction_date: "2026-11-10", amount: 1000 },
    { bank_account_id: "foreign", transaction_date: "2026-11-10", amount: 10 },
    { bank_account_id: "old", transaction_date: "2026-11-10", amount: -20 },
    { bank_account_id: "unknown", transaction_date: "2026-11-10", amount: 500 }];
  expect(buildCompanyCashFlow(txs, accounts, "XOF", 1, new Date("2026-11-29T00:00:00Z")))
    .toEqual([{ month: "2026-11", inflow: 1000, outflow: 20 }]);
});
