import { describe, expect, it } from "vitest";
import { maskExample, maskLevel, parentCode, structureIssue, suggestLevelEnds } from "@/lib/code-structures";

const MASK = "XXXX-XXX-NN";
const ENDS = [4, 8, 11];

describe("niveau d'un code (même règle que code_mask_level)", () => {
  it("reconnaît chaque fin de niveau, sans tenir compte de la casse", () => {
    expect(maskLevel(MASK, ENDS, "oua1")).toBe(1);
    expect(maskLevel(MASK, ENDS, "OUA1-USN")).toBe(2);
    expect(maskLevel(MASK, ENDS, "OUA1-USN-01")).toBe(3);
  });
  it("refuse un code qui ne finit pas à un niveau ou ne respecte pas le masque", () => {
    expect(maskLevel(MASK, ENDS, "OUA1-US")).toBeNull();
    expect(maskLevel(MASK, ENDS, "OUA1-USN-0A")).toBeNull();
    expect(maskLevel(MASK, ENDS, "OUA1.USN")).toBeNull();
    expect(maskLevel(MASK, ENDS, "")).toBeNull();
  });
});

describe("poste supérieur déduit du code", () => {
  it("tronque au niveau précédent ; rien au premier niveau", () => {
    expect(parentCode(MASK, ENDS, "OUA1-USN-01")).toBe("OUA1-USN");
    expect(parentCode(MASK, ENDS, "oua1-usn")).toBe("OUA1");
    expect(parentCode(MASK, ENDS, "OUA1")).toBeNull();
  });
});

describe("structure (mêmes contrôles que guard_code_structure)", () => {
  const ok = { code: "SITE", edit_mask: MASK, level_ends: ENDS, level_names: ["Site", "Zone", "Poste"] };
  it("accepte une structure cohérente", () => expect(structureIssue(ok)).toBeNull());
  it("refuse une fin de niveau sur un séparateur ou au milieu d'un bloc, un nom vide, un masque invalide", () => {
    expect(structureIssue({ ...ok, level_ends: [5, 8, 11] })).toBe("levelEnd");
    expect(structureIssue({ ...ok, level_ends: [3, 8, 11] })).toBe("levelEnd");
    expect(structureIssue({ ...ok, level_names: ["Site", " ", "Poste"] })).toBe("levelName");
    expect(structureIssue({ ...ok, edit_mask: "-XXX" })).toBe("mask");
    expect(structureIssue({ ...ok, level_ends: [8, 4, 11] })).toBe("levels");
    expect(structureIssue({ ...ok, code: "site avec espace" })).toBe("code");
  });
  it("propose une fin de niveau par bloc et un exemple lisible", () => {
    expect(suggestLevelEnds(MASK)).toEqual([4, 8, 11]);
    expect(maskExample(MASK)).toBe("AAAA-AAA-00");
  });
});
