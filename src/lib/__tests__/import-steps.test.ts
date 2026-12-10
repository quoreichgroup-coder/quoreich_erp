import { describe, expect, it } from "vitest";
import { importSteps, nextImportAction } from "../import-steps";

describe("étapes du dossier d'import", () => {
  it("marque les étapes passées, l'étape en cours et les suivantes", () => {
    expect(importSteps("arrived").map((s) => s.state)).toEqual(["done", "done", "current", "todo", "todo", "todo"]);
  });
  it("un dossier clos a toutes ses étapes faites et plus d'action", () => {
    expect(importSteps("closed").every((s) => s.state === "done")).toBe(true);
    expect(nextImportAction("closed")).toBeNull();
  });
  it("un statut inconnu n'invente pas d'avancement", () => {
    expect(importSteps("autre").every((s) => s.state === "todo")).toBe(true);
    expect(nextImportAction("autre")).toBeNull();
  });
  it("donne l'action attendue", () => {
    expect(nextImportAction("cleared")).toMatch(/Réceptionner le dossier/);
  });
});
