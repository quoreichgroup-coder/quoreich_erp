// Console du serveur : mot de passe ET application d'authentification, puis dépôt de demandes que l'agent (console.sh) contrôle et exécute.
// Aucun accès à Docker, aux réglages ni à la base : une faille ici ne donne que les actions prévues.
import { createServer } from "node:https";
import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import QRCode from "qrcode";

const PRIVE = process.env.PRIVE ?? "/prive", DEMANDES = process.env.DEMANDES ?? "/demandes", ETAT = process.env.ETAT ?? "/etat";
const PUBLIC = new URL("./public/", import.meta.url);
const COMPTE = `${PRIVE}/compte.json`, CODE = `${PRIVE}/code`, MINUTES = 30;
// Champs et fichiers admis par action ; les règles de contenu sont dans console.sh.
const ACTIONS = {
  installer: [["adresse", "essai"], ["certificat", "cle"]], certificat: [[], ["certificat", "cle"]],
  messagerie: [["serveur", "port", "compte", "motdepasse", "expediteur", "essai"], []],
  reglages: [["QERP_SAUVEGARDE_HEURE", "QERP_SAUVEGARDES", "QERP_FUSEAU", "QERP_IDENTITY_LDAP_HOSTS", "QERP_IDENTITY_KERBEROS_PRINCIPAL", "QERP_IDENTITY_SSO_ISSUERS",
    "QERP_AI_BASE_URL", "QERP_AI_API_KEY", "QERP_AI_MODEL", "QERP_API_MEMOIRE", "QERP_DB_SHARED_BUFFERS"], ["keytab", "autorite"]],
  demarrer: [[], []], arreter: [[], []], controler: [[], []], sauvegarder: [["motif"], []], restaurer: [["sauvegarde"], []], journaux: [["service"], []],
};
// Gestes qui coupent QERP ou remplacent ses données : un code de l'application est redemandé.
const SENSIBLES = new Set(["arreter", "restaurer"]);

