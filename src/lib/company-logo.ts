/** Logo de la société (V331) : image PNG ou JPEG gardée en URL « data: » dans tenants.logo. */

/** Plafond du logo (V331 : 400 000 caractères en base64, soit environ 290 Ko d'image). */
export const LOGO_MAX_BYTES = 290 * 1024;

/** Lit une image PNG ou JPEG en URL « data: » ; refuse les autres formats et les fichiers trop lourds. */
export function readLogoFile(file: File): Promise<string> {
  if (!["image/png", "image/jpeg"].includes(file.type)) return Promise.reject(new Error("Logo refusé : choisissez une image PNG ou JPEG."));
  if (file.size > LOGO_MAX_BYTES) return Promise.reject(new Error("Logo refusé : l'image dépasse 290 Ko."));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Lecture du logo impossible."));
    reader.readAsDataURL(file);
  });
}
