// Dialogue avec un fournisseur SAML 2.0 (V800) — jumeau de SamlProvider (API Java sur site). Sans dépendance, pour être essayé hors de Deno : la
// lecture XML, la signature et les certificats viennent de `lib`, fourni par index.ts (xmldom, xml-crypto, node:crypto).
//
// Une seule règle protège des réponses truquées (« signature wrapping ») : rien n'est lu dans le document reçu, mais dans le texte que la
// signature a vérifié, relu à part. La clé vient des réglages, jamais de la réponse.
import { Refused, type Person } from "./oidc.ts";

export const MAX_BYTES = 300_000;
/** Aucune vraie réponse n'approche ces nombres ; une fausse, énorme, coûterait cher avant d'être refusée. */
const MAX_ELEMENTS = 5_000, MAX_ATTRIBUTES = 20_000, MAX_DEPTH = 50;
const PROTOCOL = "urn:oasis:names:tc:SAML:2.0:protocol";
const ASSERTION = "urn:oasis:names:tc:SAML:2.0:assertion";
const METADATA = "urn:oasis:names:tc:SAML:2.0:metadata";
const DSIG = "http://www.w3.org/2000/09/xmldsig#";
const PERSISTENT = "urn:oasis:names:tc:SAML:2.0:nameid-format:persistent";
const C14N = "http://www.w3.org/2001/10/xml-exc-c14n#";
const TRANSFORMS = `${DSIG}enveloped-signature ${C14N}`;
/** Jamais SHA-1. */
const SIGNATURES = ["http://www.w3.org/2001/04/xmldsig-more#rsa-sha256", "http://www.w3.org/2001/04/xmldsig-more#rsa-sha512"];
const DIGESTS = ["http://www.w3.org/2001/04/xmlenc#sha256", "http://www.w3.org/2001/04/xmlenc#sha512"];
/** Horloges du fournisseur et de QERP un peu décalées. */
const SKEW = 120_000;
const EMAILS = ["http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress", "urn:oid:0.9.2342.19200300.100.1.3", "mail", "email", "emailAddress"];
const NAMES = ["http://schemas.microsoft.com/identity/claims/displayname", "urn:oid:2.16.840.1.113730.3.1.241", "displayName"];
const usable = (v: string | null): v is string => v !== null && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v);

/** Ce qu'il faut d'un élément XML, quelle que soit la bibliothèque. */
export interface Xml {
  nodeType: number; namespaceURI: string | null; localName: string | null; textContent: string | null; firstChild: unknown; nextSibling: unknown;
  attributes: { length: number };
  hasAttribute(name: string): boolean; getAttribute(name: string): string | null;
}
export interface Lib {
  /** Racine du document ; lève une erreur au moindre défaut. */
  parse: (xml: string) => Xml;
  /** Texte vérifié par la signature avec ce certificat (PEM) seulement, ou `null`. */
  verified: (xml: string, signature: Xml, certificate: string) => string | null;
  /** Certificat PEM : fin de validité, et taille de sa clé RSA (0 pour un autre type). */
  certificate: (pem: string) => { until: Date; bits: number };
}
/** Ce qui désigne le fournisseur et prouve ses réponses. `id_attribute` null : NameID permanent. */
export interface Trust { issuer: string; sso_url: string; certificates: string[]; id_attribute: string | null }
/** `request` null : réponse que personne n'a demandée. `until` : au-delà, elle ne vaudrait plus rien. `authenticated` : moment où la personne s'est identifiée. */
export interface Answer { request: string | null; assertion: string; until: Date; authenticated: Date; person: Person }

