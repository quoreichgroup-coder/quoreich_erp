// Montée en charge de l'API sur site : utilisateurs simultanés par paliers, lectures et écritures mêlées.
//   node scripts/volume/montee-en-charge.mjs --api http://localhost:8198 --acces <fichier> [--paliers 1,5,10,25,50] [--duree 10] [--pause 0] [--modules tous]
// Le fichier d'accès contient des lignes CLE=valeur : une adresse et un mot de passe (E2E_EMAIL, E2E_PASSWORD).
// Écrit de vraies écritures : refusé hors du poste local et hors d'une société dont le nom commence par « E2E ».
import fs from "node:fs";

const arg = (nom, defaut) => { const i = process.argv.indexOf(`--${nom}`); return i < 0 ? defaut : process.argv[i + 1]; };
const api = arg("api", "http://localhost:8198").replace(/\/+$/, "");
const paliers = arg("paliers", "1,5,10,25,50").split(",").map(Number);
const duree = Number(arg("duree", "10")) * 1000;
const pause = Number(arg("pause", "0"));
const partEcritures = Number(arg("ecritures", "0.15"));
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(api)) throw new Error(`Adresse refusée (poste local seulement) : ${api}`);

const acces = Object.fromEntries(fs.readFileSync(arg("acces"), "utf8").split(/\r?\n/).filter((l) => l.includes("="))
  .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]));
const connexion = await fetch(`${api}/auth/v1/token?grant_type=password`, { method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ email: acces.E2E_EMAIL, password: acces.E2E_PASSWORD }) });
if (!connexion.ok) throw new Error(`Connexion refusée : ${connexion.status}`);
const jeton = (await connexion.json()).access_token;

async function appel(chemin, corps) {
  const t = performance.now();
  try {
    const r = await fetch(api + chemin, { method: corps ? "POST" : "GET", signal: AbortSignal.timeout(60_000),
      headers: { authorization: `Bearer ${jeton}`, ...(corps ? { "content-type": "application/json" } : {}) }, body: corps ? JSON.stringify(corps) : undefined });
    const texte = await r.text();
    return { ok: r.ok, statut: r.status, ms: performance.now() - t, texte };
  } catch (e) { return { ok: false, statut: e.name, ms: performance.now() - t, texte: String(e.message) }; }
}
const lire = async (chemin) => { const r = await appel(chemin); if (!r.ok) throw new Error(`${chemin} : ${r.statut} ${r.texte.slice(0, 200)}`); return JSON.parse(r.texte); };

const nom = (await lire("/api/v1/me"))?.tenant?.name ?? "";
if (!nom.startsWith("E2E")) throw new Error(`Société refusée : « ${nom} » n'est pas une société de test (E2E…)`);
const comptes = (await lire("/api/v1/gl/accounts?activeOnly=true")).filter((c) => !c.is_header && c.posting_mode === "manual");
const charge = comptes.find((c) => /^6(05|1|2)/.test(c.code)) ?? comptes.find((c) => c.code.startsWith("6"));
const banque = comptes.find((c) => /^5(21|7)/.test(c.code)) ?? comptes.find((c) => c.code.startsWith("4"));
const jour = arg("jour", new Date().toISOString().slice(0, 10));
const an = jour.slice(0, 4), mois = jour.slice(0, 7);

const LECTURES = [
  ["droits", "/api/v1/authorizations/me"], ["plan comptable", "/api/v1/gl/accounts?activeOnly=true"],
  ["écritures récentes", "/api/v1/gl/journal-entries?limit=1000"], ["résumé des écritures", "/api/v1/gl/journal-entries/summary"],
  ["balance", `/api/v1/gl/balance?from=${an}-01-01&to=${an}-12-31`],
  ["grand livre d'un compte", `/api/v1/gl/general-ledger?from=${mois}-01&to=${jour}&accountId=${banque.id}`],
  ["bilan", `/api/v1/gl/financial-statement?layout=BILAN_SYSCOHADA&from=${an}-01-01&to=${an}-12-31`],
  ["comptes de trésorerie", "/api/v1/treasury/accounts"], ["clients", "/api/v1/customers"], ["factures clients", "/api/v1/ar/invoices"],
  ["tableau de bord", "/api/v1/pilotage/dashboard"],
];
// --modules tous : lectures des autres modules. Une action (Maintenance, Production, Arrêts) est une lecture envoyée en POST.
if (arg("modules", "") === "tous") {
  const societe = (await lire("/api/v1/me")).tenant.id;
  LECTURES.push(["articles", "/api/v1/inventory/items"], ["mouvements de stock", "/api/v1/inventory/movements"],
    ["réapprovisionnement", "/api/v1/procurement/stock-projection"], ["commandes d'achat", "/api/v1/procurement/purchase-orders"],
    ["réceptions", "/api/v1/procurement/goods-receipts"], ["fournisseurs", "/api/v1/ap/suppliers"], ["factures fournisseurs", "/api/v1/ap/invoices"],
    ["balance âgée fourn.", "/api/v1/ap/aging"], ["commandes clients", "/api/v1/sales/orders"], ["devis", "/api/v1/sales/quotations"],
    ["salariés", "/api/v1/hr/employees"], ["budgets", "/api/v1/budget/budgets"], ["projets", "/api/v1/projects"],
    ["ordres de maintenance", "/api/v1/maintenance/actions/maintenance", { _action: "read_orders", _data: { expected_tenant_id: societe } }],
    ["pilotage production", "/api/v1/production/orders/dashboard", { expected_tenant: societe }],
    ["rapport des arrêts", "/api/v1/downtime/report/summary", { expected_tenant: societe, from: `${mois}-01`, to: jour }]);
}
const run = Date.now().toString(36);
let numero = 0, acceptees = 0;
const ecrire = async () => {
  const n = ++numero, montant = 1000 + n;
  const r = await appel("/api/v1/gl/journal-entries", { entry_number: `CHARGE-${run}-${n}`, entry_date: jour, source: "manual", status: "posted",
    description: `Frais de déplacement n° ${n} (essai de charge)`, request_id: crypto.randomUUID(),
    lines: [{ account_id: charge.id, description: "Frais de déplacement", debit: montant, credit: 0 }, { account_id: banque.id, description: "Paiement", debit: 0, credit: montant }] });
  if (r.ok) acceptees++;
  return r;
};

