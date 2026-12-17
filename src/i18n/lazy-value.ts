import { i18n } from "@/i18n";
/**
 * Table de libellés déclarée au niveau du module (statuts, onglets, listes de choix) mais traduite à la lecture :
 * `lazyValue(() => [...])` se comporte comme le tableau ou l'objet renvoyé, réévalué à chaque accès. Les libellés
 * suivent donc la langue courante sans changer les appels (`X[0]`, `X.map`, `Object.entries(X)`, `X.key`).
 * Le catalogue n'est pas encore chargé quand le module s'exécute : une table évaluée une fois garderait des clés.
 */
export function lazyValue<T extends object>(build: () => T): T {
  const sample = build();
  const target = (Array.isArray(sample) ? [] : {}) as T;
  return new Proxy(target, {
    get(_t, key) {
      const value = build();
      const result = Reflect.get(value, key, value);
      return typeof result === "function" ? result.bind(value) : result;
    },
    has: (_t, key) => Reflect.has(build(), key),
    ownKeys: () => Reflect.ownKeys(build()),
    getOwnPropertyDescriptor(t, key) {
      const descriptor = Reflect.getOwnPropertyDescriptor(build(), key);
      // Invariant des proxys : une propriété absente de la cible (vide) doit être déclarée configurable ;
      // celle de la cible (`length` d'un tableau) garde son caractère non configurable.
      const own = Reflect.getOwnPropertyDescriptor(t, key);
      return descriptor ? { ...descriptor, configurable: own ? own.configurable : true } : undefined;
    },
  });
}

/** Noms des mois dans la langue de l'interface (janvier… / January…), pour les tables de libellés. */
export function monthNames(language: string = i18n.language || "fr"): string[] {
  const format = new Intl.DateTimeFormat(language, { month: "long", timeZone: "UTC" });
  return Array.from({ length: 12 }, (_, month) => format.format(new Date(Date.UTC(2000, month, 1))));
}