const pem = (certificate: string) => `-----BEGIN CERTIFICATE-----\n${certificate.match(/.{1,64}/g)?.join("\n")}\n-----END CERTIFICATE-----\n`;
const refused = (detail: string) => new Refused("refused", detail);
const is = (e: Xml, ns: string, name: string) => e.namespaceURI === ns && e.localName === name;
const elements = (e: Xml): Xml[] => { const r: Xml[] = []; for (let n = e.firstChild as Xml | null; n; n = n.nextSibling as Xml | null) if (n.nodeType === 1) r.push(n); return r; };
const children = (e: Xml, ns: string, name: string) => elements(e).filter(c => is(c, ns, name));
const all = (e: Xml): Xml[] => [e, ...elements(e).flatMap(all)];
const text = (e: Xml) => (e.textContent ?? "").trim();
const attribute = (e: Xml, name: string) => e.getAttribute(name) ?? "";
/** Le seul enfant de ce nom. */
function only(e: Xml, ns: string, name: string): Xml {
  const found = children(e, ns, name);
  if (found.length !== 1) throw refused(`${name} : un seul attendu`);
  return found[0];
}
function instant(e: Xml, name: string): number {
  const value = attribute(e, name);
  const t = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(t)) throw refused(`date ${name}`);
  return t;
}

// ─── Réglage ───