const anomalies = async () => Object.fromEntries((await lire("/api/v1/gl/controls/integrity")).map((c) => [c.check_code ?? c.code, Number(c.issues ?? c.count ?? c.anomalies ?? 0)]));
const avant = await anomalies();
const centile = (t, p) => t[Math.min(t.length - 1, Math.ceil(t.length * p) - 1)] ?? 0;
const arrondi = (x) => Math.round(x);
console.log(`Société : ${nom} ; écritures au ${jour} (${charge.code} / ${banque.code}) ; ${duree / 1000} s par palier, pause ${pause} ms`);
let echecs = 0;
for (const utilisateurs of paliers) {
  const mesures = [], fin = performance.now() + duree, debut = performance.now();
  await Promise.all(Array.from({ length: utilisateurs }, async (_, u) => {
    for (let i = u; performance.now() < fin; i++) {
      const ecriture = Math.random() < partEcritures;
      const [libelle, chemin, corps] = ecriture ? ["saisie d'une écriture"] : LECTURES[i % LECTURES.length];
      const r = ecriture ? await ecrire() : await appel(chemin, corps);
      mesures.push({ libelle, ...r, texte: r.ok ? "" : r.texte.slice(0, 160) });
      if (pause) await new Promise((f) => setTimeout(f, pause * (0.5 + Math.random())));
    }
  }));
  const secondes = (performance.now() - debut) / 1000, t = mesures.map((m) => m.ms).sort((a, b) => a - b), ko = mesures.filter((m) => !m.ok);
  echecs += ko.length;
  console.log(`\n${utilisateurs} utilisateur(s) : ${mesures.length} appels, ${(mesures.length / secondes).toFixed(1)}/s, médiane ${arrondi(centile(t, 0.5))} ms, p95 ${arrondi(centile(t, 0.95))} ms, max ${arrondi(t.at(-1))} ms, ${ko.length} échec(s)`);
  for (const libelle of [...new Set(mesures.map((m) => m.libelle))].sort()) {
    const x = mesures.filter((m) => m.libelle === libelle).map((m) => m.ms).sort((a, b) => a - b);
    console.log(`   ${libelle.padEnd(26)} ${String(x.length).padStart(5)} appels  médiane ${String(arrondi(centile(x, 0.5))).padStart(5)} ms  p95 ${String(arrondi(centile(x, 0.95))).padStart(5)} ms`);
  }
  for (const [k, n] of Object.entries(Object.groupBy(ko, (m) => `${m.libelle} : ${m.statut} ${m.texte}`))) console.log(`   ÉCHEC ×${n.length} ${k}`);
}

// Cohérence après la charge : aucun contrôle d'intégrité ne doit compter plus d'anomalies qu'avant.
// (Les écritures de preparer-grand-livre.sql n'ont pas de vraie chaîne d'audit : AUDIT_CHAIN part donc d'un nombre élevé.)
console.log(`\nÉcritures demandées : ${numero}, acceptées : ${acceptees}`);
const apres = await anomalies();
const nouvelles = Object.keys(apres).filter((k) => apres[k] > (avant[k] ?? 0));
console.log(nouvelles.length ? `INTÉGRITÉ : nouvelles anomalies ${nouvelles.map((k) => `${k} ${avant[k] ?? 0} → ${apres[k]}`).join(", ")}` : `Intégrité : aucune nouvelle anomalie (${Object.keys(apres).length} contrôles)`);
process.exitCode = echecs || nouvelles.length ? 1 : 0;
