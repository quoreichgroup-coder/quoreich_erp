// Bibliothèques XML de la connexion SAML (V800), réglées au plus strict. À part, pour que les essais passent par les mêmes réglages que Deno.
import type { Lib, Xml } from "./saml.ts";

interface Parser { parseFromString(xml: string, type: string): { documentElement: unknown; doctype: unknown } | undefined }
interface Signature { loadSignature(node: never): void; getCanonSignedInfoXml(document: never): string; checkSignature(xml: string): boolean; getSignedReferences(): string[] }

/** Algorithmes admis par saml.ts, au nom près de node:crypto. */
const HASH = (algorithm: string) => algorithm.endsWith("sha512") ? "RSA-SHA512" : "RSA-SHA256";
type Verifier = { update(text: string): Verifier; verify(certificate: string, signature: string, encoding: "base64"): boolean };

export function samlLib(
  DOMParser: new (options: { errorHandler: (level: string, message: string) => void }) => Parser,
  SignedXml: new (options: { publicCert: string; getCertFromKeyInfo: () => null }) => Signature,
  X509Certificate: new (pem: string) => { validTo: string; publicKey: { asymmetricKeyType?: string; asymmetricKeyDetails?: { modulusLength?: number } } },
  createVerify: (algorithm: string) => Verifier,
): Lib {
  return {
    parse(xml) {
      // Aucune DTD : ni entité, ni fichier, ni adresse lus à la demande d'une réponse.
      if (/<!DOCTYPE/i.test(xml)) throw new Error("DTD refusée");
      const document = new DOMParser({ errorHandler: (level, message) => { throw new Error(`${level} ${message}`); } }).parseFromString(xml, "text/xml");
      if (!document?.documentElement || document.doctype) throw new Error("document vide");
      return document.documentElement as Xml;
    },
    verified(xml, signature, certificate) {
      try {
        const s = new SignedXml({ publicCert: certificate, getCertFromKeyInfo: () => null });
        s.loadSignature(signature as never);
        // La signature d'abord, sur son seul petit en-tête : la bibliothèque condense tout le document avant de la vérifier.
        const part = (name: string, within: Xml) => { let n = within.firstChild as Xml | null; while (n && n.localName !== name) n = n.nextSibling as Xml | null; return n!; };
        const algorithm = part("SignatureMethod", part("SignedInfo", signature)).getAttribute("Algorithm") ?? "";
        const info = s.getCanonSignedInfoXml((signature as unknown as { ownerDocument: never }).ownerDocument);
        if (!createVerify(HASH(algorithm)).update(info).verify(certificate, (part("SignatureValue", signature).textContent ?? "").replace(/\s+/g, ""), "base64")) return null;
        const content = s.checkSignature(xml) ? s.getSignedReferences() : [];
        return content.length === 1 ? content[0] : null;
      } catch { return null; }
    },
    certificate(pem) {
      const c = new X509Certificate(pem);
      return { until: new Date(c.validTo), bits: c.publicKey.asymmetricKeyType === "rsa" ? c.publicKey.asymmetricKeyDetails?.modulusLength ?? 0 : 0 };
    },
  };
}
