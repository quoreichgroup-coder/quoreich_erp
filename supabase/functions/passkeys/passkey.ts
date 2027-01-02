// Vérification WebAuthn des clés d'accès (V810). Jumelle de Passkeys.java : les deux jouent les mêmes cas (passkey-cases.json).
// Toujours exigé : la bonne demande, l'adresse de QERP, et la personne vérifiée par l'appareil (empreinte, visage ou code). Sans cette
// dernière preuve, une clé de sécurité volée suffirait.
// La bibliothèque est passée en paramètre : npm: sous Deno, package.json dans les essais, même version figée.
/** Ce que QERP utilise de @simplewebauthn/server. */
export interface WebAuthn {
  verifyRegistrationResponse(o: object): Promise<{ verified: boolean; registrationInfo?: { credential: { id: string; publicKey: Uint8Array; counter: number }; credentialDeviceType: string } }>;
  verifyAuthenticationResponse(o: object): Promise<{ verified: boolean; authenticationInfo: { newCounter: number; userVerified: boolean; credentialDeviceType: string } }>;
}
interface Response { id: string; response: { clientDataJSON: string; userHandle?: string } }
export interface Added { credentialId: string; publicKey: string; signCount: number; synced: boolean }
export interface Stored { credentialId: string; publicKey: string; signCount: number; synced: boolean; userId: string }

/** ES256, EdDSA, RS256 : ce que produisent les téléphones, les clés de sécurité et Windows Hello. */
export const ALGORITHMS = [-7, -8, -257];

export const encode = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const decode = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
/** Identifiant de la personne gardé par l'appareil : le numéro du compte, jamais son adresse. */
export const handle = (userId: string) => encode(Uint8Array.from(userId.replace(/-/g, "").match(/../g)!, h => parseInt(h, 16)));

/** Adresse à laquelle les clés sont liées, ou `null` : un navigateur n'en accepte que sur un nom de domaine en HTTPS, ou sur localhost. */
export function siteOf(publicUrl: string): URL | null {
  let url: URL;
  try { url = new URL(publicUrl.trim()); } catch { return null; }
  if (url.hostname.startsWith("[") || /^[0-9.]+$/.test(url.hostname)) return null;
  return url.protocol === "https:" || url.protocol === "http:" && url.hostname === "localhost" ? url : null;
}

/** QERP ne s'affiche jamais dans la page d'un autre site. */
function sameSite(clientData: string) {
  if (JSON.parse(new TextDecoder().decode(decode(clientData))).crossOrigin === true) throw new Error("demande faite depuis un autre site");
}

/** Clé créée par l'appareil, ou `null` si sa réponse ne vaut rien ; le motif va au journal. */
export async function register(lib: WebAuthn, site: URL, challenge: string, credential: unknown, log: (m: string) => void = () => undefined): Promise<Added | null> {
  try {
    const response = credential as Response;
    sameSite(response.response.clientDataJSON);
    const { verified, registrationInfo: k } = await lib.verifyRegistrationResponse({
      response, expectedChallenge: challenge, expectedOrigin: site.origin, expectedRPID: site.hostname, requireUserPresence: true, requireUserVerification: true, supportedAlgorithmIDs: ALGORITHMS,
    });
    if (!verified || !k) throw new Error("réponse non vérifiée");
    return { credentialId: k.credential.id, publicKey: encode(k.credential.publicKey), signCount: k.credential.counter, synced: k.credentialDeviceType === "multiDevice" };
  } catch (e) { log((e as Error).message); return null; }
}

/** Signature de l'appareil pour cette demande et cette clé, ou `null`. */
export async function authenticate(lib: WebAuthn, site: URL, challenge: string, credential: unknown, key: Stored, log: (m: string) => void = () => undefined): Promise<{ signCount: number; synced: boolean } | null> {
  try {
    const response = credential as Response;
    sameSite(response.response.clientDataJSON);
    // L'appareil dit à quel compte appartient la clé : ce doit être celui que connaît la base.
    if (response.response.userHandle !== handle(key.userId)) throw new Error("clé d'un autre compte");
    const { verified, authenticationInfo: a } = await lib.verifyAuthenticationResponse({
      response, expectedChallenge: challenge, expectedOrigin: site.origin, expectedRPID: site.hostname, requireUserVerification: true,
      credential: { id: key.credentialId, publicKey: decode(key.publicKey), counter: key.signCount },
    });
    const synced = a.credentialDeviceType === "multiDevice";
    if (!verified || !a.userVerified || response.id !== key.credentialId || synced !== key.synced) throw new Error("signature non vérifiée");
    return { signCount: a.newCounter, synced };
  } catch (e) { log((e as Error).message); return null; }
}
