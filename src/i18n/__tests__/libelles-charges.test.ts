import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { describe, expect, it } from "vitest";
import { BOOT_NAMESPACES, NAMESPACES } from "@/i18n";

/*
 * Un composant qui appelle `tr("gl:…")` sans que personne ait chargé « gl » affiche la clé technique à l'écran
 * (« opening_concordance.concordante »). Le défaut ne se voit pas dans les tests d'écran, qui chargent tout : on
 * remonte donc les imports, du composant à la page, et un `useTranslation("gl")` doit se trouver sur chaque chemin.
 */
const RACINE = join(process.cwd(), "src");
const fichiers = new Map<string, string>();
const lire = (dossier: string) => {
  for (const e of readdirSync(dossier, { withFileTypes: true })) {
    const chemin = join(dossier, e.name);
    if (e.isDirectory()) { if (e.name !== "__tests__") lire(chemin); }
    else if (/\.tsx?$/.test(e.name)) fichiers.set(chemin.replace(/\\/g, "/"), readFileSync(chemin, "utf8"));
  }
};
if (existsSync(RACINE)) lire(RACINE);
const racine = RACINE.replace(/\\/g, "/");

const cible = (depuis: string, nom: string) => {
  const base = nom.startsWith("@/") ? `${racine}/${nom.slice(2)}` : posix.join(dirname(depuis), nom);
  return [".tsx", ".ts", "/index.tsx", "/index.ts"].map((s) => base + s).find((f) => fichiers.has(f));
};
const importeurs = new Map<string, Set<string>>();
const charges = new Map<string, Set<string>>();
for (const [f, texte] of fichiers) {
  for (const m of texte.matchAll(/(?:from|import\()\s*"([@.][^"]+)"/g)) {
    const c = cible(f, m[1]);
    if (c) (importeurs.get(c) ?? importeurs.set(c, new Set()).get(c)!).add(f);
  }
  charges.set(f, new Set([...texte.matchAll(/useTranslation\(([^)]*)\)/g)].flatMap((m) => [...m[1].matchAll(/"(\w+)"/g)].map((x) => x[1]))));
}

describe("libellés chargés avant d'être affichés", () => {
  it("chaque page charge les libellés de tous ses composants", () => {
    const manques = new Set<string>();
    const tardifs = NAMESPACES.filter((n) => !(BOOT_NAMESPACES as readonly string[]).includes(n));
    for (const [f, texte] of fichiers) {
      if (!f.endsWith(".tsx")) continue;
      for (const ns of tardifs.filter((n) => new RegExp(`\\btr\\([\`"]${n}:`).test(texte))) {
        const vus = new Set<string>();
        const pile = [f];
        while (pile.length) {
          const x = pile.pop()!;
          if (vus.has(x) || charges.get(x)!.has(ns)) continue;
          vus.add(x);
          if (x.startsWith(`${racine}/pages/`)) manques.add(`${x.slice(racine.length + 7)} : ${ns} (${f.slice(racine.length + 1)})`);
          else pile.push(...(importeurs.get(x) ?? []));
        }
      }
    }
    expect([...manques].sort()).toEqual([]);
  });
});
