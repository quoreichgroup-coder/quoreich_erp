// Essai de la messagerie avant de l'enregistrer : connexion, chiffrement, compte, et un message d'essai. Mêmes règles que SmtpMailer.java :
// 465 = chiffré dès la connexion, sinon STARTTLS exigé sauf QERP_SMTP_STARTTLS=false.
import net from "node:net";
import tls from "node:tls";
const { QERP_SMTP_HOST: host, QERP_SMTP_PORT, QERP_SMTP_USERNAME: user, QERP_SMTP_PASSWORD: password, QERP_SMTP_FROM: from, QERP_SMTP_STARTTLS, DESTINATAIRE: to, QERP_ADRESSE: site } = process.env;
const port = Number(QERP_SMTP_PORT), b64 = (s) => Buffer.from(s, "utf8").toString("base64");
const refuse = (m) => { console.error(`REFUS : ${m}`); process.exit(1); };
for (const a of [from, to]) if (!/^[^\s<>@]+@[^\s<>@]+$/.test(a)) refuse(`adresse invalide : ${a}`);
setTimeout(() => refuse(`${host}:${port} ne répond pas. Vérifier le nom, le port et le pare-feu.`), 20_000).unref();
const open = (o, secure) => new Promise((done, fail) => { const s = secure ? tls.connect({ ...o, servername: host }, () => done(s)) : net.connect(o, () => done(s)); s.once("error", fail); });
let socket, buffer = "", waiting;
const listen = () => { buffer = ""; socket.on("data", (d) => { buffer += d; const m = /^(\d{3}) .*\r\n$/m.exec(buffer); if (m && waiting) { const w = waiting, t = buffer; buffer = ""; waiting = null; w([Number(m[1]), t]); } }); socket.on("error", (e) => refuse(e.message)); };
const reply = () => new Promise((r) => { waiting = r; });
const say = async (line, ok, problem) => { const r = reply(); socket.write(`${line}\r\n`); const [code, text] = await r; if (!ok.includes(code)) refuse(`${problem} (${text.trim().split("\r\n").pop()})`); return text; };
try { socket = await open({ host, port }, port === 465); } catch (e) { refuse(`${host}:${port} : ${e.code ?? e.message}`); }
let first = reply(), offer; listen(); if ((await first)[0] !== 220) refuse("ce serveur n'est pas une messagerie");
offer = await say("EHLO qerp", [250], "serveur non reconnu");
if (port !== 465 && QERP_SMTP_STARTTLS !== "false") {
  await say("STARTTLS", [220], "le serveur ne propose pas le chiffrement STARTTLS ; essayer le port 465");
  socket.removeAllListeners("data");
  try { socket = await open({ socket }, true); } catch (e) { refuse(`certificat du serveur refusé : ${e.code ?? e.message}`); }
  listen(); offer = await say("EHLO qerp", [250], "serveur non reconnu");
}
if (user) {
  const wrong = "compte ou mot de passe refusé. Gmail et Microsoft 365 demandent un mot de passe d'application, ou que l'envoi SMTP soit autorisé pour ce compte";
  // Microsoft 365 n'admet que LOGIN.
  if (/^250[- ]AUTH .*\bPLAIN\b/im.test(offer)) await say(`AUTH PLAIN ${b64(`\0${user}\0${password}`)}`, [235], wrong);
  else { await say("AUTH LOGIN", [334], "ce serveur n'accepte pas de mot de passe"); await say(b64(user), [334], wrong); await say(b64(password), [235], wrong); }
}
await say(`MAIL FROM:<${from}>`, [250], "expéditeur refusé"); await say(`RCPT TO:<${to}>`, [250, 251], "destinataire refusé"); await say("DATA", [354], "envoi refusé");
await say([`From: QERP <${from}>`, `To: <${to}>`, `Subject: =?utf-8?B?${b64("QERP : la messagerie fonctionne")}?=`, `Date: ${new Date().toUTCString()}`, `Message-ID: <${Date.now()}@${site}>`, "MIME-Version: 1.0",
  "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: base64", "", b64(`Ce message confirme que QERP (https://${site}) peut envoyer des courriels.\n`), "."].join("\r\n"), [250], "message refusé");
socket.write("QUIT\r\n"); socket.end(); console.log(`  ok  message d'essai envoyé à ${to}`);
