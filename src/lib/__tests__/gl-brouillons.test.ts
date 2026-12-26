import { describe, expect, it } from "vitest";
import { isDeletableDraft, isPostableDraft } from "@/lib/gl-entries";

describe("brouillons d'écritures manuelles (V496)", () => {
  const e = (o: object = {}) => ({ source: "manual", status: "draft", approval_status: null, piece_number: "BR-OD-7F3A21C9", ...o });
  it("se supprime tant qu'aucun numéro de pièce n'est attribué", () => {
    expect(isDeletableDraft(e())).toBe(true);
    expect(isDeletableDraft(e({ piece_number: "OD-2026-000002" }))).toBe(false);
    expect(isDeletableDraft(e({ approval_status: "submitted" }))).toBe(false);
    expect(isDeletableDraft(e({ status: "posted" }))).toBe(false);
    expect(isDeletableDraft(e({ source: "ar_invoice" }))).toBe(false);
  });
  it("rejeté, il se corrige encore", () => expect(isPostableDraft(e({ approval_status: "rejected" }))).toBe(true));
});
