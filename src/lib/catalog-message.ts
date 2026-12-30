import { i18n } from "@/i18n";

/**
 * Messages des hooks : un hook sert aussi des écrans d'un autre module, dont le catalogue du message n'est pas
 * chargé. Le catalogue est donc chargé avant la traduction ; s'il l'est déjà, l'affichage reste immédiat.
 */
export async function loadCatalog(namespace: string): Promise<void> {
  if (!i18n.hasLoadedNamespace(namespace)) await i18n.loadNamespaces(namespace);
}

export function withCatalog(namespace: string, show: () => unknown): void {
  if (i18n.hasLoadedNamespace(namespace)) show();
  else void loadCatalog(namespace).then(show, show);
}

/** À lever dans une fonction asynchrone : `throw await catalogError("sales", () => tr("sales:…"))`. */
export async function catalogError(namespace: string, message: () => string): Promise<Error> {
  await loadCatalog(namespace).catch(() => undefined);
  return new Error(message());
}
