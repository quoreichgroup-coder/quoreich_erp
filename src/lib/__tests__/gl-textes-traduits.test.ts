import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/** Écrans du grand livre : aucun texte affiché n'est codé en dur, tout passe par les traductions (gl.json). */
const ECRANS = ["../components/GlApprovalQueue", "../components/GLAccountStatements", "../components/RecentTransactions", "JournalEntries", "GLTransactions", "GLMasterData", "ChartFrameworks", "GLReporting", "GLControl", "GLSettings"];
const ATTRIBUTS = new Set(["title", "label", "placeholder", "aria-label", "alt", "description"]);
const MOT = /[A-Za-zÀ-ÿ]{3,}/;

function textesEnDur(fichier: string): string[] {
  const source = ts.createSourceFile(fichier, readFileSync(resolve("src/pages", fichier), "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const trouves: string[] = [];
  const noter = (n: ts.Node, t: string) =>
    trouves.push(`${fichier}:${source.getLineAndCharacterOfPosition(n.getStart()).line + 1} « ${t.trim()} »`);
  const visiter = (n: ts.Node) => {
    if (ts.isJsxText(n) && MOT.test(n.text)) noter(n, n.text);
    if (ts.isJsxAttribute(n) && ATTRIBUTS.has(n.name.getText()) && n.initializer && ts.isStringLiteral(n.initializer) && MOT.test(n.initializer.text)) {
      noter(n, n.initializer.text);
    }
    ts.forEachChild(n, visiter);
  };
  visiter(source);
  return trouves;
}

describe("écrans du grand livre sans texte codé en dur", () => {
  it.each(ECRANS)("%s", (ecran) => expect(textesEnDur(`${ecran}.tsx`)).toEqual([]));
});
