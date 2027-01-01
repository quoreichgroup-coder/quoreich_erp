import { describe, expect, it } from "vitest";
import { attachable, composeLevels, levelExamples, maskExample, maskLevel, newLevel, parentCode, placeIssue, structureIssue, suggestLevelEnds, toLevels, type CodeStructure } from "@/lib/code-structures";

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
  it("refuse une fin de niveau sur un séparateur, un nom vide, un masque invalide", () => {
    expect(structureIssue({ ...ok, level_ends: [5, 8, 11] })).toBe("levelEnd");
    expect(structureIssue({ ...ok, edit_mask: "XX-XNN", level_ends: [2, 4, 6] }), "niveaux contigus admis").toBeNull();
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

const INDUSTRIE = [newLevel("Site", "site"), newLevel("Usine", "plant"), newLevel("Zone", "area"), newLevel("Système", "system"), newLevel("Position", "position", "AANNN")];
const structure = (x: Partial<CodeStructure> = {}) => ({ id: "s", object_kind: "functional_location", code: "IND", label: "Industrie", is_default: true, active: true,
  ...composeLevels(INDUSTRIE), machine_place_rule: "warn", single_machine: false, machine_types: [], ...x }) as CodeStructure;

describe("niveaux saisis un par un (V790)", () => {
  it("calcule le masque et les positions, et retrouve les mêmes niveaux", () => {
    const s = composeLevels(INDUSTRIE);
    expect(s).toMatchObject({ edit_mask: "XXX-XXX-XXX-XXX-AANNN", level_ends: [3, 7, 11, 15, 21], level_roles: ["site", "plant", "area", "system", "position"] });
    expect(composeLevels(toLevels(s))).toEqual(s);
    expect(structureIssue(structure())).toBeNull();
  });
  it("garde tel quel un bloc particulier et des niveaux sans séparateur", () => {
    const s = { edit_mask: "XX-XNN-NX/X", level_ends: [2, 4, 6, 9, 11], level_names: ["A", "B", "C", "D", "E"], level_roles: null };
    expect(toLevels(s).map((l) => l.kind)).toEqual(["X", "X", "N", "raw", "X"]);
    expect(composeLevels(toLevels(s))).toEqual(s);
  });
  it("montre un code d'exemple par niveau, avec les lettres du type de machine", () => {
    expect(levelExamples(INDUSTRIE, [{ code: "CR", label: "Concasseur" }])).toEqual(["SIT", "SIT-USI", "SIT-USI-ZON", "SIT-USI-ZON-SYS", "SIT-USI-ZON-SYS-CR001"]);
  });
  it("refuse des rôles incomplets, dans le désordre, et des types en double", () => {
    expect(structureIssue(structure({ level_roles: ["site", "plant", "area", "system", ""] as never }))).toBe("roles");
    expect(structureIssue(structure({ level_roles: ["plant", "site", "area", "system", "position"] }))).toBe("rolesOrder");
    expect(structureIssue(structure({ level_roles: ["site", "plant", "area", "position", "position"] }))).toBe("rolesOrder");
    expect(structureIssue(structure({ machine_types: [{ code: "CR", label: "A" }, { code: "CR", label: "B" }] }))).toBe("machineTypes");
  });
});

describe("règle de pose", () => {
  it("avertit, bloque ou laisse faire hors d'une position ; un engin mobile passe", () => {
    expect(placeIssue(structure(), "KOS-USN-BRO", undefined)).toEqual({ key: "level", block: false });
    expect(placeIssue(structure({ machine_place_rule: "block" }), "KOS-USN-BRO", undefined)).toEqual({ key: "level", block: true });
    expect(placeIssue(structure({ machine_place_rule: "block" }), "KOS-USN-BRO", undefined, true)).toBeNull();
    expect(placeIssue(structure({ machine_place_rule: "off" }), "KOS-USN-BRO", undefined)).toBeNull();
    expect(placeIssue(structure({ level_roles: null }), "KOS-USN-BRO", undefined), "structure antérieure").toBeNull();
  });
  it("signale la place prise seulement si la société admet une seule machine", () => {
    const code = "KOS-USN-BRO-PRI-CR001";
    expect(placeIssue(structure(), code, "EQ-1")).toBeNull();
    expect(placeIssue(structure({ single_machine: true }), code, "EQ-1")).toEqual({ key: "taken", block: true });
    expect(placeIssue(structure({ single_machine: true }), code, undefined)).toBeNull();
  });
});

describe("rattachement des codes libres", () => {
  it("sépare ceux qui conviennent et dit pourquoi les autres non", () => {
    const l = (id: string, code: string, parent_id: string | null = null, structure_id: string | null = null) => ({ id, code, parent_id, structure_id });
    const { ready, refused } = attachable(structure(), [l("1", "KOS"), l("2", "KOS-USN", "1"), l("3", "KOS-ATE"), l("4", "ATELIER"), l("5", "kos-min"), l("6", "BOB-USN"),
      l("7", "KOS-USN-BRO", "1"), l("8", "DEP", "1"), l("9", "ZZZ", null, "autre")]);
    expect(ready.map((x) => x.id)).toEqual(["1", "2", "3"]);
    expect(refused.map((x) => [x.location.id, x.reason])).toEqual([["4", "mask"], ["5", "case"], ["6", "parent_missing"], ["7", "parent_other"], ["8", "parent_extra"]]);
  });
});
