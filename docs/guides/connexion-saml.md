# Se connecter avec un fournisseur SAML

Pour l'administrateur de la société et la personne qui gère le fournisseur d'identité de l'entreprise (AD FS, Microsoft Entra, Okta, Keycloak,
Shibboleth…). Compter une demi-heure.

Avec Microsoft 365 ou Google Workspace, préférer la connexion directe, plus simple : `connexion-microsoft-google.md`. Avec Google en particulier,
SAML n'envoie par défaut que l'adresse de la personne, que QERP refuse comme identifiant.

## 1. Dans QERP : préparer la connexion

Paramètres → Sécurité des accès → « Connexion avec Microsoft, Google ou SAML » → **Ajouter une connexion SAML**. Le nom choisi sera celui du
bouton (« Se connecter avec … »). Ouvrir **Réglages** : QERP affiche son **identifiant** (Entity ID) et son **adresse de réponse** (ACS), propres à
cette connexion. **Télécharger ces informations (XML)** les met dans un fichier que la plupart des fournisseurs savent lire.

## 2. Chez le fournisseur

Déclarer QERP comme application SAML 2.0 avec ces deux informations, puis :

- **signer** l'assertion ou la réponse, en SHA-256. SHA-1 est refusé ;
- **ne pas chiffrer** l'assertion : elle voyage déjà en HTTPS ;
- envoyer un **identifiant permanent** pour chaque personne. Une adresse est refusée : elle change, et se donne à quelqu'un d'autre ;
- facultatif : l'adresse (`mail`) et le nom (`displayName`), pour afficher la personne.

| Fournisseur | Ce qu'il faut faire | « Identifiant des personnes » dans QERP |
|---|---|---|
| Microsoft Entra | Applications d'entreprise → créer une application → Authentification unique → SAML. Métadonnées : « XML de métadonnées de fédération ». | Identifiant d'objet Microsoft Entra |
| AD FS | Approbation de partie de confiance, importée du fichier de QERP. Règle « Transférer ou filtrer une revendication entrante » : SID principal. | Un autre attribut : `http://schemas.microsoft.com/ws/2008/06/identity/claims/primarysid` |
| Okta | Nom d'utilisateur de l'application : personnalisé, `user.getInternalProperty("id")` ; format du Name ID : Persistent. | Identifiant permanent SAML |
| Keycloak | Client SAML ; format du Name ID : `persistent` ; signature des assertions activée. | Identifiant permanent SAML |
| Shibboleth | Name ID persistant ; chiffrement des assertions à désactiver pour QERP, souvent actif par défaut. | Identifiant permanent SAML |

Récupérer enfin les **métadonnées du fournisseur** : un fichier XML.

## 3. Dans QERP : régler, essayer, activer

1. **Réglages** : coller les métadonnées ou choisir le fichier, choisir l'identifiant des personnes, enregistrer. Seul un administrateur le peut :
   le certificat de ce fichier permet de se connecter au nom de n'importe quel membre.
2. **Essayer** : se connecter avec son propre compte d'entreprise. QERP affiche la personne reconnue ; rien d'autre ne change.
3. **Activer**, puis **Copier le lien de connexion** et l'envoyer aux membres.

Les autres réglages (durée, mot de passe QERP refusé aux membres rattachés, création des comptes), le rattachement par chaque membre et les
départs sont les mêmes qu'avec Microsoft : parties 3 et 4 de `connexion-microsoft-google.md`.

**Depuis le portail de l'entreprise.** Cliquer sur QERP dans le portail amène à la page de connexion de QERP, code rempli : un clic de plus, qui
empêche qu'une page fabriquée ouvre le compte de quelqu'un d'autre.

**Le certificat expire.** QERP l'affiche trente jours avant. Coller les nouvelles métadonnées dans les réglages, sans arrêter la connexion. S'il est
déjà changé chez le fournisseur, un administrateur entre avec son mot de passe QERP.

## 4. Si l'essai échoue

| Message | Cause habituelle |
|---|---|
| Le fournisseur n'envoie pas d'identifiant permanent | Mauvais choix dans « Identifiant des personnes », ou attribut pas envoyé. Le journal du serveur donne les attributs reçus. |
| Le fournisseur chiffre sa réponse | Désactiver le chiffrement des assertions chez lui. |
| Identifiez-vous de nouveau | Au rattachement seulement : le fournisseur a réutilisé une session déjà ouverte, peut-être celle d'une autre personne. S'y déconnecter, puis recommencer. |
| Le fournisseur n'a pas confirmé votre identité | Signature SHA-1, certificat remplacé, identifiant ou adresse de QERP mal recopiés, horloges décalées de plus de deux minutes. Le motif exact est dans le journal. |

## 5. Pour l'exploitant

**Sur site.** `QERP_PUBLIC_URL` doit être réglée. Le navigateur envoie la réponse du fournisseur à `<adresse de l'API>/auth/v1/sso/acs/…` : si l'API n'est
pas à la même adresse que QERP, régler `QERP_API_PUBLIC_URL`. L'API n'appelle jamais le fournisseur : rien à ouvrir vers lui.

**Nuage.** La fonction `sso` et ses secrets suffisent (partie 5 de `connexion-microsoft-google.md`). L'adresse de réponse est celle de la fonction.

**Limites.** Pas de déconnexion commune (se déconnecter de QERP ne déconnecte pas du portail), pas de demande signée, signature RSA seulement.
