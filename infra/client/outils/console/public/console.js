// Écrans de la console. Tout texte venu du serveur passe par textContent : rien n'est interprété.
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) { if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else if (k === "class") e.className = v; else if (v === true) e.setAttribute(k, ""); else if (v !== false && v != null) e.setAttribute(k, v); } e.append(...children.flat().filter((c) => c != null && c !== false)); return e; };
const page = $("page"), menu = $("menu");
let etat = null, rubrique = "accueil";

async function appel(chemin, corps) {
  const r = await fetch(chemin, corps === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corps) });
  const v = await r.json().catch(() => ({}));
  if (r.status === 401) { demarrer(); throw new Error("Session terminée. Se connecter à nouveau."); }
  if (!r.ok) throw new Error(v.erreur ?? "Le serveur ne répond pas.");
  return v;
}
const champ = (nom, titre, o = {}) => { const { aide, ...p } = o; return el("label", {}, titre, el("input", { name: nom, type: "text", autocomplete: "off", ...p }), aide && el("small", {}, aide)); };
const code = () => champ("code", "Code de l'application d'authentification", { inputmode: "numeric", pattern: "[0-9]{6}", maxlength: 6, autocomplete: "one-time-code", required: true });
const ligne = (...b) => el("div", { class: "actions" }, b);
/** Formulaire : `envoi` reçoit les valeurs ; un refus s'affiche au-dessus du bouton, et la saisie reste. */
function formulaire(contenu, bouton, envoi, classe) {
  const erreur = el("p", { class: "alerte erreur", role: "alert", hidden: true }), b = el("button", { type: "submit", class: classe }, bouton);
  return el("form", { onsubmit: async (e) => { e.preventDefault(); erreur.hidden = true; b.disabled = true; try { await envoi(Object.fromEntries(new FormData(e.target)), e.target); } catch (x) { erreur.textContent = x.message; erreur.hidden = false; } finally { b.disabled = false; } } }, contenu, erreur, ligne(b));
}
const base64 = async (f) => { if (f.size > 200_000) throw new Error(`Fichier trop gros : ${f.name}`); let s = ""; for (const o of new Uint8Array(await f.arrayBuffer())) s += String.fromCharCode(o); return btoa(s); };
async function fichiers(form) { const r = {}; for (const i of form.querySelectorAll("input[type=file]")) if (i.files[0]) r[i.name] = await base64(i.files[0]); return r; }

