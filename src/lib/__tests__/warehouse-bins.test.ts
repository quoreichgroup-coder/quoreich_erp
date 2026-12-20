import { describe, expect, it } from "vitest";
import { generateBinCodes, generationIssue, type BinGeneration } from "@/lib/warehouse-bins";

const base: BinGeneration = { prefix: "a", aisleFrom: 1, aisleTo: 3, aisleDigits: 2, levelFrom: 1, levelTo: 2, levelDigits: 1, separator: "-" };

describe("génération des codes d'emplacements", () => {
  it("allées × niveaux, préfixe en majuscules, zéros de remplissage", () => {
    expect(generateBinCodes(base)).toEqual(["A01-1", "A01-2", "A02-1", "A02-2", "A03-1", "A03-2"]);
  });
  it("sans niveau : un code par allée", () => {
    expect(generateBinCodes({ ...base, levelFrom: 0, levelTo: 0 })).toEqual(["A01", "A02", "A03"]);
  });
  it("refuse une plage inversée, trop d'emplacements ou un code invalide", () => {
    expect(generationIssue({ ...base, aisleFrom: 4 })).toBe("range");
    expect(generationIssue({ ...base, aisleTo: 400 })).toBe("tooMany");
    expect(generationIssue({ ...base, prefix: "-A" })).toBe("code");
    expect(generationIssue(base)).toBeNull();
  });
});
