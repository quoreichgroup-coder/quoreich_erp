#!/usr/bin/env node
// Version Flyway (V<n>) correspondant au registre du nuage : le nuage note des noms de fichiers, le site des numéros.
// Entrée : noms de fichiers appliqués, un par ligne. Sortie : V<n>, ou échec si une migration intermédiaire manque.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
const racine = resolve(import.meta.dirname, "../..");
const flyway = readdirSync(resolve(racine, "services/api/src/main/resources/db/migration"))
  .map((n) => Number(/^V(\d+)__.+\.sql$/.exec(n)?.[1] ?? 0)).filter((v) => v >= 16).sort((a, b) => a - b);
const nuage = readdirSync(resolve(racine, "supabase/migrations")).filter((n) => n.endsWith(".sql") && n.slice(0, 14) >= "20261112000000").sort();
if (flyway.length !== nuage.length) { console.error("Migrations non appariées : lancer npm run db:check-twins."); process.exit(1); }
const appliquees = new Set(readFileSync(0, "utf8").split(/\r?\n/).filter(Boolean));
const inconnues = [...appliquees].filter((n) => !nuage.includes(n));
if (inconnues.length) { console.error(`Migrations du nuage absentes de ce dépôt : ${inconnues.join(", ")}`); process.exit(1); }
const dernier = nuage.reduce((m, n, i) => (appliquees.has(n) ? i : m), -1);
const manquantes = nuage.slice(0, dernier + 1).filter((n) => !appliquees.has(n));
if (dernier < 0 || manquantes.length) { console.error(`Migrations manquantes au nuage : ${manquantes.join(", ") || "toutes"}`); process.exit(1); }
console.log(`V${flyway[dernier]}`);