/** Dépose une demande et montre son déroulement. */
async function demander(titre, action, champs = {}, f = {}, codeSaisi) {
  const { id } = await appel("/api/demande", { action, champs, fichiers: f, code: codeSaisi });
  const d = $("travail"), j = $("travail-journal"), s = $("travail-etat"), fermer = $("travail-fermer");
  $("travail-titre").textContent = titre; s.textContent = "En cours. Vous pouvez laisser cette page ouverte."; s.className = ""; j.textContent = ""; fermer.hidden = true;
  d.oncancel = (e) => { if (fermer.hidden) e.preventDefault(); }; d.showModal();
  let fin = null;
  while (fin === null) {
    await new Promise((r) => setTimeout(r, 1200));
    try { const v = await appel(`/api/demande/${id}`); j.textContent = v.journal.split("\n").filter((l) => !/^ ?(Container|Network|Volume) /.test(l)).join("\n"); j.scrollTop = j.scrollHeight; fin = v.fin; } catch (x) { if (!d.open) throw x; }
  }
  const ok = fin === "0";
  s.textContent = ok ? "Terminé." : "Cela n'a pas marché. La raison est dans le détail ci-dessous."; s.className = ok ? "ok" : "mal"; fermer.hidden = false; fermer.focus();
  await new Promise((r) => { fermer.onclick = () => d.close(); d.onclose = r; });
  // Un refus laisse la page telle quelle : la saisie n'est pas perdue.
  if (ok) await charger(); else etat = await appel("/api/etat");
  return ok;
}
async function charger() { etat = await appel("/api/etat"); dessiner(); }
const dateFr = (s) => { const d = new Date(s); return isNaN(d) ? s : d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" }); };
const carte = (titre, aide, ...c) => el("section", { class: "carte" }, titre && el("h2", {}, titre), aide && el("p", { class: "doux" }, aide), c);
const certificatChamps = () => [
  champ("certificat", "Certificat du site", { type: "file", accept: ".crt,.pem,.cer", required: true, aide: "Fichier PEM : le certificat, suivi des certificats intermédiaires." }),
  champ("cle", "Clé du certificat", { type: "file", accept: ".key,.pem", required: true, aide: "Fichier PEM, sans mot de passe." })];

const RUBRIQUES = {
  accueil: ["Vue d'ensemble", () => {
    const r = etat.reglages, arretes = etat.services.filter((s) => s.etat !== "running" || s.sante === "unhealthy"), jours = Math.floor((new Date(etat.certificat_fin) - Date.now()) / 864e5), derniere = etat.sauvegardes[0];
    const noms = { api: "Application", web: "Site web", postgres: "Base de données", gotenberg: "Documents PDF", sauvegarde: "Sauvegardes" };
    return [
      etat.services.length === 0 && el("p", { class: "alerte erreur", role: "alert" }, "QERP est arrêté : personne ne peut travailler."),
      etat.comptes === "0" && el("p", { class: "alerte" }, el("strong", {}, "Créer maintenant le premier compte. "), "Il sera l'administrateur et ne demande pas d'invitation : tant qu'il n'existe pas, toute personne du réseau peut le prendre. ", el("a", { href: `https://${etat.adresse}`, target: "_blank", rel: "noopener" }, "Ouvrir QERP")),
      !r.QERP_SMTP_HOST && el("p", { class: "alerte" }, "La messagerie n'est pas réglée : « Mot de passe oublié » ne marche pas."),
      jours < 30 && el("p", { class: "alerte" }, `Le certificat expire dans ${jours} jour(s).`),
      carte(null, null, el("dl", {},
        el("dt", {}, "Adresse"), el("dd", {}, el("a", { href: `https://${etat.adresse}`, target: "_blank", rel: "noopener" }, etat.adresse)),
        el("dt", {}, "Version"), el("dd", {}, etat.version), el("dt", {}, "Certificat valable jusqu'au"), el("dd", {}, dateFr(etat.certificat_fin)),
        el("dt", {}, "Dernière sauvegarde"), el("dd", { class: derniere ? "" : "mal" }, derniere?.date ?? "aucune"), el("dt", {}, "Disque libre"), el("dd", {}, `${etat.disque_libre} Go`),
        etat.services.map((s) => [el("dt", {}, noms[s.nom] ?? s.nom), el("dd", { class: arretes.includes(s) ? "mal" : "ok" }, arretes.includes(s) ? "Arrêté ou en panne" : "En marche")]).flat())),
      carte("Actions", null, ligne(
        el("button", { onclick: () => demander("Contrôle du site", "controler").catch(alerter) }, "Contrôler le site"),
        el("button", { class: "second", onclick: () => demander("Démarrage de QERP", "demarrer").catch(alerter) }, "Démarrer QERP"))),
      carte("Arrêter QERP", "Plus personne ne pourra travailler. Les données restent.", formulaire(code(), "Arrêter QERP", (v) => demander("Arrêt de QERP", "arreter", {}, {}, v.code), "danger"))];
  }],
  certificat: ["Certificat", () => [el("p", { class: "doux" }, `Pour ${etat.adresse}, valable jusqu'au ${dateFr(etat.certificat_fin)}. Un certificat qui ne convient pas est refusé et l'actuel reste en place.`),
    carte("Remplacer le certificat", null, formulaire(certificatChamps(), "Remplacer", async (_, f) => demander("Remplacement du certificat", "certificat", {}, await fichiers(f))))]],
  messagerie: ["Messagerie", () => { const r = etat.reglages; return [el("p", { class: "doux" }, "QERP envoie un vrai message d'essai. En cas de refus, rien n'est enregistré."),
    carte(null, null, formulaire([el("div", { class: "grille" },
      champ("serveur", "Serveur d'envoi", { value: r.QERP_SMTP_HOST, required: true, placeholder: "smtp.office365.com" }),
      el("label", {}, "Port", el("select", { name: "port" }, [["587", "587 : chiffré (le plus courant)"], ["465", "465 : chiffré"], ["25", "25 : relais interne, sans chiffrement"]].map(([v, t]) => el("option", { value: v, selected: (r.QERP_SMTP_PORT || "587") === v }, t)))),
      champ("compte", "Compte", { value: r.QERP_SMTP_USERNAME, aide: "Vide si le relais n'en demande pas." }),
      champ("motdepasse", "Mot de passe", { type: "password", autocomplete: "new-password", aide: r.QERP_SMTP_USERNAME ? "Vide : garder l'actuel, si le serveur et le compte ne changent pas." : "Gmail et Microsoft 365 : mot de passe d'application." }),
      champ("expediteur", "Adresse d'expédition", { type: "email", value: r.QERP_SMTP_FROM, aide: "Vide : la même que le compte." }),
      champ("essai", "Envoyer le message d'essai à", { type: "email", required: true }))], "Essayer et enregistrer", (v) => demander("Réglage de la messagerie", "messagerie", v)))]; }],
  sauvegardes: ["Sauvegardes", () => { const r = etat.reglages; return [
    carte("Sauvegarder maintenant", "Cette sauvegarde n'est jamais supprimée toute seule.", formulaire(champ("motif", "Motif", { maxlength: 40, pattern: "[A-Za-z0-9_\\-]*", placeholder: "avant-cloture", aide: "Lettres, chiffres et tirets." }), "Sauvegarder", (v) => demander("Sauvegarde", "sauvegarder", v))),
    carte("Chaque nuit", "Sept jours, quatre semaines et douze mois sont gardés.", formulaire(el("div", { class: "grille" },
      champ("QERP_SAUVEGARDE_HEURE", "Heure (0 à 23)", { type: "number", min: 0, max: 23, value: r.QERP_SAUVEGARDE_HEURE || "2", required: true }),
      champ("QERP_SAUVEGARDES", "Dossier sur le serveur", { value: r.QERP_SAUVEGARDES, placeholder: "/mnt/sauvegardes-qerp", aide: "Un autre disque ou un partage, déjà monté sous /mnt, /media ou /srv. Vide : le disque de QERP, à éviter." })), "Enregistrer", (v) => demander("Réglage des sauvegardes", "reglages", v))),
    carte("Restaurer", "Tout ce qui a été saisi depuis la sauvegarde choisie disparaîtra, pour toutes les sociétés. QERP est fermé pendant l'opération.",
      etat.sauvegardes.length === 0 ? el("p", {}, "Aucune sauvegarde.") : formulaire([
        el("label", {}, "Sauvegarde", el("select", { name: "sauvegarde" }, etat.sauvegardes.map((s) => el("option", { value: s.nom }, `${s.date} · ${s.nom}`)))),
        el("label", { class: "case" }, el("input", { type: "checkbox", required: true }), "J'accepte de perdre les saisies faites depuis cette sauvegarde."), code()], "Restaurer", (v) => demander("Restauration", "restaurer", { sauvegarde: v.sauvegarde }, {}, v.code), "danger"))]; }],
  connexion: ["Connexion d'entreprise", () => { const r = etat.reglages, a = (n) => etat.fichiers.includes(n) ? "Déjà déposé. Choisir un fichier pour le remplacer." : null; return [el("p", { class: "doux" }, "Ici, ce que le serveur autorise. Le reste se règle dans QERP : Paramètres → Sécurité des accès. Microsoft et Google ne demandent rien ici."),
    carte(null, null, formulaire([
      champ("QERP_IDENTITY_LDAP_HOSTS", "Serveurs Active Directory ou LDAP", { value: r.QERP_IDENTITY_LDAP_HOSTS, placeholder: "ad1.societe.local,ad2.societe.local", aide: "Séparés par des virgules. Vide : annuaire non utilisé." }),
      champ("QERP_IDENTITY_KERBEROS_PRINCIPAL", "« Se connecter avec Windows » : nom du service", { value: r.QERP_IDENTITY_KERBEROS_PRINCIPAL, placeholder: `HTTP/${etat.adresse}@SOCIETE.LOCAL` }),
      champ("keytab", "Fichier de clés Windows (keytab)", { type: "file", aide: a("qerp.keytab") }),
      champ("QERP_IDENTITY_SSO_ISSUERS", "Fournisseurs internes (ADFS, Keycloak…)", { value: r.QERP_IDENTITY_SSO_ISSUERS, placeholder: "https://sso.societe.local/realms/entreprise" }),
      champ("autorite", "Autorité de certification interne", { type: "file", accept: ".pem,.crt,.cer", aide: a("autorite-interne.pem") })], "Enregistrer", async (v, f) => { delete v.keytab; delete v.autorite; await demander("Connexion d'entreprise", "reglages", v, await fichiers(f)); }))]; }],
  avance: ["Réglages avancés", () => { const r = etat.reglages; return [carte("Serveur", `Ce serveur a ${etat.memoire} Go de mémoire.`, formulaire(el("div", { class: "grille" },
      champ("QERP_FUSEAU", "Fuseau horaire", { value: r.QERP_FUSEAU || "Africa/Ouagadougou", list: "fuseaux", required: true }),
      el("datalist", { id: "fuseaux" }, (Intl.supportedValuesOf?.("timeZone") ?? []).map((z) => el("option", { value: z }))),
      champ("QERP_API_MEMOIRE", "Mémoire de l'application", { value: r.QERP_API_MEMOIRE, placeholder: "3g", pattern: "[0-9]{1,3}g" }),
      champ("QERP_DB_SHARED_BUFFERS", "Mémoire de la base", { value: r.QERP_DB_SHARED_BUFFERS, placeholder: "512MB", pattern: "[0-9]{1,5}(MB|GB)" })), "Enregistrer", (v) => demander("Réglages du serveur", "reglages", v))),
    carte("Analyses par IA", "Facultatif : un service compatible OpenAI, interne ou non.", formulaire(el("div", { class: "grille" },
      champ("QERP_AI_BASE_URL", "Adresse", { type: "url", value: r.QERP_AI_BASE_URL }), champ("QERP_AI_MODEL", "Modèle", { value: r.QERP_AI_MODEL }),
      champ("QERP_AI_API_KEY", "Clé", { type: "password", autocomplete: "new-password", aide: r.QERP_AI_API_KEY ? "Enregistrée. Vide : la garder, si l'adresse ne change pas." : null })), "Enregistrer", (v) => { if (!v.QERP_AI_API_KEY) delete v.QERP_AI_API_KEY; return demander("Analyses par IA", "reglages", v); }))]; }],
  journaux: ["Journaux", () => [el("p", { class: "doux" }, "Les derniers messages, utiles au support."), carte(null, null, formulaire(el("label", {}, "Programme", el("select", { name: "service" }, [["api", "Application"], ["web", "Site web"], ["postgres", "Base de données"], ["gotenberg", "Documents PDF"], ["sauvegarde", "Sauvegardes"]].map(([v, t]) => el("option", { value: v }, t)))), "Afficher", (v) => demander("Journal", "journaux", v)))]],
};
const alerter = (x) => page.prepend(el("p", { class: "alerte erreur", role: "alert" }, x.message));

function installation() {
  const fichier = el("div", {}, certificatChamps());
  const essai = el("input", { type: "checkbox", name: "essai", value: "oui", onchange: (e) => { fichier.hidden = e.target.checked; for (const i of fichier.querySelectorAll("input")) i.disabled = e.target.checked; } });
  page.replaceChildren(el("h1", {}, "Installer QERP"), el("p", { class: "doux" }, `Version ${etat.version}. Deux choses suffisent : une adresse et son certificat.`),
    ...[Number(etat.memoire) < 8 && el("p", { class: "alerte" }, `Ce serveur a ${etat.memoire} Go de mémoire ; 8 Go sont recommandés.`)].filter(Boolean),
    carte(null, null, formulaire([
      champ("adresse", "Adresse de QERP", { required: true, placeholder: "erp.societe.com", autocapitalize: "none", spellcheck: "false", aide: "Le nom que les postes du réseau savent trouver. Il est définitif : les clés d'accès de vos utilisateurs y sont liées." }),
      el("label", { class: "case" }, essai, "C'est un simple essai, je n'ai pas de certificat. Le navigateur affichera une alerte et les clés d'accès ne marcheront pas."), fichier],
      "Installer", async (v, f) => demander("Installation de QERP", "installer", { adresse: v.adresse, essai: v.essai ?? "" }, v.essai ? {} : await fichiers(f)))));
}
function dessiner() {
  $("sortir").hidden = false; menu.hidden = !etat.installe;
  if (!etat.installe) { installation(); }
  else {
    menu.replaceChildren(...Object.entries(RUBRIQUES).map(([k, [titre]]) => el("button", { "aria-current": k === rubrique ? "page" : null, onclick: () => { rubrique = k; charger().then(() => page.focus()).catch(alerter); } }, titre)));
    page.replaceChildren(el("h1", {}, RUBRIQUES[rubrique][0]), ...RUBRIQUES[rubrique][1]().filter(Boolean));
  }
  if (!etat.agent) page.prepend(el("p", { class: "alerte erreur", role: "alert" }, "Le service du serveur ne répond pas : relancer « sudo ./qerp.sh console » sur le serveur."));
}
function entrer() {
  page.replaceChildren(el("section", { class: "carte etroit" }, el("h1", {}, "Console du serveur"), formulaire([champ("motdepasse", "Mot de passe", { type: "password", autocomplete: "current-password", required: true, autofocus: true }), code()], "Entrer", async (v) => { await appel("/api/entrer", v); await charger(); }),
    el("p", { class: "aide" }, "Accès perdu : sur le serveur, « sudo ./qerp.sh console --nouveau-code ».")));
}
function premier() {
  page.replaceChildren(el("section", { class: "carte etroit" }, el("h1", {}, "Première ouverture"), el("p", { class: "doux" }, "Le code est affiché sur le serveur, à l'ouverture de la console."), formulaire([
    champ("code", "Code de première ouverture", { required: true, placeholder: "ABCD-EFGH-JKLM", autocapitalize: "characters" }),
    champ("motdepasse", "Mot de passe de la console", { type: "password", autocomplete: "new-password", minlength: 12, required: true, aide: "Douze caractères au moins. Il ouvre tout le serveur : le garder dans un coffre." }),
    champ("encore", "Le même mot de passe", { type: "password", autocomplete: "new-password", required: true })], "Continuer", async (v) => {
    if (v.motdepasse !== v.encore) throw new Error("Les deux mots de passe sont différents.");
    const s = await appel("/api/premier", { code: v.code, motdepasse: v.motdepasse });
    page.replaceChildren(el("section", { class: "carte etroit" }, el("h1", {}, "Protéger la console"), el("p", {}, "Scanner ce code avec Google Authenticator, Microsoft Authenticator ou une autre application."),
      el("img", { class: "qr", src: s.qr, alt: "Code à scanner" }), el("p", { class: "aide" }, "Impossible de scanner ? Clé à saisir : ", el("code", { id: "secret" }, s.secret.match(/.{1,4}/g).join(" "))),
      formulaire(code(), "Terminer", async (w) => { await appel("/api/premier-code", { jeton: s.jeton, code: w.code }); await charger(); })));
  })));
}
async function demarrer() {
  menu.hidden = true; $("sortir").hidden = true;
  const d = await fetch("/api/debut").then((r) => r.json());
  if (!d.compte) premier(); else if (!d.ouvert) entrer(); else await charger();
}
$("sortir").onclick = async () => { await appel("/api/sortir", {}).catch(() => {}); demarrer(); };
demarrer().catch((x) => alerter(x));
