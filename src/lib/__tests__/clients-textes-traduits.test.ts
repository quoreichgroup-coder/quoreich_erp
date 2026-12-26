import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import fr from "@/i18n/locales/fr/receivables.json";
import en from "@/i18n/locales/en/receivables.json";

/**
 * Écrans Clients : aucun texte, devise ni format codé en dur. Presque tous leurs textes passent par des
 * expressions (messages, en-têtes en tableau, confirmations) : toute chaîne rédigée est donc contrôlée,
 * pas seulement le texte JSX.
 */
const ECRANS = ["ARSettings", "Customers", "ARTransactions"];
const MOT = /[A-Za-zÀ-ÿ]{3,}/;
/** Texte rédigé : une majuscule suivie de minuscules, un accent, ou plusieurs mots avec ponctuation de phrase. */
const REDIGE = /(^|[\s(«])[A-ZÀ-Þ][a-zà-ÿ]{2,}|[à-ÿ]|[A-Za-z] [?:]/;
/** Attributs techniques (classes, identifiants…) : jamais affichés. */
const TECHNIQUES = new Set(["className", "id", "htmlFor", "type", "variant", "size", "data-testid", "to", "href", "value", "role", "idPrefix", "mode", "step"]);

const lire = (ecran: string) => readFileSync(resolve("src/pages", `${ecran}.tsx`), "utf8");

function textesEnDur(nom: string, code: string): string[] {
  const source = ts.createSourceFile(`${nom}.tsx`, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const trouves: string[] = [];
  const noter = (n: ts.Node, t: string) => trouves.push(`${nom}:${source.getLineAndCharacterOfPosition(n.getStart()).line + 1} « ${t.trim()} »`);
  const visiter = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n)) return;
    if (ts.isJsxAttribute(n) && TECHNIQUES.has(n.name.getText())) return;
    if (ts.isJsxText(n) && MOT.test(n.text)) noter(n, n.text);
    if (ts.isJsxAttribute(n) && n.initializer && ts.isStringLiteral(n.initializer) && MOT.test(n.initializer.text)
      && ["title", "label", "placeholder", "aria-label", "alt", "description"].includes(n.name.getText())) noter(n, n.initializer.text);
    else if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n))
      && REDIGE.test(n.text)) noter(n, n.text);
    ts.forEachChild(n, visiter);
  };
  visiter(source);
  return trouves;
}

const valeur = (catalogue: object, cle: string) =>
  cle.split(".").reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], catalogue);

describe("écrans Clients sans texte codé en dur", () => {
  it.each(ECRANS)("%s : aucun texte", (ecran) => expect(textesEnDur(ecran, lire(ecran))).toEqual([]));

  it.each(ECRANS)("%s : ni devise ni locale fixes", (ecran) => expect(lire(ecran)).not.toMatch(/XOF|fr-FR|toLocale/));

  it.each(ECRANS)("%s : chaque clé existe en français et en anglais", (ecran) => {
    const cles = [...new Set([...lire(ecran).matchAll(/"receivables:([\w.]+)"/g)].map((m) => m[1]))];
    expect(cles.length).toBeGreaterThan(20);
    const absentes = cles.filter((c) => [fr, en].some((cat) => typeof valeur(cat, c) !== "string" && typeof valeur(cat, `${c}_other`) !== "string"));
    expect(absentes).toEqual([]);
  });

  it("le contrôle voit les textes placés dans des expressions", () => {
    const code = 'const x = <p title={a ? "Resume" : "b"}>{["Late Fee"].map(h => h)}{`Supprimer ${n} ?`}</p>;';
    expect(textesEnDur("Essai", code)).toHaveLength(3);
  });
});
