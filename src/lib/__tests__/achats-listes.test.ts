import { describe, expect, it } from "vitest";
import { IMPORT_VIEWS, inImportView, isImportView } from "@/lib/import-overview";
import { countsAsPurchase } from "@/lib/purchase-status";
import { matchesText } from "@/lib/search-text";

describe("recherche dans une liste", () => {
  it("ignore les accents, la casse et l'ordre des mots", () => {
    expect(matchesText("societe ELEC", ["Électricité Société", null])).toBe(true);
    expect(matchesText("po-12 ningbo", ["PO-12", "Usine Ningbo"])).toBe(true);
    expect(matchesText("po-13", ["PO-12", undefined])).toBe(false);
  });
  it("montre tout sans saisie", () => expect(matchesText("  ", [null])).toBe(true));
});

describe("vues des dossiers d'import", () => {
  const views = (status: string, tracking_state?: string) => IMPORT_VIEWS.filter((v) => inImportView({ status, tracking_state }, v));
  it("range un dossier selon son statut et son suivi", () => {
    expect(views("open", "on_time")).toEqual(["all"]);
    expect(views("in_transit", "delayed")).toEqual(["all", "in_transit", "late"]);
    expect(views("in_transit", "overdue")).toEqual(["all", "in_transit", "late"]);
    expect(views("arrived", "arrived")).toEqual(["all", "customs"]);
    expect(views("cleared", "arrived")).toEqual(["all", "to_allocate"]);
    expect(views("allocated", "delivered")).toEqual(["all", "done"]);
    expect(views("closed")).toEqual(["all", "done"]);
  });
  it("refuse une vue inconnue dans l'adresse", () => { expect(isImportView("late")).toBe(true); expect(isImportView("x")).toBe(false); expect(isImportView(null)).toBe(false); });
});

it("un brouillon, un rejet ou une annulation n'est pas un achat", () => {
  expect(["draft", "rejected", "cancelled"].some(countsAsPurchase)).toBe(false);
  expect(["pending_approval", "approved", "received"].every(countsAsPurchase)).toBe(true);
});
