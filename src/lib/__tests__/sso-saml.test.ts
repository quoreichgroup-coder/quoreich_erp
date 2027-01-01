import { createVerify, X509Certificate } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { DOMParser } from "@xmldom/xmldom";
import { beforeAll, describe, expect, it } from "vitest";
import { SignedXml } from "xml-crypto";
import { Refused } from "../../../supabase/functions/sso/oidc";
import { readAnswer, readMetadata, samlUrl, type Trust } from "../../../supabase/functions/sso/saml";
import { samlLib } from "../../../supabase/functions/sso/xml";
import fixtures from "../../../services/api/src/test/resources/fixtures/saml-cases.json";

/** Mêmes cas que SamlProviderTest (API sur site) : les deux jumelles décident pareil. */
type Case = { name: string; sign: string | null; key?: string; algorithm?: string; id_attribute?: string; before?: string[][]; after?: string[][]; expect: string; id?: string; request?: string | null };
const lib = samlLib(DOMParser as never, SignedXml as never, X509Certificate as never, createVerify as never);
const keys: Record<string, { key: string; certificate: string }> = {};
const der = (pem: string) => pem.replace(/-----[^-]+-----|\s+/g, "");
const replace = (text: string, [from, to]: string[]) => { if (!text.includes(from)) throw new Error(`absent : ${from}`); return text.split(from).join(to); };
const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const fill = (text: string) => Object.entries({ MANY: "<c/>".repeat(6000), DEEP: "<c>".repeat(60) + "</c>".repeat(60), NOW: at(0), SOON: at(5), PAST: at(-10), LATER: at(30), ACS: fixtures.acs, ISSUER: fixtures.issuer, ENTITY: fixtures.entity }).reduce((t, [k, v]) => t.split(`{${k}}`).join(v), text);

beforeAll(() => {
  const folder = mkdtempSync(join(tmpdir(), "saml-"));
  for (const name of ["good", "other"]) {
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "30", "-subj", "/CN=idp", "-keyout", join(folder, `${name}.key`), "-out", join(folder, `${name}.pem`)], { stdio: "ignore" });
    keys[name] = { key: readFileSync(join(folder, `${name}.key`), "utf8"), certificate: readFileSync(join(folder, `${name}.pem`), "utf8") };
  }
});

function sign(xml: string, element: string, key: string, sha1: boolean): string {
  const s = new SignedXml({
    privateKey: keys[key].key, publicCert: keys[key].certificate, canonicalizationAlgorithm: "http://www.w3.org/2001/10/xml-exc-c14n#",
    signatureAlgorithm: sha1 ? "http://www.w3.org/2000/09/xmldsig#rsa-sha1" : "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
  });
  s.addReference({
    xpath: `//*[local-name(.)='${element}']`, transforms: ["http://www.w3.org/2000/09/xmldsig#enveloped-signature", "http://www.w3.org/2001/10/xml-exc-c14n#"],
    digestAlgorithm: sha1 ? "http://www.w3.org/2000/09/xmldsig#sha1" : "http://www.w3.org/2001/04/xmlenc#sha256",
  });
  s.computeSignature(xml, { location: { reference: `//*[local-name(.)='${element}']/*[local-name(.)='Issuer']`, action: "after" } });
  return s.getSignedXml();
}
function forged(xml: string, change: string[]): string {
  const assertion = /<saml:Assertion.*<\/saml:Assertion>/s.exec(xml)?.[0] ?? "", signature = /<Signature.*<\/Signature>/s.exec(assertion)?.[0] ?? "";
  const evil = (id: string, inside = "") => assertion.replace(signature, inside).replace('ID="_a1"', `ID="${id}"`).replace("perso-42", "perso-1");
  const values: Record<string, string> = { "{ASSERTION}": assertion, "{EVIL}": evil("_mal"), "{EVIL_SIGNED}": evil("_mal", signature.replace("</Signature>", `<Object>${assertion}</Object></Signature>`)), "{EVIL_SAME_ID}": evil("_a1", signature.replace("</Signature>", `<Object>${assertion}</Object></Signature>`)) };
  return replace(xml, change.map(c => Object.entries(values).reduce((t, [k, v]) => t.split(k).join(v), c)));
}

describe("réponse SAML (nuage, mêmes cas que l'API)", () => {
  it.each(fixtures.cases as Case[])("$name", c => {
    let xml = fill((c.before ?? []).reduce(replace, fixtures.template));
    if (c.sign) xml = sign(xml, c.sign, c.key ?? "good", c.algorithm === "sha1");
    for (const change of c.after ?? []) xml = forged(xml, change);
    const trust: Trust = { issuer: fixtures.issuer, sso_url: "https://idp.exemple.invalid/redirect", certificates: [der(keys.good.certificate)], id_attribute: c.id_attribute ?? null };
    const read = () => readAnswer(lib, trust, fixtures.entity, fixtures.acs, Buffer.from(xml).toString("base64"));
    if (c.expect === "ok") {
      expect(read()).toMatchObject({ request: c.request === undefined ? "_d1" : c.request, assertion: "_a1", person: { externalId: c.id ?? "perso-42", email: "awa@exemple.invalid", name: "Awa Exemple", creatable: true } });
    } else {
      let reason: string | undefined;
      try { read(); } catch (e) { reason = (e as Refused).reason; }
      expect(reason).toBe(c.expect);
    }
  });
});

describe("réglage SAML", () => {
  it("lit les métadonnées du fournisseur", () => {
    const m = readMetadata(lib, fixtures.metadata.replace("{CERTIFICATE}", der(keys.good.certificate)));
    expect(m).toMatchObject({ issuer: fixtures.issuer, sso_url: "https://idp.exemple.invalid/redirect", certificates: [der(keys.good.certificate)] });
    expect(new Date(m.certificates_until).getTime()).toBeGreaterThan(Date.now());
    expect(() => readMetadata(lib, fixtures.metadata.replace("{CERTIFICATE}", der(keys.good.certificate)), Date.now() + 40 * 86_400_000)).toThrow("expiré");
  });
  it.each(fixtures.bad_metadata)("refuse : $name", b => {
    expect(() => readMetadata(lib, replace(fixtures.metadata, b.replace).replace("{CERTIFICATE}", der(keys.good.certificate)))).toThrow(b.message);
  });
  it("demande : adresse du fournisseur gardée, identifiant permanent exigé, personne redemandée pour un rattachement", async () => {
    const t: Trust = { issuer: "x", sso_url: "https://idp.exemple.invalid/sso?a=1", certificates: [], id_attribute: null };
    const request = (url: string) => inflateRawSync(Buffer.from(new URL(url).searchParams.get("SAMLRequest")!, "base64")).toString();
    const url = await samlUrl(t, fixtures.entity, fixtures.acs, "_d1", true);
    expect(new URL(url).searchParams.get("a")).toBe("1");
    expect(new URL(url).searchParams.get("RelayState")).toBe("_d1");
    expect(request(url)).toContain('ID="_d1"');
    expect(request(url)).toContain('ForceAuthn="true"');
    expect(request(url)).toContain("nameid-format:persistent");
    expect(request(url)).toContain(`AssertionConsumerServiceURL="${fixtures.acs}"`);
    const other = request(await samlUrl({ ...t, id_attribute: "uid" }, fixtures.entity, fixtures.acs, "_d1", false));
    expect(other).not.toMatch(/ForceAuthn|NameIDPolicy/);
  });
});
