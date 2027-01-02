// Essai de la console du serveur, comme un navigateur : première ouverture, refus attendus, puis installation de QERP. Arguments : code, adresse.
import https from "node:https";
import { createHmac } from "node:crypto";
const [code, adresse] = process.argv.slice(2), U = process.env.CONSOLE ?? "https://localhost:8443";
const non = (m) => { console.error(`  ÉCHEC  console : ${m}`); process.exit(1); };
let cookie = "";
// Certificat de la console : fait par elle-même, comme le verra l'administrateur.
const appel = (chemin, corps, entetes = {}) => new Promise((done, fail) => { const q = https.request(U + chemin, { method: corps ? "POST" : "GET", rejectUnauthorized: false, headers: { Cookie: cookie, Origin: U, "Content-Type": "application/json", ...entetes } },
  (r) => { let t = ""; r.on("data", (d) => { t += d; }); r.on("end", () => { const c = r.headers["set-cookie"]?.[0]; if (c) cookie = c.split(";")[0]; done({ s: r.statusCode, v: JSON.parse(t || "{}") }); }); }); q.on("error", fail); q.end(corps && JSON.stringify(corps)); });
const totp = (b32) => { const bits = [...b32].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join(""), m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const h = createHmac("sha1", Buffer.from(bits.match(/.{8}/g).map((x) => parseInt(x, 2)))).update(m).digest(); return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, "0"); };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
for (let n = 0; ; n++) { try { await appel("/api/debut"); break; } catch { if (n > 30) non("ne répond pas"); await pause(1000); } }
const motdepasse = "Sahel-vent-de-sable-2027", demande = { action: "installer", champs: { adresse, essai: "oui" } };
if ((await appel("/api/etat")).s !== 401 || (await appel("/api/demande", demande)).s !== 401) non("ouverte sans connexion");
if ((await appel("/api/premier", { code: "AAAA-AAAA-AAAA", motdepasse })).s !== 403) non("code faux accepté");
const p = await appel("/api/premier", { code, motdepasse }); if (p.s !== 200) non(p.v.erreur);
const e = await appel("/api/premier-code", { jeton: p.v.jeton, code: totp(p.v.secret) }); if (e.s !== 200) non(e.v.erreur);
if ((await appel("/api/premier", { code, motdepasse })).s !== 403) non("code de première ouverture réutilisable");
if ((await appel("/api/demande", demande, { Origin: "https://ailleurs.test" })).s !== 403) non("demande d'un autre site acceptée");
const suivre = async (d) => { const r = await appel("/api/demande", d); if (r.s !== 202) non(r.v.erreur); for (let n = 0; n < 900; n++) { await pause(1000); const s = (await appel(`/api/demande/${r.v.id}`)).v; if (s.fin != null) return s; } return non("demande sans réponse"); };
if ((await suivre({ action: "journaux", champs: { service: "api; id" } })).fin === "0") non("commande glissée dans une demande");
const i = await suivre(demande); if (i.fin !== "0") non(i.journal.slice(-1500));
await pause(1500); if (!(await appel("/api/etat")).v.installe) non("installation non vue");
