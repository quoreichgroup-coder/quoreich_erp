# 26 — Identité sur site (connexion sans Supabase)

État au 30 décembre 2026. Migrations V114, V115 et V700, module Java `com.quoreich.qerp.identity`, test `IdentityApiIT`, reprise
des comptes `scripts/identite/`.

## 1. Décision (DEC-07)

L'installation sur site ne dépend plus de Supabase pour la connexion : **l'API Java porte l'identité**. Les comptes du
nuage sont **repris tels quels** : même identifiant (les clés étrangères vers `auth.users` restent valides) et même
empreinte de mot de passe (bcrypt), donc chaque utilisateur garde son mot de passe.

| Option | Mots de passe | Composants | Retenue |
|---|---|---|---|
| Keycloak (plan initial) | **réinitialisation de tous les comptes** : Keycloak ne vérifie pas bcrypt sans extension tierce | un serveur de plus (~0,75 Go, mises à jour, sauvegarde) | non |
| Coexistence (Supabase pour la connexion, Java pour les données) | conservés | dépendance au nuage permanente, contraire à la décision « sur site = Java + PostgreSQL » | non |
| **Identité dans l'API** | **conservés** | aucun | **oui** |

L'API parle **le protocole du serveur d'identité de Supabase** (sous-ensemble utilisé par supabase-js) : sur site, le
client Supabase du front est simplement pointé sur l'API (`src/integrations/supabase/client.ts`). Session,
renouvellement automatique, déconnexion, `getUser()` et les écrans de connexion fonctionnent sans changement.

## 2. Fonctionnement

| Route | Rôle |
|---|---|
| `POST /auth/v1/token?grant_type=password` | connexion (adresse, mot de passe) |
| `POST /auth/v1/token?grant_type=refresh_token` | renouvellement (rotation) |
| `POST /auth/v1/signup` | inscription : compte et profil **sans société** ; rattachement par création ou code d'invitation (V31) |
| `GET` / `PUT /auth/v1/user` | compte connecté ; changement de mot de passe (ferme les autres sessions) |
| `POST /auth/v1/logout?scope=local\|global\|others` | déconnexion |
| `POST /auth/v1/recover`, `/resend`, `/verify` | mot de passe oublié, renvoi du lien de confirmation, utilisation d'un lien reçu (§ 2 quinquies) |
| `POST /api/v1/identity/members/{id}/temporary-password` | mot de passe provisoire fixé par un administrateur de la société pour un membre de **sa** société (affiché une fois, sessions du membre fermées) ; bouton dans Paramètres → Rôles et autorisations → Utilisateurs |

Sécurité (OWASP ASVS V2 / V3, RFC 9700) :
- empreintes bcrypt (coût 10, comme Supabase) ; même temps de réponse pour une adresse inconnue ;
- tentatives limitées par adresse IP (`attempts-per-address`, 60 échecs) et par compte vu d'une même adresse
  (`attempts-per-account-and-address`, 5) pendant `lock-minutes` (15) : réponse 429, identique pour une adresse inconnue ;
  verrou du compte en base après `max-failed-attempts` échecs toutes origines confondues (20), jamais annoncé ; journal `qerp_identity.events`
  (connexion, échec, verrouillage, adresse inconnue, réutilisation, déconnexion, changement de mot de passe) ;
