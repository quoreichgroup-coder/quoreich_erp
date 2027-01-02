import { readFileSync } from "node:fs";
import * as lib from "@simplewebauthn/server";
import { describe, expect, it } from "vitest";
import { authenticate, register, siteOf, type Stored, type WebAuthn } from "../../../supabase/functions/passkeys/passkey";
import cases from "../../../services/api/src/test/resources/fixtures/passkey-cases.json";

/** Fonction « passkeys » du nuage : mêmes cas que PasskeysTest (API Java). */
const webauthn = lib as WebAuthn;
const site = new URL(cases.site);

describe("clés d'accès", () => {
  it.each(cases.registrations.map(c => [c.name, c] as const))("ajout : %s", async (_, c) => {
    const added = await register(webauthn, site, c.challenge, c.credential);
    if (!c.ok) return expect(added).toBeNull();
    expect(added).toMatchObject({ credentialId: c.credential.id, signCount: 0, synced: c.synced });
    expect(added!.publicKey).toMatch(/^[A-Za-z0-9_-]+$/);
  });
  it.each(cases.assertions.map(c => [c.name, c] as const))("connexion : %s", async (_, c) => {
    const used = await authenticate(webauthn, site, c.challenge, c.credential, c.key as Stored);
    expect(used).toEqual(c.ok ? { signCount: c.count, synced: c.key.synced } : null);
  });
  it("réponse illisible : refusée sans erreur", async () => {
    for (const bad of [null, {}, { response: {} }, { id: "a", response: { clientDataJSON: "e30" } }]) {
      expect(await register(webauthn, site, "x", bad)).toBeNull();
      expect(await authenticate(webauthn, site, "x", bad, cases.assertions[0].key as Stored)).toBeNull();
    }
  });
  it("adresse de QERP : un nom de domaine en HTTPS, ou localhost", () => {
    expect(["https://erp.exemple.com", "https://erp.exemple.com:8443/app", "http://localhost:8081"].map(u => siteOf(u)?.hostname)).toEqual(["erp.exemple.com", "erp.exemple.com", "localhost"]);
    expect(["", "http://erp.exemple.com", "https://10.0.0.5", "https://[::1]", "erp"].map(siteOf)).toEqual([null, null, null, null, null]);
  });
  it("même version de la bibliothèque dans la fonction et dans les essais", () => {
    const version = JSON.parse(readFileSync("package.json", "utf8")).devDependencies["@simplewebauthn/server"];
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(readFileSync("supabase/functions/passkeys/index.ts", "utf8")).toContain(`npm:@simplewebauthn/server@${version}`);
  });
});
