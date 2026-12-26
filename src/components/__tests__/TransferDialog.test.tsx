import { render, screen } from "@testing-library/react";
import { createRef } from "react";
import { expect, it } from "vitest";
import { TransferDialog } from "@/components/GlTransferPanel";
import "@/i18n";

const leg = (group_key: string, account_code: string, debit: number, credit: number) => ({ period: "2026-12", journal_code: "VT", group_key, grouped: false, entry_count: 1,
  account_code, account_name: account_code, debit, credit, cost_center: null, department: null, project: null, analytics: [] });

it("lit les écritures dans l'ordre des dates, débit puis crédit", () => {
  const rank: Record<string, number> = { "f-ancienne": 0, "a-recente": 1 };
  render(<TransferDialog preview={{ entry_count: 2, rows: [leg("a-recente", "701", 0, 9), leg("a-recente", "411", 9, 0), leg("f-ancienne", "701", 0, 5), leg("f-ancienne", "411", 5, 0)] }}
    error={null} busy={false} trigger={createRef()} description="" entryName={(id) => id} entryRank={(id) => rank[id]} onClose={() => {}} onResimulate={() => {}} onConfirm={() => {}} />);
  const read = screen.getAllByRole("row").map((r) => r.textContent).filter((text) => text?.includes("2026-12"));
  expect(read.map((text) => text!.match(/f-ancienne|a-recente/)![0] + text!.match(/411|701/)![0])).toEqual(["f-ancienne411", "f-ancienne701", "a-recente411", "a-recente701"]);
});