- mot de passe : 12 caractères au moins, 72 octets au plus, mots courants et adresse du compte refusés
  (`PasswordPolicy`, même règle à l'écran dans `src/lib/password-policy.ts`, cas de référence communs) ;
- changement de mot de passe : l'actuel est exigé, et il est différent du nouveau ;
- mot de passe provisoire (V700) : le jeton porte `qerp_password_change`, l'API et le temps réel refusent tout sauf le
  changement (`403 password_change_required`) ;
- jeton d'accès ES256 de 60 minutes (durée par défaut de Supabase, sans risque ici puisque la session est vérifiée à chaque requête), mêmes revendications que Supabase (`sub`, `role`, `aud`, `email`, `session_id`) :
  la RLS et les 157 politiques ne voient aucune différence ;
- **chaque requête vérifie que la session est encore ouverte** : une déconnexion, un changement ou une réinitialisation
  de mot de passe prend effet immédiatement, pas à l'expiration du jeton ;
- jeton de renouvellement aléatoire (256 bits), stocké sous forme d'empreinte SHA-256, **à usage unique** ; la
  réutilisation d'un jeton déjà consommé (vol probable) ferme toute la session, sauf dans les 10 secondes qui suivent
  son usage (`refresh-reuse-seconds`, V115 : deux onglets qui renouvellent au même instant, comme Supabase) ;
- schéma `qerp_identity` fermé à tous : RLS sans politique, aucun droit sur les tables, fonctions SECURITY DEFINER
  exécutables par le seul rôle `qerp_api`. Dans le nuage, le schéma existe à l'identique (migrations jumelles) mais
  reste vide, non exposé, et les droits par défaut de Supabase (`anon`, `authenticated`, `service_role`) sont retirés.

Réglages (installation, pas société) : `QERP_IDENTITY_MODE` (`local` par défaut ; `external` = émetteur externe par
`spring.security.oauth2.resourceserver.jwt.*`), `QERP_IDENTITY_ISSUER`, `QERP_IDENTITY_KEY_FILE` (clé de signature
créée au premier démarrage, défaut `./data/identity/signing-key.json` : **à sauvegarder et protéger comme un secret** ;
la perdre déconnecte tout le monde, la divulguer permet de fabriquer des jetons), `QERP_IDENTITY_SIGNUP_ENABLED`,
`qerp.identity.access-token-minutes` (60), `refresh-reuse-seconds` (10), `refresh-token-days`, `max-failed-attempts`, `lock-minutes`,
`password-min-length` (12, `QERP_IDENTITY_PASSWORD_MIN_LENGTH` ; s'applique aux nouveaux mots de passe, pas aux mots de passe repris).

`QERP_IDENTITY_SIGNUP_ENABLED` vaut **`false` par défaut depuis V700** : on s'inscrit avec un code d'invitation (V31), et seul
le premier compte de l'installation se crée sans code. `GET /auth/v1/settings` (public) dit à l'écran ce que l'installation
sait faire. `infra/compose.dev.yml` garde l'inscription libre et 10 caractères pour les parcours et les jeux de démonstration.

**Serveur frontal (HTTPS) :** définir `QERP_FORWARD_HEADERS=native`, sinon tous les visiteurs ont l'adresse du serveur frontal et
partagent la même limite de tentatives. Laisser `none` quand l'API est jointe directement.

## 2 bis. Double authentification (V701, lot B, 31 décembre 2026) — nuage et sur site

**Qui.** Règle par société (`qerp_identity.tenant_security.mfa_policy`, Paramètres → Sécurité des accès, droit
`security.settings`) : `privileged` (défaut : administrateurs, titulaires d'un droit marqué `requires_mfa` dans le catalogue,
délégataires d'approbation), `everyone`, `off`. Un compte qui a enregistré une application doit toujours donner son code.

**Où le contrôle se fait.** Dans `get_user_tenant_id` : pour l'appelant, elle ne rend pas de société tant que
`qerp_identity.mfa_blocked()` est vrai (jeton `aal1` et second facteur dû). Politiques RLS, RPC, API Java, temps réel et
stockage échouent donc fermés, sans contrôle à répéter. L'écran ne fait que guider (`mfa_status()`). Un jeton sans `aal` est une
exécution interne (tâches planifiées) ou une installation où la fonction est éteinte.

**Protocole.** Nuage : celui de Supabase (`supabase.auth.mfa`). Sur site : le même, servi par `MfaController`
(`/auth/v1/factors…`) ; TOTP RFC 6238, un code ne sert qu'une fois (`last_step`), demande liée à la session, cinq essais par
compte puis attente, secret chiffré AES-256-GCM hors de portée de la base (`QERP_IDENTITY_MFA_KEY_FILE`, défaut
`./data/identity/mfa.key` : **à sauvegarder avec la clé de signature** ; la perdre oblige à enregistrer de nouveau les applications,
les codes de secours restent valables).

**Téléphone perdu.** Dix codes de secours à usage unique (empreintes seulement) ouvrent la session en cours ; sinon un autre
administrateur réinitialise le membre (Paramètres → Sécurité des accès) ; dernier administrateur bloqué :
`scripts/identite/double-authentification.sql` par l'exploitant. Deux administrateurs par société restent conseillés.

**Limites posées après relecture.** Remplacer l'application ou les codes exige un code donné depuis moins de dix minutes
(`mfa_fresh()`). Une session ouverte par un code de secours redemande une preuve après douze heures, ou dès que de nouveaux codes
sont créés ailleurs. Sur site, 50 codes faux consécutifs (`qerp.identity.mfa-max-failures`) refusent l'application jusqu'à un code
de secours suivi d'un remplacement, ou une réinitialisation.

**Réglages.** `QERP_IDENTITY_MFA_ENABLED` (`true` par défaut, `false` dans `infra/compose.dev.yml` : les parcours automatiques n'ont pas
de téléphone). Dans le nuage, mettre la société des parcours sur `off` avec le même script, après sa création.

**À savoir.** Dans le nuage, après un retrait, un jeton d'accès déjà émis reste valable jusqu'à son expiration (une heure au plus).
L'usage unique d'un code d'application y dépend de Supabase (non vérifié) ; sur site il est garanti par `last_step`.
Tant qu'un compte n'a pas enregistré d'application, celui qui connaît son mot de passe peut enregistrer la sienne : faire enregistrer les
administrateurs dès la mise en ligne.
Coût mesuré : 0,13 ms par appel pour une session `aal1` autorisée, inchangé (0,01 ms) avec le second facteur.

## 2 ter. Comptes, appareils, inactivité et journal (V702, lot C, 31 décembre 2026) — nuage et sur site

**Un seul point de contrôle.** `qerp_identity.mfa_blocked()`, déjà lu par `get_user_tenant_id`, porte maintenant tous les refus :
`access_refusal()` (`suspended`, `closed`, `idle`) puis `mfa_due()` (second facteur). Une fonction nouvelle n'a rien à répéter.

**Membre désactivé** (Paramètres → Sécurité des accès, droit `security.manage_members`, motif obligatoire) : accès coupé tout de
suite, appareils déconnectés, connexion refusée ; rôles et historique gardés. Jamais soi-même ; un administrateur seulement par un
administrateur ; un administrateur désactivé ne compte plus comme « dernier administrateur ». La réactivation ne lève pas un verrou
posé par l'exploitant (`accounts.disabled_at` ou `banned_until` antérieurs).

**Appareils** (menu utilisateur → Sécurité du compte) : liste, déconnexion d'un appareil ou de tous les autres. Dans le nuage, le jeton
d'une session fermée est refusé sans attendre son expiration.

**Inactivité** : 30 minutes par défaut, 5 à 480 ou jamais, par société. L'écran avertit une minute avant, puis se verrouille ; la page
reste en place dessous, avec la saisie. La base refuse la session au même délai, plus deux minutes (l'activité n'est signalée qu'une
fois par minute, `session_touch`). Un jeton sans `aal` n'est pas concerné : tâches du serveur, et installations où
`QERP_IDENTITY_MFA_ENABLED=false` (postes de développement).

**Journal** (droit `security.audit`) : `qerp_identity.events`, par société, ni modifiable ni effaçable. Alertes aux administrateurs
(cloche, module « Admin ») : connexions bloquées, session suspecte, second facteur réinitialisé, membre désactivé, règle arrêtée ;
désactivables. Dans le nuage, les connexions viennent de déclencheurs sur les tables de Supabase (`supabase-platform.sql`) ; **les
échecs de mot de passe n'y figurent pas** : ils restent dans les journaux du projet Supabase.

**Exploitation.** Parcours automatiques du nuage : `scripts/identite/double-authentification.sql -v politique=off -v inactivite=0`.
Société sans administrateur actif : même script, `-v reactiver=<uuid>`. À la mise en ligne, les sessions du nuage inactives depuis plus
de 32 minutes redemandent le mot de passe.

Tests : `ComptesEtAppareilsIT`, `SessionSecurity.test.tsx`, `verrouillage-inactivite.spec.ts`.

## 2 quater. Connexion d'entreprise : base commune (V720, lot F étape 1, 31 décembre 2026)

Cette étape prépare LDAP / Active Directory puis le SSO. **Les connexions actuelles ne changent pas** et aucune connexion
d'entreprise ne peut encore être activée : la vérification auprès de l'annuaire vient à l'étape 2.

- **Connexions** (`qerp_identity.enterprise_connections`) : type `ldap`, `oidc` ou `saml`, nom, active ou non. Chacune appartient à
  une seule société. **La société d'une personne vient de la connexion**, jamais d'une information envoyée par l'annuaire.
- **Identités** (`qerp_identity.enterprise_identities`) : un membre est reconnu par l'identifiant permanent de l'annuaire
  (objectGUID, `tid` et `oid`, `iss` et `sub`, NameID), **jamais par son adresse**. Un identifiant ou un membre déjà rattaché n'est
  jamais remplacé en silence. Le rattachement est réservé au serveur d'identité.
- **Compte sans mot de passe QERP** (`accounts.password_hash` nul, sur site) : aucun mot de passe local ne l'ouvre, et ni le membre ni
  un administrateur ne peut lui en donner un (`password_managed_by_company`). Il ne peut pas être détaché tant qu'il n'en a pas.
- **Droit** `security.enterprise_login` (administrateur, second facteur demandé) : lister, créer, supprimer une connexion. La
  suppression est refusée tant que des membres y sont rattachés.
- **Journal** : connexion ajoutée ou supprimée, compte rattaché ou détaché.

Tests : `ConnexionsEntrepriseIT`.

## 2 sexies. Annuaire LDAP / Active Directory (V740, lot F étape 2, 1er janvier 2027) — sur site

Une société relie son annuaire dans **Paramètres → Sécurité des accès → Connexion par l'annuaire de l'entreprise**. Rien ne change tant
qu'aucun annuaire n'est activé.

- **L'exploitant autorise les serveurs** : `QERP_IDENTITY_LDAP_HOSTS=ad1.exemple.local,ad2.exemple.local` (ports 636 et 389, ou `hôte:port`). Vide :
  connexion par annuaire indisponible. Une société ne peut donc pas sonder le réseau.
- **Plusieurs sociétés sur la même installation** : chaque serveur est attribué à une société, `<id de société>=ad1.exemple.local`. Un serveur
  sans société reste utilisable tant qu'une seule a un annuaire, mais ne peut plus être enregistré. Les membres se connectent avec leur **adresse QERP** : un nom d'utilisateur ne dit pas à quel annuaire
  confier le mot de passe, et n'est donc présenté à aucun. La création automatique n'est pas disponible. Un mot de passe ne part jamais vers
  l'annuaire d'une autre société.
- **Toujours chiffré** : `ldaps://`, ou `ldap://` avec StartTLS obligatoire. Certificat et nom du serveur vérifiés ; une autorité interne se
  colle au format PEM. Trois serveurs au plus, essayés dans l'ordre, cinq secondes chacun. Les renvois vers d'autres serveurs sont ignorés. Dix échanges à la fois
  par annuaire ; après une panne, quinze secondes de pause, pour ne pas ralentir les autres connexions.
- **Compte de lecture** : son mot de passe est chiffré avec `QERP_IDENTITY_MFA_KEY_FILE` et n'est jamais rendu. Changer de serveur ou de compte
  oblige à le ressaisir.
- **Identifiant permanent** : `objectGUID`, `entryUUID`, `nsUniqueId` ou `ipaUniqueID` seulement. Une adresse ou un nom pourrait être recopié pour
  prendre le compte d'un autre.
- **Essai obligatoire** avant d'activer. Sur un annuaire actif, de nouveaux réglages sont essayés avant d'être enregistrés. Un identifiant facultatif dit si une personne
  est trouvée, sans demander son mot de passe.
- **Connexion** : même écran, même route, mêmes limites, même double authentification. Le mot de passe QERP est vérifié d'abord, puis
  l'annuaire. Un mot de passe vide est refusé avant l'annuaire (RFC 4513 §5.1.2). Après quatre mots de passe faux
  pour une personne (`QERP_IDENTITY_DIRECTORY_ATTEMPTS`), plus rien n'est transmis à l'annuaire pendant une heure
  (`QERP_IDENTITY_DIRECTORY_ATTEMPT_MINUTES`), pour que QERP ne serve pas à verrouiller des comptes Windows. Contrepartie acceptée : quatre essais
  malveillants suffisent à suspendre la connexion de cette personne à QERP pendant ce temps, pas celle de son poste.
- **Rattachement** : chaque titulaire le fait dans « Sécurité du compte », avec son mot de passe QERP **et** celui de l'annuaire. Une adresse
  identique ne suffit jamais. Son mot de passe QERP disparaît ensuite, sauf pour un **administrateur**, qui garde le sien pour les pannes.
- **Création à la première connexion** : arrêtée par défaut. Si la société la choisit, avec un rôle qui n'est jamais Administrateur. Seul un
  administrateur règle ce choix.
- **Départs** : toutes les quinze minutes, une personne désactivée, expirée, absente ou sortie du groupe exigé perd l'accès et ses sessions se
  ferment. Un annuaire injoignable ne coupe personne. Si plus de la moitié des membres devient introuvable d'un coup, personne n'est coupé et les
  administrateurs sont alertés : c'est presque toujours un réglage. **Un départ réel peut donc attendre leur vérification** ; un compte
  *désactivé* dans l'annuaire, lui, est toujours coupé. Le dernier administrateur actif n'est jamais coupé, avec une alerte.
- **Détacher un membre** (administrateur seulement) : il reçoit un mot de passe provisoire, affiché une seule fois.
- **Membre rattaché puis nommé administrateur** : lui donner un mot de passe provisoire (Rôles et autorisations), pour les pannes de l'annuaire.
- **Sauvegarde d'une société** : les connexions d'entreprise ne suivent pas (secret chiffré pour l'ancienne installation). Après la reprise,
  recréer la connexion ; en attendant, l'administrateur peut donner un mot de passe provisoire.

Tests : `AnnuaireEntrepriseIT` (vrai serveur LDAP chiffré en mémoire), `EnterpriseLogin.test.tsx`. Groupes imbriqués et objectGUID essayés
contre un contrôleur de domaine Samba (§ 2 septies), pas encore contre un vrai Windows Server.

## 2 septies. « Se connecter avec Windows » et association par l'administrateur (V750, lot F étape 2 bis, 1er janvier 2027) — sur site

Demande du propriétaire : choisir à la connexion entre la session de l'ordinateur, sans rien saisir, et le compte QERP ; et associer le compte
Active Directory depuis QERP. Installation : `docs/guides/installer-connexion-windows.md`.

- **Connexion** : `POST /auth/v1/session-login` (Kerberos / SPNEGO, RFC 4559). Le ticket est vérifié avec la clé du service ; aucun mot de passe ne
  circule. NTLM, comptes d'ordinateur et de service refusés ; un ticket ne sert qu'une fois. L'en-tête `X-QERP-Login` empêche une page d'un autre
  site d'ouvrir une session.
- **Qui est-ce** : la personne est relue dans l'annuaire à chaque connexion, dans le domaine du ticket, puis reconnue par son identifiant
  permanent. Dans Active Directory, le numéro du compte inscrit dans le ticket (PAC) doit être celui de la fiche (`objectSid`) : un nom peut être
  emprunté, pas un SID. La signature du contrôleur de domaine sur ce numéro est vérifiée avec la clé AES du service. Ticket sans PAC, ou sans
  signature valable : refusé.
- **Ce qui ne change pas** : double authentification, suspension, inactivité, groupe exigé, journal (`login_session`). L'écran verrouillé
  demande toujours un mot de passe. Un mot de passe provisoire à remplacer ne gêne pas cette connexion.
- **Association** (administrateur, qui confirme avec son mot de passe) : à un membre, qui **garde** son mot de passe QERP et reçoit un courriel ; ou
  comme nouveau membre, sans mot de passe QERP, jamais administrateur. Un administrateur rattache son propre compte lui-même (§ 2 sexies).
- **Départs** : une personne coupée par l'annuaire le reste si l'annuaire est arrêté puis remis en marche, mot de passe QERP compris. Pour lui
  rendre l'accès sans l'annuaire : « Détacher ».
- **Réglages** : `QERP_IDENTITY_KERBEROS_KEYTAB`, `_PRINCIPAL`, `_REALMS` (par société s'il y en a plusieurs).

Tests : `SessionWindowsIT` (vrai serveur Kerberos en mémoire), `TicketPacTest`, `SessionLogin.test.tsx`. **Essayé le 1er janvier 2027 contre un
contrôleur de domaine Samba 4.19** (compatible Active Directory) : annuaire chiffré, objectGUID, groupe imbriqué, PAC, compte désactivé, nom
emprunté. **Pas essayé** : un vrai Windows Server, ni l'échange automatique fait par Edge, Chrome ou Firefox (`curl` a présenté le ticket).

## 2 octies. Microsoft, Google et autres fournisseurs OpenID Connect (V780, lot F étape 3, 1er janvier 2027) — sur site et nuage

Guide : `docs/guides/connexion-microsoft-google.md`. Deux jumelles appliquent les mêmes règles : `SsoController` / `OidcProvider` (API) et la
fonction `sso` (nuage). Les fonctions SQL `sso_*` ne sont ouvertes qu'à elles.

- **Quelle société** : celle de la connexion, désignée par un code tiré au hasard que l'administrateur remet (`/login?entreprise=<code>`). Jamais un
  domaine d'adresse : n'importe quelle société pourrait déclarer celui d'une autre. Une seule société sur l'installation : le bouton est affiché.
- **Qui** : l'identifiant permanent (`oid` chez Microsoft, `sub` ailleurs), dans un jeton signé reçu directement du fournisseur. Microsoft : l'annuaire de
  l'entreprise seulement, ni « common » ni comptes personnels. Google : domaine de l'entreprise exigé. Autres fournisseurs : ceux que l'exploitant
  autorise. Fournisseur figé tant que des membres sont rattachés.
- **Dans le navigateur** : code d'autorisation et PKCE. Le fournisseur renvoie sur `/sso/<connexion>`, adresse **propre à chaque connexion** :
  le fournisseur d'une société ne peut pas recevoir la réponse de celui d'une autre (RFC 9700 §4.4). La preuve reste dans l'onglet qui a commencé, et la
  demande (`state`) est chiffrée, valable 10 minutes et liée à la version des réglages.
- **Départs** : un fournisseur ne prévient pas QERP. La session s'arrête donc après `session_hours` (12 par défaut, réglable), et un membre
  rattaché n'entre plus avec son mot de passe QERP (réglable ; administrateurs exceptés). Les deux refus sont dans `access_refusal`
  (`sso_expired`, `sso_required`), donc valables partout.
- **Ce qui ne change pas** : double authentification, suspension, inactivité, journal (`login_sso`). Écran verrouillé : le fournisseur s'ouvre dans
  une petite fenêtre et la page garde la saisie.
- **Rattachement** : par son titulaire, qui confirme avec son mot de passe QERP. Création automatique seulement si la société l'a choisie et si
  l'adresse est garantie par le fournisseur ; jamais pour un invité, jamais à la place d'un compte existant, et jamais avec un « autre fournisseur » partagé entre
  sociétés. Les réglages qui affaiblissent ces règles demandent un administrateur.
- **Nuage** : la fonction remet un jeton à usage unique (sans courriel) ; le navigateur ouvre la session, puis la fait confirmer. Limite connue : sans cette confirmation, une session n'a pas de durée
  maximale ; un membre dont le mot de passe QERP est refusé reste, lui, sans accès.

Tests : `SsoIT` (vrai serveur HTTPS en mémoire, réponses falsifiées), `OidcProviderTest`, `sso-oidc.test.ts`, `Sso.test.tsx`,
`connexion-entreprise.spec.ts`. **Pas essayé** : de vrais annuaires Microsoft et Google, ni la fonction du nuage déployée. À suivre : SAML.

## 2 nonies. SAML 2.0 (V800, lot F étape 3, 1er janvier 2027) — sur site et nuage

Guide : `docs/guides/connexion-saml.md`. Mêmes règles que le § 2 octies (code de la société, identifiant permanent, durée de session, mot de passe
QERP refusé aux membres rattachés) ; ce qui change :

- **Parcours.** Demande par redirection, réponse par formulaire au serveur (`/auth/v1/sso/acs/<connexion>`, ou `<fonction sso>/acs/<connexion>`), qui la
  vérifie sans rien ouvrir : elle repart chiffrée, pour deux minutes, vers `/sso/<connexion>`. Seul l'onglet qui a fait la demande la termine : la
  réponse signée reprend le numéro de sa demande, et il en garde la preuve. Une réponse ne sert qu'une fois (`sso_use`).
- **Rien n'est lu hors de ce qui est signé.** La signature est vérifiée avec le certificat des réglages, jamais celui de la réponse ; le texte signé est
  relu à part, et lui seul donne la personne. Forme unique admise : une référence à l'élément lui-même, RSA et SHA-256 ou 512. DTD refusée.
- **Certificat réglé par un administrateur seulement** : qui le remplace peut entrer au nom de tous. Il se renouvelle sans arrêter la connexion.
- **Réponse non demandée** (clic dans le portail de l'entreprise) : elle n'ouvre rien et mène à la page de connexion, code rempli.
- **Jumelles.** `SamlProvider` (Java) et `supabase/functions/sso/saml.ts` jouent les mêmes cas, attaques comprises : `saml-cases.json`.

Limites : pas de déconnexion commune, pas de demande signée ni d'assertion chiffrée. Non essayé avec un vrai fournisseur.

## 2 quinquies. Courriels de compte et protections du navigateur (V730, lot E, 1er janvier 2027)

**Courriels (sur site).** Actifs dès que `QERP_SMTP_*` et l'adresse publique `QERP_PUBLIC_URL` sont réglés (à défaut, la première
origine de `QERP_API_CORS_ALLOWED_ORIGINS`) ; sinon l'écran oriente vers l'administrateur, comme avant.

| Courriel | Réglage (actif par défaut) |
|---|---|
| Mot de passe oublié | `QERP_IDENTITY_EMAIL_RECOVERY` |
| Confirmation de l'adresse d'un nouveau compte, sauf le premier de l'installation | `QERP_IDENTITY_EMAIL_CONFIRMATION` |
| Avis « votre mot de passe a été changé » | `QERP_IDENTITY_EMAIL_NOTICES` |

- Un lien vaut `QERP_IDENTITY_EMAIL_LINK_MINUTES` (60) et sert une fois ; la base n'en garde que l'empreinte. Il mène toujours à
  l'adresse réglée, jamais à celle que demande la requête. Il n'est utilisé qu'au clic sur `/email-link` : un antivirus de messagerie
  qui l'ouvre ne le consomme pas.
- La session ouverte par « mot de passe oublié » dure autant que le lien et ne sert qu'à choisir un nouveau mot de passe
  (`qerp_recovery`) ; le second facteur reste exigé. Les autres appareils sont déconnectés ensuite.
- Aucune réponse ne dit si une adresse est connue. Limites par heure : 20 demandes par adresse IP (`emails-per-address`), 3 par
  destinataire (`emails-per-account`). Une inscription à une adresse prise prévient son titulaire.
- Confirmer une adresse demande aussi le mot de passe choisi à l'inscription : personne ne confirme un compte préparé par un autre.
- Un envoi manqué est journalisé par l'API sans l'adresse ; le mot de passe provisoire d'un administrateur reste la voie de secours.

**Navigateur (nuage et sur site).** `npm run build` écrit dans `index.html` une politique de contenu
(`src/lib/content-security-policy.ts`) : seuls les scripts de QERP s'exécutent, et la page ne parle qu'à son serveur. **Un service
externe appelé depuis le navigateur doit y être ajouté.** Le serveur web pose le reste ; `infra/web/nginx.conf` est un modèle essayé.
Mise en ligne : `docs/mise-en-ligne-acces.md`.

Tests : `CourrielsDeCompteIT`, `EmailLink.test.tsx`, `auth-appearance-responsive.spec.ts`, `verifier-mise-en-ligne.test.mjs`.

## 2 decies. Clés d'accès (V810, lot F étape 4)

Mode d'emploi : `docs/guides/cles-acces.md`. Deux serveurs jumeaux, `PasskeyController` / `Passkeys` (webauthn4j) et la fonction `passkeys`
(@simplewebauthn/server), jouent les mêmes cas (`passkey-cases.json`, fabriqués par `scripts/e2e/cles-acces-cas.mjs`).

- **Personne toujours vérifiée par l'appareil** (`userVerification: required`, contrôlé au serveur). Une telle connexion vaut donc les deux facteurs
  (NIST SP 800-63B-4) : `passkey_sessions` satisfait `mfa_due` et `mfa_fresh`. Un compte qui doit la double authentification sans application
  enregistrée reste invité à en enregistrer une : elle sert de secours.
- **Ajouter une clé** demande une preuve de moins de dix minutes (`identity_fresh`) : code de l'application, ou
  mot de passe tout juste donné. Une session ouverte par l'ordinateur ou par le fournisseur n'en est pas une.
- **La demande est chiffrée et rendue à l'écran** : une page publique n'écrit rien en base. Elle ne sert qu'une fois (`passkey_used`), pour un seul
  usage et, à l'ajout, pour un seul compte.
- **Refus** (`passkey_refusal`) : société qui ferme ce moyen, membre que le fournisseur de l'entreprise doit laisser entrer. Un compte désactivé
  n'entre pas non plus. Le motif n'est donné qu'à qui a prouvé qu'il tient la clé.
- **Supabase propose ses propres clés d'accès** : non utilisées, car encore expérimentales, sans vérification obligatoire de la personne et hors
  des règles de la société.

Tests : `PasskeyIT`, `PasskeysTest`, `passkey-webauthn.test.ts`, `cles-acces.spec.ts` (vraies clés d'un authentificateur virtuel).

## 3. Reprise des comptes

```bash
SOURCE_DB_URL=<Supabase, pooler 6543> CIBLE_DB_URL=<sur site, rôle propriétaire> \
  [FILTRE='%@exemple.com'] [APPLIQUER=oui] bash scripts/identite/reprendre-comptes.sh
```

Simulation par défaut. Les empreintes passent d'une base à l'autre par un tube (jamais écrites ni affichées). Un
compte déjà présent avec le même identifiant est mis à jour ; une adresse prise sur site par un autre identifiant est
signalée et non reprise ; les comptes sans empreinte bcrypt (connexion par lien) sont comptés et non repris. Fait le
19 novembre 2026 pour les deux comptes de recette sur `qerp_reel` (2 créés, 0 conflit). Pour une bascule réelle :
lancer la reprise sans filtre juste avant d'ouvrir l'installation, puis à nouveau à la fermeture du nuage (les
changements de mot de passe faits entre-temps sont repris).

## 4. Restes

- Limites de tentatives gardées en mémoire : elles valent pour une instance unique et repartent de zéro au redémarrage.
- Lot F (décision du propriétaire, 30 décembre 2026) : connexion d'entreprise par **LDAP / Active Directory** et par **SSO**.
  Étapes 1, 2 et 2 bis faites (§ 2 quater, 2 sexies et 2 septies). Étape 3 : Microsoft, Google et OpenID Connect faits (§ 2 octies),
  SAML aussi (§ 2 nonies). Étape 4 : clés d'accès (§ 2 decies). Rien n'a encore été essayé avec un vrai fournisseur d'entreprise.
