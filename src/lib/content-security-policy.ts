/**
 * Politique de sécurité du contenu, écrite dans index.html à la construction : le navigateur n'exécute que les fichiers de QERP et ne
 * parle qu'au serveur de cette installation. Un script injecté ne s'exécute pas, et ne peut envoyer les données ailleurs.
 * `frame-ancestors` est ignoré dans une balise : il est posé par le serveur web (infra/web/nginx.conf).
 */
export function contentSecurityPolicy(backends: (string | undefined)[]): string {
  const origins = [...new Set(backends.filter(Boolean).map(url => new URL(url!).origin))];
  // Temps réel : même serveur, en WebSocket.
  const sockets = origins.map(origin => origin.replace(/^http/, "ws"));
  return Object.entries({
    "default-src": ["'self'"],
    "script-src": ["'self'"],
    // Styles posés par les composants (menus, graphiques, tableaux) : les scripts, eux, ne sont jamais admis en ligne.
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", ...origins],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'", "blob:", ...origins, ...sockets],
    // Aperçu des PDF et des modèles.
    "frame-src": ["'self'", "blob:"],
    "worker-src": ["'self'", "blob:"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
  }).map(([name, values]) => `${name} ${values.join(" ")}`).join("; ");
}
