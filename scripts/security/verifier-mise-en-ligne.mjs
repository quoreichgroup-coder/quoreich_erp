#!/usr/bin/env node
/**
 * Contrôle d'une installation ouverte au public, sans compte et sans rien modifier : protections du navigateur et réglages visibles de la
 * connexion. À lancer après chaque mise en ligne (docs/mise-en-ligne-acces.md).
 *   npm run security:live -- https://erp.exemple.com                              sur site, API derrière la même adresse
 *   npm run security:live -- https://erp.exemple.com https://api.exemple.com      sur site, API à part
 *   npm run security:live -- https://app.exemple.com https://<projet>.supabase.co <clé publiable>   nuage
 */
import { pathToFileURL } from "node:url";

export async function verify(front, backend = front, key) {
  const results = [];
  const check = (ok, label, fix) => results.push({ ok: Boolean(ok), label, fix });
  const base = (url) => url.replace(/\/+$/, "");
  front = base(front);
  backend = base(backend);

  const page = await fetch(`${front}/login`);
  const html = await page.text();
  const header = (name) => page.headers.get(name) ?? "";
  const policy = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] ?? "";
  check(front.startsWith("https://"), "Le site est en HTTPS", "Installer un certificat");
  check(page.ok && html.includes('id="root"'), "Une adresse interne (/login) ouvre l'application", "Renvoyer les routes inconnues vers index.html");
  check(/script-src 'self'(;|$)/.test(policy), "Seuls les scripts de QERP s'exécutent", "Livrer le front construit par « npm run build »");
  check(policy.includes(new URL(backend).origin), "La politique de contenu autorise le serveur utilisé", "Construire le front avec l'adresse de ce serveur");
  check(/frame-ancestors '(none|self)'/.test(header("content-security-policy")) || /DENY|SAMEORIGIN/i.test(header("x-frame-options")),
    "QERP ne peut pas être inclus dans un autre site", "En-tête Content-Security-Policy: frame-ancestors 'none'");
  check(header("x-content-type-options") === "nosniff", "Le type des fichiers est respecté", "En-tête X-Content-Type-Options: nosniff");
  check(Number(header("strict-transport-security").match(/max-age=(\d+)/)?.[1] ?? 0) >= 15552000, "Le navigateur n'utilise plus que HTTPS",
    "En-tête Strict-Transport-Security, au moins six mois");
  check(/no-cache|no-store|max-age=0/.test(header("cache-control")), "Une nouvelle version est vue tout de suite", "En-tête Cache-Control: no-cache sur index.html");

  const cloud = key !== undefined;
  const settings = await fetch(`${backend}/auth/v1/settings`, { headers: cloud ? { apikey: key } : {} }).then((r) => r.ok ? r.json() : null).catch(() => null);
  check(settings, "Le serveur de connexion répond", "Vérifier son adresse et son démarrage");
  if (settings) {
    check(settings.mailer_autoconfirm === false, "L'adresse d'un nouveau compte est vérifiée", cloud ? "Supabase : Confirm email" : "Régler QERP_SMTP_* et QERP_PUBLIC_URL");
    if (cloud) check(!settings.external?.anonymous_users, "Aucune connexion anonyme", "Supabase : désactiver Anonymous sign-ins");
    else {
      check(settings.email_recovery === true, "Le mot de passe oublié passe par courriel", "Régler QERP_SMTP_* et QERP_PUBLIC_URL");
      check(settings.disable_signup === true, "Inscription sur invitation", "QERP_IDENTITY_SIGNUP_ENABLED=false, et premier compte créé");
      check(settings.password_min_length >= 12, "Mot de passe de 12 caractères au moins", "QERP_IDENTITY_PASSWORD_MIN_LENGTH=12");
      const api = await fetch(`${backend}/auth/v1/settings`, { headers: { Origin: "https://site-inconnu.invalid" } });
      check(!api.headers.get("access-control-allow-origin"), "Un autre site ne peut pas appeler l'API", "QERP_API_CORS_ALLOWED_ORIGINS : seulement l'adresse du front");
      const docs = await fetch(`${backend}/v3/api-docs`);
      check(!(docs.ok && /json/.test(docs.headers.get("content-type") ?? "")), "La description de l'API n'est pas publique", "Ne pas utiliser le profil dev");
    }
  }
  return results;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [front, backend, key] = process.argv.slice(2);
  if (!front) {
    console.error("Usage : npm run security:live -- <adresse du front> [adresse du serveur] [clé publiable Supabase]");
    process.exit(2);
  }
  const results = await verify(front, backend, key);
  for (const r of results) console.log(r.ok ? `  ok     ${r.label}` : `  À FAIRE  ${r.label} → ${r.fix}`);
  const missing = results.filter((r) => !r.ok).length;
  console.log(missing ? `${missing} point(s) à corriger sur ${results.length}.` : `${results.length} contrôles réussis.`);
  process.exitCode = missing ? 1 : 0;
}
