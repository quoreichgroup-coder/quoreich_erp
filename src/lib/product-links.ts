/** Liens et version posés à la construction du front, propres à chaque installation ; absents, rien ne s'affiche. */
export function safeLink(value: string | undefined): string | undefined {
  const link = value?.trim();
  return link && /^(https:\/\/|mailto:|tel:)\S+$/i.test(link) ? link : undefined;
}

export const supportUrl = safeLink(import.meta.env.VITE_QERP_SUPPORT_URL);
export const privacyUrl = safeLink(import.meta.env.VITE_QERP_PRIVACY_URL);
export const version = (import.meta.env.VITE_QERP_VERSION as string | undefined)?.trim().slice(0, 30) || undefined;