const sha = (s) => createHash("sha256").update(s).digest();
const same = (a, b) => a.length === b.length && timingSafeEqual(a, b);
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const base32 = (b) => { let bits = "", out = ""; for (const x of b) bits += x.toString(2).padStart(8, "0"); for (let i = 0; i < bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5).padEnd(5, "0"), 2)]; return out; };
const totp = (secret, step) => { const c = Buffer.alloc(8); c.writeBigUInt64BE(BigInt(step)); const h = createHmac("sha1", secret).update(c).digest(), o = h[19] & 15; return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0"); };
/** Pas de temps du code, ou null. Un code ne sert qu'une fois. */
const stepOf = (secret, code, last) => { const now = Math.floor(Date.now() / 30_000); for (const s of [now, now - 1, now + 1]) if (s > last && same(Buffer.from(totp(secret, s)), Buffer.from(code))) return s; return null; };
const hash = (password, salt) => scryptSync(password, salt, 32, { N: 65536, r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
const account = () => existsSync(COMPTE) ? JSON.parse(readFileSync(COMPTE, "utf8")) : null;
const save = (a) => { writeFileSync(`${COMPTE}.tmp`, JSON.stringify(a), { mode: 0o600 }); renameSync(`${COMPTE}.tmp`, COMPTE); };

const ipOf = (req) => (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
const sessions = new Map(), failures = new Map();
let pending = null;
const blocked = (ip) => { const f = failures.get(ip); return f && f.n >= 5 && Date.now() < f.until; };
const failed = (ip) => { const f = failures.get(ip) ?? { n: 0 }; f.n++; f.until = Date.now() + 15 * 60_000; if (failures.size > 5000) failures.clear(); failures.set(ip, f); };
const sessionOf = (req) => { const t = /(?:^|; )__Host-console=([a-f0-9]{64})/.exec(req.headers.cookie ?? "")?.[1], k = t && sha(t).toString("hex"), s = k && sessions.get(k); if (!s) return null; if (Date.now() > s.end || s.ip !== ipOf(req)) { sessions.delete(k); return null; } return { k, s }; };
const openSession = (res, ip) => { const t = randomBytes(32).toString("hex"); sessions.set(sha(t).toString("hex"), { ip, end: Date.now() + MINUTES * 60_000 }); res.setHeader("Set-Cookie", `__Host-console=${t}; Path=/; Secure; HttpOnly; SameSite=Strict`); };

const HEADERS = { "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
  "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store", "Cross-Origin-Opener-Policy": "same-origin" };
const FILES = { "/": ["index.html", "text/html; charset=utf-8"], "/console.js": ["console.js", "text/javascript; charset=utf-8"], "/console.css": ["console.css", "text/css; charset=utf-8"],
  "/logo.png": ["qerp-logo-v1.png", "image/png"], "/icone.svg": ["qerp-favicon.svg", "image/svg+xml"], "/texte.woff2": ["montserrat-5.woff2", "font/woff2"], "/titre.woff2": ["playfair-display-4.woff2", "font/woff2"] };
const json = (res, status, body) => { res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" }); res.end(JSON.stringify(body)); };
const refuse = (res, status, message) => json(res, status, { erreur: message });
const body = (req) => new Promise((done, fail) => { let n = 0; const parts = []; req.on("data", (d) => { n += d.length; if (n > 700_000) { req.destroy(); fail(new Error("trop long")); } else parts.push(d); }); req.on("end", () => { try { const v = JSON.parse(Buffer.concat(parts)); v && typeof v === "object" ? done(v) : fail(new Error("json")); } catch (e) { fail(e); } }); req.on("error", fail); });
const text = (v, max = 2000) => typeof v === "string" && v.length <= max ? v : "";

function state() {
  const e = { installe: false, services: [], reglages: {}, fichiers: [], sauvegardes: [] };
  let raw = ""; try { raw = readFileSync(`${ETAT}/etat`, "utf8"); } catch { return e; }
  for (const line of raw.split("\n")) {
    const [k, ...v] = line.split("|");
    if (k === "installe") e.installe = v[0] === "oui"; else if (k === "service") e.services.push({ nom: v[0], etat: v[1], sante: v[2] });
    else if (k === "reglage") e.reglages[v[0]] = v.slice(1).join("|"); else if (k === "fichier") e.fichiers.push(v[0]);
    else if (k === "sauvegarde") e.sauvegardes.push({ date: v[0], nom: v[1] }); else if (k) e[k] = v.join("|");
  }
  e.agent = Date.now() / 1000 - Number(e.agent ?? 0) < 90;
  return e;
}

async function api(req, res, path, ip) {
  if (path === "/api/debut" && req.method === "GET") return json(res, 200, { compte: Boolean(account()), ouvert: Boolean(sessionOf(req)) });
  const open = sessionOf(req);
  if (req.method === "GET") {
    if (!open) return refuse(res, 401, "Session terminée.");
    if (path === "/api/etat") return json(res, 200, state());
    const id = /^\/api\/demande\/([0-9a-f]{32})$/.exec(path)?.[1];
    if (!id) return refuse(res, 404, "Introuvable.");
    open.s.end = Date.now() + MINUTES * 60_000;
    let journal = "", fin = null;
    try { fin = readFileSync(`${ETAT}/${id}.fin`, "utf8").trim(); } catch { /* en cours */ }
    try { journal = readFileSync(`${ETAT}/${id}.journal`, "utf8").slice(-60_000); } catch { /* pas commencé */ }
    return json(res, 200, { journal, fin });
  }
  // Seule cette page peut écrire : même origine exigée, en plus du cookie SameSite.
  if (req.method !== "POST" || req.headers.origin !== `https://${req.headers.host}` || !/^application\/json/.test(req.headers["content-type"] ?? "")) return refuse(res, 403, "Demande refusée.");
  const b = await body(req);
  if (path === "/api/sortir") { if (open) sessions.delete(open.k); res.setHeader("Set-Cookie", "__Host-console=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0"); return json(res, 200, {}); }
  if (["/api/premier", "/api/premier-code", "/api/entrer"].includes(path)) {
    if (blocked(ip)) return refuse(res, 429, "Trop d'essais. Attendre 15 minutes.");
    const a = account();
    if (path === "/api/premier") {
      if (a || !existsSync(CODE)) return refuse(res, 403, "La console a déjà un mot de passe.");
      if (!same(sha(text(b.code).replace(/[^a-z0-9]/gi, "").toUpperCase()), Buffer.from(readFileSync(CODE, "utf8").trim(), "hex"))) { failed(ip); return refuse(res, 403, "Code de première ouverture inconnu."); }
      const p = text(b.motdepasse, 200); if (p.length < 12) return refuse(res, 422, "Douze caractères au moins.");
      const secret = randomBytes(20), salt = randomBytes(16); pending = { secret, salt, key: hash(p, salt), jeton: randomBytes(16).toString("hex") };
      const s = base32(secret), uri = `otpauth://totp/QERP%20console?secret=${s}&issuer=QERP%20console`;
      return json(res, 200, { jeton: pending.jeton, secret: s, qr: `data:image/svg+xml;base64,${Buffer.from(await QRCode.toString(uri, { type: "svg", margin: 1 })).toString("base64")}` });
    }
    if (path === "/api/premier-code") {
      const step = pending && !a && text(b.jeton) === pending.jeton ? stepOf(pending.secret, text(b.code, 6), 0) : null;
      if (step === null) { failed(ip); return refuse(res, 403, "Code refusé. Vérifier l'heure du téléphone et celle du serveur."); }
      save({ salt: pending.salt.toString("hex"), key: pending.key.toString("hex"), secret: pending.secret.toString("hex"), last: step }); pending = null; rmSync(CODE, { force: true });
      openSession(res, ip); return json(res, 200, {});
    }
    if (!a) return refuse(res, 403, "Choisir d'abord un mot de passe.");
    const good = same(hash(text(b.motdepasse, 200), Buffer.from(a.salt, "hex")), Buffer.from(a.key, "hex")), step = stepOf(Buffer.from(a.secret, "hex"), text(b.code, 6), a.last);
    if (!good || step === null) { failed(ip); return refuse(res, 403, "Mot de passe ou code refusé."); }
    failures.delete(ip); save({ ...a, last: step }); openSession(res, ip); return json(res, 200, {});
  }
  if (path !== "/api/demande") return refuse(res, 404, "Introuvable.");
  if (!open) return refuse(res, 401, "Session terminée.");
  const allowed = Object.hasOwn(ACTIONS, text(b.action)) ? ACTIONS[b.action] : null; if (!allowed) return refuse(res, 422, "Action refusée.");
  if (SENSIBLES.has(b.action)) {
    if (blocked(ip)) return refuse(res, 429, "Trop d'essais. Attendre 15 minutes.");
    const a = account(), step = stepOf(Buffer.from(a.secret, "hex"), text(b.code, 6), a.last);
    if (step === null) { failed(ip); return refuse(res, 403, "Code refusé. Attendre le code suivant s'il vient de servir."); }
    save({ ...a, last: step });
  }
  const id = randomBytes(16).toString("hex"), dir = `${DEMANDES}/${id}`; mkdirSync(dir, { mode: 0o700 });
  const put = (n, v) => writeFileSync(`${dir}/${n}`, v, { mode: 0o600 });
  put("action", b.action); put("origine", ip);
  for (const n of allowed[0]) if (typeof b.champs?.[n] === "string") { if (/[\r\n\0]/.test(b.champs[n]) || b.champs[n].length > 2000) { rmSync(dir, { recursive: true }); return refuse(res, 422, "Valeur refusée."); } put(n, b.champs[n].trim()); }
  for (const n of allowed[1]) if (typeof b.fichiers?.[n] === "string") put(n, Buffer.from(b.fichiers[n], "base64").subarray(0, 200_001));
  put("pret", ""); return json(res, 202, { id });
}

const server = createServer({ key: readFileSync(`${ETAT}/tls.key`), cert: readFileSync(`${ETAT}/tls.crt`), minVersion: "TLSv1.2" }, async (req, res) => {
  const path = (req.url ?? "/").split("?")[0], ip = ipOf(req);
  for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
  try {
    if (path.startsWith("/api/")) return await api(req, res, path, ip);
    const f = req.method === "GET" && Object.hasOwn(FILES, path) ? FILES[path] : null;
    if (!f) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": f[1], "Content-Length": statSync(new URL(f[0], PUBLIC)).size }); res.end(readFileSync(new URL(f[0], PUBLIC)));
  } catch (e) { console.error(e.message); if (!res.headersSent) refuse(res, 400, "Demande illisible."); }
});
server.headersTimeout = 10_000; server.requestTimeout = 30_000; server.maxConnections = 200;
server.listen(Number(process.env.PORT ?? 8443), () => console.log("console prête"));
process.on("SIGTERM", () => process.exit(0));
