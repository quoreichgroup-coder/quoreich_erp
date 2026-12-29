import { describe, expect, it } from "vitest";
import { fromTemplate, headline, isBlank, moveItem, notesModule, noteText } from "@/lib/smart-notes";

const mine = [{ capability: "smart_notes", module: "Procurement" }, { capability: "smart_notes", module: "GL" }, { capability: "autre", module: "Inventory" }];

describe("Smart Notes : règles", () => {
  it("n'ouvre les notes que dans un module où elles sont en service, jamais dans l'administration", () => {
    expect(notesModule("/journal/transactions?tab=x", mine)).toBe("GL");
    expect(notesModule("/suppliers", mine)).toBe("Procurement"); // page partagée AP / Achats
    expect(notesModule("/inventory", mine)).toBeUndefined();
    expect(notesModule("/settings?tab=fiscal", mine)).toBeUndefined();
    expect(notesModule("/admin/import", mine)).toBeUndefined();
    expect(notesModule("/", mine)).toBeUndefined();
    expect(notesModule("/journal", undefined)).toBeUndefined();
  });

  it("titre de liste, note vide, texte copié et ordre des lignes", () => {
    const d = { title: " ", body: "Première\nSeconde", checklist: [{ text: "a", done: true }, { text: "b", done: false }], pinned: false };
    expect(headline(d)).toBe("Première");
    expect(isBlank({ ...d, body: " ", checklist: [{ text: " ", done: true }] })).toBe(true);
    expect(noteText(d)).toBe("Première\nSeconde\n\n[x] a\n[ ] b");
    expect(moveItem(d.checklist, 1, 0).map((i) => i.text)).toEqual(["b", "a"]);
    expect(moveItem(d.checklist, 0, -1)).toBe(d.checklist);
  });

  it("modèle : une ligne à cocher par ligne, aucune cochée ; un modèle sans liste reste sans liste", () => {
    expect(fromTemplate("Appel", "Objet :", "Rappeler\nClasser").checklist).toEqual([{ text: "Rappeler", done: false }, { text: "Classer", done: false }]);
    expect(fromTemplate("Appel", "Objet :", "").checklist).toEqual([]);
  });
});