/** Lit les métadonnées collées par l'administrateur ; le message de l'erreur lui est destiné. */
export function readMetadata(lib: Lib, xml: string, now = Date.now()): { issuer: string; sso_url: string; certificates: string[]; certificates_until: string } {
  let root: Xml;
  try { root = lib.parse(xml.trim()); } catch { throw new Error("Ce texte n'est pas un fichier de métadonnées SAML"); }
  if (!is(root, METADATA, "EntityDescriptor")) throw new Error("Collez les métadonnées d'un seul fournisseur (EntityDescriptor)");
  const issuer = attribute(root, "entityID").trim(), idps = children(root, METADATA, "IDPSSODescriptor");
  if (!/^\S{1,1024}$/.test(issuer) || idps.length !== 1) throw new Error("Ces métadonnées ne décrivent pas un fournisseur d'identité");
  const service = children(idps[0], METADATA, "SingleSignOnService").find(s => attribute(s, "Binding") === "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect");
  const sso_url = service ? attribute(service, "Location").trim() : "";
  if (!/^https:\/\/[^\s#@]{3,990}$/.test(sso_url)) throw new Error("Le fournisseur doit accepter la demande par redirection (HTTP-Redirect), à une adresse https");
  const certificates = new Set<string>();
  let until = 0;
  for (const key of children(idps[0], METADATA, "KeyDescriptor").filter(k => attribute(k, "use") !== "encryption"))
    for (const c of all(key).filter(e => is(e, DSIG, "X509Certificate"))) {
      const der = text(c).replace(/\s+/g, "");
      let read: { until: Date; bits: number };
      try { read = lib.certificate(pem(der)); } catch { throw new Error("Certificat illisible dans ces métadonnées"); }
      if (read.bits < 2048) throw new Error("Le certificat de signature doit être RSA, de 2048 bits au moins");
      certificates.add(der);
      until = Math.max(until, read.until.getTime());
    }
  if (!certificates.size || certificates.size > 10) throw new Error("Aucun certificat de signature dans ces métadonnées");
  if (until < now) throw new Error("Le certificat de ces métadonnées a expiré : demandez-en de nouvelles à votre fournisseur");
  return { issuer, sso_url, certificates: [...certificates], certificates_until: new Date(until).toISOString() };
}

// ─── Demande ───

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
/** `again` : le fournisseur redemande qui est là, pour ne pas rattacher le compte de la personne d'avant. */
export async function samlUrl(t: Trust, entity: string, acs: string, id: string, again: boolean, now = new Date()): Promise<string> {
  const request = `<samlp:AuthnRequest xmlns:samlp="${PROTOCOL}" xmlns:saml="${ASSERTION}" ID="${id}" Version="2.0" IssueInstant="${now.toISOString().slice(0, 19)}Z" Destination="${escape(t.sso_url)}" AssertionConsumerServiceURL="${escape(acs)}" ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"${again ? ' ForceAuthn="true"' : ""}><saml:Issuer>${escape(entity)}</saml:Issuer>${t.id_attribute === null ? `<samlp:NameIDPolicy Format="${PERSISTENT}" AllowCreate="true"/>` : ""}</samlp:AuthnRequest>`;
  const deflated = new Uint8Array(await new Response(new Response(request).body!.pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
  return `${t.sso_url}${t.sso_url.includes("?") ? "&" : "?"}SAMLRequest=${encodeURIComponent(btoa(String.fromCharCode(...deflated)))}&RelayState=${id}`;
}

// ─── Réponse ───

/** Motifs : refused, encrypted, identifier. */
export function readAnswer(lib: Lib, t: Trust, entity: string, acs: string, response: string, now = Date.now()): Answer {
  try {
    if (response.length > MAX_BYTES * 1.5) throw refused("taille");
    const bytes = Uint8Array.from(atob(response.replace(/\s+/g, "")), c => c.charCodeAt(0));
    if (bytes.length > MAX_BYTES) throw refused("taille");
    const xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    let root = lib.parse(xml);
    if (!reasonable(root, 0, { elements: MAX_ELEMENTS, attributes: MAX_ATTRIBUTES })) throw refused("document démesuré");
    if (!is(root, PROTOCOL, "Response")) throw refused("ce n'est pas une réponse");
    checkStatus(root);
    const trusted = signed(lib, xml, root, t.certificates);
    if (trusted) root = trusted;
    const encrypted = children(root, ASSERTION, "EncryptedAssertion").length > 0;
    if (encrypted || children(root, ASSERTION, "Assertion").length !== 1) throw new Refused(encrypted ? "encrypted" : "refused", "une assertion attendue");
    if (root.hasAttribute("Destination") && attribute(root, "Destination") !== acs) throw refused("destination");
    if (children(root, ASSERTION, "Issuer").some(i => text(i) !== t.issuer)) throw refused("émetteur de la réponse");
    const assertion = trusted ? only(root, ASSERTION, "Assertion") : signed(lib, xml, only(root, ASSERTION, "Assertion"), t.certificates);
    if (!assertion) throw refused("réponse non signée");
    return readAssertion(t, assertion, entity, acs, now);
  } catch (e) {
    throw e instanceof Refused ? e : refused(`réponse illisible : ${e}`);
  }
}

function reasonable(e: Xml, depth: number, left: { elements: number; attributes: number }): boolean {
  left.attributes -= e.attributes.length;
  return depth <= MAX_DEPTH && --left.elements >= 0 && left.attributes >= 0 && elements(e).every(c => reasonable(c, depth + 1, left));
}

function checkStatus(root: Xml) {
  const code = children(root, PROTOCOL, "Status").flatMap(s => children(s, PROTOCOL, "StatusCode"));
  if (code.length !== 1 || attribute(code[0], "Value") !== "urn:oasis:names:tc:SAML:2.0:status:Success")
    throw refused(`état ${code.flatMap(all).map(c => attribute(c, "Value")).join(" ") || "absent"}`);
}

/** L'élément tel que signé, relu à part ; `null` s'il ne porte pas de signature. */
function signed(lib: Lib, xml: string, e: Xml, certificates: string[]): Xml | null {
  const signatures = children(e, DSIG, "Signature");
  if (!signatures.length) return null;
  if (signatures.length !== 1) throw refused("plusieurs signatures");
  const algorithm = (x: Xml) => attribute(x, "Algorithm");
  const id = attribute(e, "ID"), info = only(signatures[0], DSIG, "SignedInfo"), reference = only(info, DSIG, "Reference");
  let root = e as Xml & { ownerDocument?: { documentElement: Xml } };
  root = (root.ownerDocument?.documentElement ?? e) as typeof root;
  if (!id.trim() || all(root).filter(x => ["ID", "Id", "id", "xml:id"].some(n => attribute(x, n) === id)).length !== 1 || attribute(reference, "URI") !== `#${id}`
    || children(only(reference, DSIG, "Transforms"), DSIG, "Transform").map(algorithm).join(" ") !== TRANSFORMS
    || algorithm(only(info, DSIG, "CanonicalizationMethod")) !== C14N || !SIGNATURES.includes(algorithm(only(info, DSIG, "SignatureMethod")))
    || !DIGESTS.includes(algorithm(only(reference, DSIG, "DigestMethod"))) || children(signatures[0], DSIG, "Object").length) throw refused("signature d'une forme non admise");
  for (const certificate of certificates) {
    const content = lib.verified(xml, signatures[0], pem(certificate));
    if (content === null) continue;
    const read = lib.parse(content);
    if (!is(read, e.namespaceURI!, e.localName!) || attribute(read, "ID") !== id) throw refused("contenu signé inattendu");
    return read;
  }
  throw refused("signature : aucun certificat enregistré ne la vérifie");
}

function readAssertion(t: Trust, a: Xml, entity: string, acs: string, now: number): Answer {
  if (text(only(a, ASSERTION, "Issuer")) !== t.issuer) throw refused("émetteur");
  const conditions = only(a, ASSERTION, "Conditions");
  if (conditions.hasAttribute("NotBefore") && instant(conditions, "NotBefore") > now + SKEW) throw refused("pas encore valable");
  if (conditions.hasAttribute("NotOnOrAfter") && instant(conditions, "NotOnOrAfter") <= now - SKEW) throw refused("expirée");
  const audiences = children(conditions, ASSERTION, "AudienceRestriction");
  if (!audiences.length || !audiences.every(r => children(r, ASSERTION, "Audience").some(x => text(x) === entity))) throw refused("destinataire");
  const statements = children(a, ASSERTION, "AuthnStatement");
  if (!statements.length) throw refused("aucune connexion déclarée");
  if (statements.some(s => s.hasAttribute("SessionNotOnOrAfter") && instant(s, "SessionNotOnOrAfter") <= now - SKEW)) throw refused("session terminée");
  const subject = only(a, ASSERTION, "Subject");
  const confirmation = children(subject, ASSERTION, "SubjectConfirmation").filter(c => attribute(c, "Method") === "urn:oasis:names:tc:SAML:2.0:cm:bearer")
    .map(c => children(c, ASSERTION, "SubjectConfirmationData")).filter(d => d.length === 1).map(d => d[0])
    .find(d => attribute(d, "Recipient") === acs && !d.hasAttribute("NotBefore") && d.hasAttribute("NotOnOrAfter") && instant(d, "NotOnOrAfter") > now - SKEW);
  if (!confirmation) throw refused("réponse destinée à une autre adresse, ou expirée");
  return { request: attribute(confirmation, "InResponseTo").trim() || null, assertion: attribute(a, "ID"), until: new Date(instant(confirmation, "NotOnOrAfter") + SKEW), authenticated: new Date(Math.max(...statements.map(s => instant(s, "AuthnInstant")))), person: readSubject(t, a, subject) };
}

function readSubject(t: Trust, a: Xml, subject: Xml): Person {
  const attributes = new Map<string, string[]>();
  for (const x of children(a, ASSERTION, "AttributeStatement").flatMap(s => children(s, ASSERTION, "Attribute"))) {
    const name = attribute(x, "Name");
    attributes.set(name, [...attributes.get(name) ?? [], ...children(x, ASSERTION, "AttributeValue").map(text).filter(Boolean)]);
  }
  const first = (names: string[]) => names.map(n => attributes.get(n)?.[0]).find(Boolean) ?? null;
  const names = children(subject, ASSERTION, "NameID"), name = names.length === 1 ? names[0] : null;
  const values = t.id_attribute === null ? name && attribute(name, "Format") === PERSISTENT ? [text(name)] : [] : attributes.get(t.id_attribute) ?? [];
  const id = values.length === 1 ? values[0] : "";
  // Une adresse change et se réattribue : elle ne désigne pas durablement une personne.
  if (!id || id.length > 255 || usable(id)) throw new Refused("identifier", `identifiant permanent absent ; NameID ${name ? attribute(name, "Format") : "absent"}, attributs ${[...attributes.keys()].join(", ")}`);
  let email = first(EMAILS);
  if (email === null && name && usable(text(name))) email = text(name);
  return { externalId: id, email, name: first(NAMES), creatable: usable(email) };
}
