import { describe, expect, it } from "vitest";
import { completeCode, isCodeAncestor, widenPattern } from "@/lib/account-code";

const eight = { code_length: 8, allow_letters: false };

describe("numéros de compte (V531)", () => {
  it("complète à droite, sauf un regroupement ou une longueur libre", () => {
    expect(completeCode("2442", eight)).toBe("24420000");
    expect(completeCode(" 24 42 ", eight)).toBe("24420000");
    expect(completeCode("24420001", eight)).toBe("24420001");
    expect(completeCode("2442", eight, true)).toBe("2442");
    expect(completeCode("2442", { code_length: null, allow_letters: false })).toBe("2442");
    expect(completeCode("", eight)).toBe("");
    expect(completeCode("401dup", { code_length: 8, allow_letters: true })).toBe("401DUP00");
  });

  it("ne tronque jamais un numéro trop long", () => {
    expect(completeCode("244200001", eight)).toBe("244200001");
  });

  it("reconnaît le parent à longueur égale", () => {
    expect(isCodeAncestor("60510000", "60510001")).toBe(true);
    expect(isCodeAncestor("605", "60510000")).toBe(true);
    expect(isCodeAncestor("60510001", "60510000")).toBe(false);
    expect(isCodeAncestor("60510000", "60520000")).toBe(false);
    expect(isCodeAncestor("60510000", "60510000")).toBe(false);
  });

  it("élargit le format aux lettres seulement si la société les permet", () => {
    expect(new RegExp(widenPattern("^[1-9][0-9]{0,12}$", eight)).test("401DUP00")).toBe(false);
    expect(new RegExp(widenPattern("^[1-9][0-9]{0,12}$", { code_length: 8, allow_letters: true })).test("401DUP00")).toBe(true);
  });
});
