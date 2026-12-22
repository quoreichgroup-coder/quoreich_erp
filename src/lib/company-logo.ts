/** Logo de la société (V331) : image PNG ou JPEG gardée en URL « data: » dans tenants.logo. */

/** Plafond du logo (V331 : 400 000 caractères en base64, soit environ 290 Ko d'image). */
export const LOGO_MAX_BYTES = 290 * 1024;

/** Motif de refus, traduit par l'écran (setup:logo.errors.*). */
export type LogoError = "format" | "size" | "read";

export class LogoFileError extends Error {
  constructor(readonly reason: LogoError) { super(reason); }
}

/** Lit une image PNG ou JPEG en URL « data: » ; refuse les autres formats et les fichiers trop lourds. */
export function readLogoFile(file: File): Promise<string> {
  if (!["image/png", "image/jpeg"].includes(file.type)) return Promise.reject(new LogoFileError("format"));
  if (file.size > LOGO_MAX_BYTES) return Promise.reject(new LogoFileError("size"));
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new LogoFileError("read"));
    reader.readAsDataURL(file);
  }).then(typedByContent);
}

/** Signatures en base64 : PNG (89 50 4E 47 0D 0A 1A 0A) et JPEG (FF D8 FF). */
const SIGNATURES: [string, string][] = [["iVBORw0KGgo", "image/png"], ["/9j/", "image/jpeg"]];

/**
 * Le type annoncé par le navigateur suit l'extension du fichier : un fichier renommé passerait. Le contenu décide :
 * un PNG ou un JPEG est retypé d'après sa signature, tout autre contenu est refusé.
 */
function typedByContent(dataUrl: string): string {
  const payload = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const match = SIGNATURES.find(([signature]) => payload.startsWith(signature));
  if (!match) throw new LogoFileError("format");
  return `data:${match[1]};base64,${payload}`;
}
