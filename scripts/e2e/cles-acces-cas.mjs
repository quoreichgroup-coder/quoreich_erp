// Fabrique les cas communs aux deux vérifications des clés d'accès (Java et fonction du nuage) : un faux appareil signe, bien ou mal.
//   node scripts/e2e/cles-acces-cas.mjs > services/api/src/test/resources/fixtures/passkey-cases.json
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

const SITE = "https://erp.exemple.invalid";
const USER = "00000000-0000-4000-8000-0000000000aa";
const b64 = b => Buffer.from(b).toString("base64url");
const sha = b => createHash("sha256").update(b).digest();
const handle = id => Buffer.from(id.replace(/-/g, ""), "hex");

/** CBOR, ce qu'il en faut ici : entiers, octets, textes, tables. */
function cbor(v) {
  const head = (type, n) => n < 24 ? Buffer.from([type << 5 | n]) : n < 256 ? Buffer.from([type << 5 | 24, n]) : Buffer.from([type << 5 | 25, n >> 8, n & 255]);
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}
const d = (jwk, k) => Buffer.from(jwk[k], "base64url");
function device(alg) {
  const pair = alg === -257 ? generateKeyPairSync("rsa", { modulusLength: 2048 }) : alg === -8 ? generateKeyPairSync("ed25519") : generateKeyPairSync("ec", { namedCurve: alg === -35 ? "P-384" : "P-256" });
  const jwk = pair.publicKey.export({ format: "jwk" });
  const cose = cbor(new Map(alg === -257 ? [[1, 3], [3, alg], [-1, d(jwk, "n")], [-2, d(jwk, "e")]]
    : alg === -8 ? [[1, 1], [3, alg], [-1, 6], [-2, d(jwk, "x")]] : [[1, 2], [3, alg], [-1, alg === -35 ? 2 : 1], [-2, d(jwk, "x")], [-3, d(jwk, "y")]]));
  return { id: randomBytes(32), cose, sign: m => sign(alg === -8 ? null : alg === -35 ? "sha384" : "sha256", m, pair.privateKey) };
}
const UP = 1, UV = 4, BE = 8, BS = 16, AT = 64;
const client = (type, challenge, o = {}) => Buffer.from(JSON.stringify({ type, challenge, origin: o.origin ?? SITE, crossOrigin: o.crossOrigin ?? false }));
const data = (flags, count, o = {}, more = Buffer.alloc(0)) => {
  const n = Buffer.alloc(4); n.writeUInt32BE(count);
  return Buffer.concat([sha(o.rpId ?? "erp.exemple.invalid"), Buffer.from([flags]), n, more]);
};
const answer = (k, response) => ({ id: b64(k.id), rawId: b64(k.id), type: "public-key", clientExtensionResults: {}, response });

function registration(name, ok, o = {}) {
  const k = device(o.alg ?? -7), challenge = b64(randomBytes(32));
  const length = Buffer.alloc(2); length.writeUInt16BE(k.id.length);
  const auth = data((o.flags ?? UP | UV) | AT, 0, o, Buffer.concat([Buffer.alloc(16), length, k.id, k.cose]));
  return {
    name, ok, challenge, synced: ((o.flags ?? 0) & BE) !== 0,
    credential: answer(k, { clientDataJSON: b64(client(o.type ?? "webauthn.create", o.challenge ?? challenge, o)), attestationObject: b64(cbor(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", auth]]))), transports: ["internal"] }),
  };
}
function assertion(name, ok, o = {}) {
  const k = device(o.alg ?? -7), challenge = b64(randomBytes(32));
  const auth = data(o.flags ?? UP | UV, o.count ?? 0, o), c = client(o.type ?? "webauthn.get", o.challenge ?? challenge, o);
  const signature = (o.by ?? k).sign(Buffer.concat([auth, sha(c)]));
  const sent = o.tamper ? client("webauthn.get", challenge, { origin: SITE, crossOrigin: undefined }).toString().replace("}", ",\"x\":1}") : c;
  return {
    name, ok, challenge, count: o.count ?? 0,
    key: { credentialId: b64(k.id), publicKey: b64(k.cose), signCount: o.stored ?? 0, synced: o.synced ?? false, userId: USER },
    credential: answer(k, { clientDataJSON: b64(sent), authenticatorData: b64(auth), signature: b64(signature), ...(o.handle === null ? {} : { userHandle: b64(o.handle ?? handle(USER)) }) }),
  };
}
const other = b64(randomBytes(32));
console.log(JSON.stringify({
  site: SITE, user: USER,
  registrations: [
    registration("téléphone ou ordinateur (ES256)", true),
    registration("clé recopiée par un gestionnaire", true, { flags: UP | UV | BE | BS }),
    registration("Windows Hello (RS256)", true, { alg: -257 }),
    registration("clé de sécurité (EdDSA)", true, { alg: -8 }),
    registration("algorithme non demandé", false, { alg: -35 }),
    registration("personne non vérifiée", false, { flags: UP }),
    registration("sans présence", false, { flags: UV }),
    registration("autre demande", false, { challenge: other }),
    registration("autre site", false, { origin: "https://erp.exemple.invalid.pirate.test" }),
    registration("sous-domaine", false, { origin: "https://autre.erp.exemple.invalid" }),
    registration("autre domaine dans la réponse", false, { rpId: "pirate.test" }),
    registration("page affichée dans un autre site", false, { crossOrigin: true }),
    registration("réponse de connexion au lieu d'un ajout", false, { type: "webauthn.get" }),
  ],
  assertions: [
    assertion("téléphone ou ordinateur (ES256)", true),
    assertion("clé recopiée par un gestionnaire", true, { flags: UP | UV | BE | BS, synced: true }),
    assertion("Windows Hello (RS256)", true, { alg: -257 }),
    assertion("clé de sécurité (EdDSA)", true, { alg: -8 }),
    assertion("compteur qui avance", true, { count: 8, stored: 7 }),
    assertion("compteur qui n'avance pas", false, { count: 7, stored: 7 }),
    assertion("compteur remis à zéro", false, { count: 0, stored: 7 }),
    assertion("signée par une autre clé", false, { by: device(-7) }),
    assertion("réponse modifiée après signature", false, { tamper: true }),
    assertion("personne non vérifiée", false, { flags: UP }),
    assertion("sans présence", false, { flags: UV }),
    assertion("autre demande", false, { challenge: other }),
    assertion("autre site", false, { origin: "https://erp-exemple.test" }),
    assertion("site en HTTP", false, { origin: "http://erp.exemple.invalid" }),
    assertion("autre domaine dans la réponse", false, { rpId: "pirate.test" }),
    assertion("page affichée dans un autre site", false, { crossOrigin: true }),
    assertion("réponse d'ajout au lieu d'une connexion", false, { type: "webauthn.create" }),
    assertion("compte différent", false, { handle: handle("00000000-0000-4000-8000-0000000000bb") }),
    assertion("compte absent", false, { handle: null }),
    assertion("clé devenue recopiable", false, { flags: UP | UV | BE }),
  ],
}, null, 1));
