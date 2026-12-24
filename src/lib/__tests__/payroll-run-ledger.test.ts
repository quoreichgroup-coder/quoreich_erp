import { describe, expect, it } from "vitest";
import { runLedgerState } from "../payroll-run-ledger";

describe("runLedgerState", () => {
  it("lit l'état sur la pièce enregistrée, sans rien recalculer", () => {
    expect(runLedgerState({ status: "draft" })).toBe("not_posted");
    expect(runLedgerState({ status: "approved", entry_piece: null })).toBe("not_posted");
    expect(runLedgerState({ status: "posted", entry_piece: "PA-2041-000001", entry_status: "posted" })).toBe("in_ledger");
    expect(runLedgerState({ status: "reversed", entry_piece: "PA-2041-000001", entry_status: "reversed" })).toBe("reversed");
  });

  it("signale un cycle comptabilisé sans pièce, ou dont la pièce n'est plus comptabilisée", () => {
    expect(runLedgerState({ status: "posted", entry_piece: null, entry_status: null })).toBe("missing");
    expect(runLedgerState({ status: "posted", entry_piece: "PA-2041-000001", entry_status: "reversed" })).toBe("missing");
  });

  it("reconnaît une pièce consolidée, et une pièce en attente de passage au grand livre", () => {
    expect(runLedgerState({ status: "posted", entry_piece: "PA-2041-000001", entry_status: "consolidated" })).toBe("in_ledger");
    expect(runLedgerState({ status: "posted", entry_piece: "PA-2041-000001", entry_status: "pending" })).toBe("pending");
    expect(runLedgerState({ status: "posted", entry_piece: "PA-2041-000001", entry_status: "cancelled" })).toBe("missing");
  });

  it("n'affirme rien quand la base ne rend pas encore la pièce", () => {
    expect(runLedgerState({ status: "posted" })).toBe("unknown");
  });
});
