#!/usr/bin/env node
// GL-WP24 (audit 48) : compare les droits et les gardes de la base du nuage à une base de référence construite par les
// migrations (même version). Les migrations sont jumelles, mais Supabase donne par défaut des droits à anon et
// authenticated sur tout objet créé : le nuage peut dériver sans qu'aucun fichier ne change. Le 20/12/2026 cette dérive
// a bloqué la création de toute société (garde GL posée sur seed_tenant_system_roles en nuage seulement).
//
//   QERP_REF_DB_URL=postgresql://…/qerp  SUPABASE_DB_URL=postgresql://…  node scripts/schema/comparer-droits-nuage.mjs [--tout]
//
// LECTURE SEULE. Sortie 0 = aucune dérive ; 1 = dérive (détail par catégorie) ; 2 = erreur de connexion ou de lecture.
// Différences admises, propres à la plateforme Supabase :
//   - droits de table donnés à anon quand la table a la RLS (ou que la vue est security_invoker) dans les deux bases et qu'aucune politique ne l'atteint
//     sans session (la ligne « politique-anon … SANS-SESSION » est, elle, toujours une dérive) ;
//   - les objets de la plateforme listés dans PLATEFORME, et la table de Flyway (référence seulement).
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const PLATEFORME = new Set(["fonction|public.rls_auto_enable()"]);
const REFERENCE_SEULEMENT = new Set(["table|flyway_schema_history"]);
const sql = join(dirname(fileURLToPath(import.meta.url)), "manifeste-droits.sql");

function lire(url, nom) {
  if (!url) { console.error(`Variable manquante pour la base ${nom}.`); process.exit(2); }
  try {
    const out = execFileSync("psql", [url, "-X", "-At", "-F", "|", "-v", "ON_ERROR_STOP=1", "-f", sql],
      { encoding: "utf8", env: { ...process.env, PGCLIENTENCODING: "UTF8" }, maxBuffer: 64 * 1024 * 1024 });
    const m = new Map();
    for (const l of out.replace(/\r/g, "").split("\n").filter(Boolean)) {
      const [genre, objet, ...reste] = l.split("|");
      m.set(`${genre}|${objet}`, new Set(reste.join("|").split(" ").filter(Boolean)));
    }
    return m;
  } catch (e) {
    console.error(`Lecture impossible de la base ${nom} : ${(e.stderr || e.message || "").toString().split("\n")[0]}`);
    process.exit(2);
  }
}

export function comparer(ref, nuage) {
  const derives = new Map();
  const noter = (cat, objet) => { if (!derives.has(cat)) derives.set(cat, []); derives.get(cat).push(objet); };
  for (const cle of new Set([...ref.keys(), ...nuage.keys()])) {
    const [genre, objet] = cle.split(/\|(.*)/s);
    if (PLATEFORME.has(cle) || REFERENCE_SEULEMENT.has(cle)) continue;
    const a = ref.get(cle), b = nuage.get(cle);
    if (!a) { noter(`${genre} présent au nuage seulement`, `${objet} [${[...b].join(" ")}]`); continue; }
    if (!b) { noter(`${genre} absent du nuage`, objet); continue; }
    for (const t of b) if (!a.has(t)) {
      // Droits de table pour anon : admis seulement sous RLS des deux côtés.
      const protegee = (x) => x.has("rls") || x.has("vue-invoker");
      if (genre === "table" && t.startsWith("anon:") && protegee(a) && protegee(b)) continue;
      noter(`${genre} : « ${t.replace(/=.*/, "=…")} » au nuage seulement`, objet);
    }
    for (const t of a) if (!b.has(t)) noter(`${genre} : « ${t.replace(/=.*/, "=…")} » absent du nuage`, objet);
  }
  for (const [cle, etat] of nuage) if (cle.startsWith("politique-anon|") && etat.has("SANS-SESSION")) {
    noter("politique atteignant anon sans session (au nuage)", cle.slice("politique-anon|".length));
  }
  return derives;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const ref = lire(process.env.QERP_REF_DB_URL, "de référence (QERP_REF_DB_URL)");
  const nuage = lire(process.env.SUPABASE_DB_URL, "du nuage (SUPABASE_DB_URL)");
  const derives = comparer(ref, nuage);
  if (derives.size === 0) {
    console.log(`Droits du nuage conformes à la référence (${nuage.size} objets comparés).`);
    process.exit(0);
  }
  let total = 0;
  for (const [cat, objets] of [...derives].sort((x, y) => y[1].length - x[1].length)) {
    total += objets.length;
    console.log(`\n${objets.length} × ${cat}`);
    const n = process.argv.includes("--tout") ? objets.length : 15;
    for (const o of objets.sort().slice(0, n)) console.log(`   ${o}`);
    if (objets.length > n) console.log(`   … et ${objets.length - n} autre(s) (--tout pour la liste complète)`);
  }
  console.log(`\nDÉRIVE : ${total} écart(s) entre le nuage et la référence.`);
  process.exit(1);
}
