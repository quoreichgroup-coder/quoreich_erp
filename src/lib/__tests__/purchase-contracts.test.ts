import { describe, expect, it } from "vitest";
import {
  contractChanges, contractFromOffers, contractInput, contractIssue, decidesOwnContract, emptyContractLine, newContract, type ContractInput,
} from "@/lib/purchase-contracts";

const line = { ...emptyContractLine(), item_id: "i1", description: "Ciment", unit_price: "5 000,50", target_quantity: "10" };

describe("contrats fournisseurs", () => {
  it("propose une année et nettoie la saisie", () => {
    const d = newContract("2041-03-01", { supplier_id: "s1", title: " Ciment 2041 ", currency: "XOF", lines: [line, emptyContractLine()] });
    expect([d.valid_from, d.valid_to]).toEqual(["2041-03-01", "2042-02-28"]);
    expect(contractIssue(d, false)).toBeNull();
    const input = contractInput(d, 3);
    expect(input).toMatchObject({ title: "Ciment 2041", amount_limit: null, version: 3 });
    expect(input.lines).toEqual([{ item_id: "i1", description: "Ciment", unit_id: null, unit_price: "5000.5", target_quantity: "10" }]);
  });

  it("dit le premier défaut", () => {
    const d = newContract("2041-03-01", { supplier_id: "s1", title: "Ciment", lines: [line] });
    expect(contractIssue({ ...d, valid_to: "2041-02-01" }, false)).toContain("date de fin");
    expect(contractIssue({ ...d, lines: [{ ...line, unit_price: "0" }] }, false)).toContain("prix négocié");
    expect(contractIssue({ ...d, lines: [line, line] }, false)).toContain("déjà dans le contrat");
    expect(contractIssue({ ...d, lines: [emptyContractLine()] }, false)).toContain("au moins une ligne");
    expect(contractIssue(d, true)).toContain("motif");
  });

  it("montre à l'approbateur ce que change l'avenant", () => {
    const before = { title: "Ciment", valid_from: "2041-01-01", valid_to: "2041-12-31", amount_limit: null, conditions: null, lines: [
      { id: "l1", item_id: "i1", description: "Ciment", unit_id: "u1", unit_code: "SAC", unit_price: 5000, target_quantity: 10 }, { id: "l2", item_id: null, description: "Transport", unit_id: null, unit_price: 100, target_quantity: null }] };
    const after = { ...before, supplier_id: "s1", currency: "XOF", valid_to: "2042-06-30", lines: [{ ...before.lines[0], unit_id: "u2", unit_code: "T", unit_price: "5200" }, { item_id: null, description: "Fer", unit_id: null, unit_price: "900", target_quantity: null }] } as ContractInput;
    expect(contractChanges(before, after, String, (d) => d).map((c) => [c.label, c.before, c.after])).toEqual([
      ["Fin", "2041-12-31", "2042-06-30"], ["Prix : Ciment", "5000", "5200"], ["Unité : Ciment", "SAC", "T"], ["Ligne ajoutée : Fer", "—", "900"], ["Ligne retirée : Transport", "100", "—"]]);
  });

  it("reprend l'offre d'un seul fournisseur, dans l'unité demandée", () => {
    const d = contractFromOffers({ id: "r1", title: "Consultation", rfq_number: "DP-1" }, "s1", "EUR",
      [{ id: "a", item_id: "i1", description: "Ciment", entry_unit_id: "u1", entry_quantity: 5, quantity: 60 }, { id: "b", description: "Fer", quantity: 2 }],
      [{ rfq_line_id: "a", supplier_id: "s1", unit_price: 7200 }, { rfq_line_id: "a", supplier_id: "s2", unit_price: 1 }, { rfq_line_id: "b", supplier_id: "s2", unit_price: 1 }]);
    expect(d).toMatchObject({ supplier_id: "s1", currency: "EUR", rfq_id: "r1", title: "Consultation" });
    expect(d.lines).toEqual([{ item_id: "i1", description: "Ciment", unit_id: "u1", unit_price: "7200", target_quantity: "5" }]);
  });

  it("l'auteur n'approuve pas son contrat, sauf réglage contraire", () => {
    const c = { created_by: "a", edited_by: ["b"], pending_by: null };
    expect(["a", "b", "c"].map((u) => decidesOwnContract(c, u, "author_and_editors"))).toEqual([true, true, false]);
    expect(decidesOwnContract(c, "b", "author")).toBe(false);
    expect(decidesOwnContract(c, "a", "none")).toBe(false);
    expect(["a", "d"].map((u) => decidesOwnContract({ ...c, pending_by: "d" }, u, "author_and_editors"))).toEqual([false, true]);
  });
});
