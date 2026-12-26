import { describe, expect, it } from "vitest";
import type { CodeStructure } from "@/lib/code-structures";
import { suggestLocationCode, visibleNodes, type StructureNode } from "@/lib/maintenance-structure";

const structure = { edit_mask: "XXXX-AAA-NN", level_ends: [4, 8, 11], level_names: ["Site", "Zone", "Poste"] } as CodeStructure;
const node = (key: string, kind: StructureNode["kind"] = "equipment") => ({ key, kind, parent_key: key.includes("/") ? key.slice(0, key.lastIndexOf("/")) : null }) as StructureNode;

describe("suggestLocationCode", () => {
  it("prend le numéro suivant sous le poste supérieur", () => {
    expect(suggestLocationCode(structure, "MINE-BRO", ["MINE-BRO-01", "MINE-BRO-07", "MINE-CON-09"])).toBe("MINE-BRO-08");
    expect(suggestLocationCode(structure, "MINE-BRO", ["MINE-BRO-99"])).toBe("MINE-BRO-");
  });
  it("ne devine pas un niveau de lettres, ni sous le dernier niveau", () => {
    expect(suggestLocationCode(structure, "MINE", [])).toBe("MINE-");
    expect(suggestLocationCode(structure, "MINE-BRO-01", [])).toBe("");
  });
  it("sans structure : suite du parent, ou série de la société", () => {
    expect(suggestLocationCode(undefined, "SITE", ["SITE-01", "SITE-BRO"])).toBe("SITE-02");
    expect(suggestLocationCode(undefined, null, ["EMP-004"])).toBe("EMP-005");
  });
});

describe("visibleNodes", () => {
  const nodes = [node("a", "location"), node("a/b"), node("a/b/c", "item"), node("a/b/c/d", "item"), node("a/e")];
  const keys = (collapsed: string[], parts = true) => visibleNodes(nodes, new Set(collapsed), parts).map((r) => r.node.key);
  it("cache tout ce qui est sous une ligne repliée", () => expect(keys(["a/b"])).toEqual(["a", "a/b", "a/e"]));
  it("sans les pièces, un équipement qui n'a que des pièces ne se déplie plus", () => {
    expect(keys([], false)).toEqual(["a", "a/b", "a/e"]);
    expect(visibleNodes(nodes, new Set(), false)[1].hasChildren).toBe(false);
  });
});
