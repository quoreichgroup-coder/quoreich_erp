# Se connecter avec Microsoft ou Google

Pour l'administrateur de la société et la personne qui gère les comptes Microsoft 365 ou Google Workspace de l'entreprise. Compter une demi-heure.

## 1. Dans QERP : préparer la connexion

Paramètres → Sécurité des accès → « Connexion avec Microsoft, Google ou SAML » → **Ajouter une connexion**. Le nom choisi sera celui du bouton
(« Se connecter avec … »). Ouvrir **Réglages** et copier l'**adresse de retour** : elle est propre à cette
connexion, ne la réutilisez pas pour une autre.

Si le bouton est grisé, la connexion d'entreprise n'est pas installée : voir la partie 5, pour l'exploitant.

## 2a. Chez Microsoft (Entra ID)

Dans le centre d'administration Microsoft Entra :

1. **Inscriptions d'applications → Nouvelle inscription.** Nom : QERP. Comptes : « dans cet annuaire d'organisation uniquement ».
   URI de redirection : type **Web**, l'adresse de retour copiée.
2. Page **Vue d'ensemble** : noter l'**ID d'application (client)** et l'**ID de l'annuaire (locataire)**.
3. **Certificats et secrets → Nouveau secret client.** Copier tout de suite sa **valeur** (pas son ID) : elle ne se réaffiche pas.
   **Noter sa date d'expiration dans un agenda.**
4. Conseillé : **Applications d'entreprise → QERP → Propriétés → Affectation requise : Oui**, puis affecter les personnes ou le groupe qui ont
   droit à QERP.

## 2b. Chez Google (Workspace)

Dans la console Google Cloud, avec un compte administrateur de l'entreprise :

1. **Écran de consentement OAuth** : type **Interne**.
2. **Identifiants → Créer → ID client OAuth**, type **Application Web**. URI de redirection autorisé : l'adresse de retour copiée.
3. Noter l'**ID client** et le **code secret**.

## 3. Dans QERP : régler, essayer, activer

1. **Réglages** : recopier les informations, puis enregistrer.
2. **Essayer** : se connecter avec son propre compte d'entreprise. QERP affiche la personne reconnue ; rien d'autre ne change.
3. **Activer**, puis **Copier le lien de connexion** et l'envoyer aux membres.

| Réglage | Effet |
|---|---|
| Redemander la connexion après (12 heures) | QERP revérifie alors que la personne a toujours son compte. C'est le délai le plus long après un départ. |
| Mot de passe QERP refusé aux membres rattachés (oui) | Une personne partie ne peut plus entrer avec son ancien mot de passe. Les administrateurs gardent le leur, pour les pannes. |
| Créer le compte à la première connexion (non) | Toute personne acceptée par le fournisseur reçoit un compte, avec le rôle choisi. Jamais administrateur. |

## 4. Ce que fait chaque membre, une seule fois

Se connecter avec son mot de passe QERP, puis menu utilisateur → **Sécurité du compte** → **Rattacher mon compte**. Ensuite, le bouton de la
page de connexion suffit. La double authentification de QERP reste demandée à ceux qui la doivent.

**Un départ** : désactiver le compte chez Microsoft ou Google **et** le membre dans QERP (Paramètres → Sécurité des accès). La désactivation dans
QERP coupe l'accès tout de suite ; l'autre, à la prochaine vérification.

**Le secret expire** : en créer un nouveau chez le fournisseur et le coller dans les réglages, sans arrêter la connexion. S'il est déjà expiré,
un administrateur entre avec son mot de passe QERP.

## 5. Pour l'exploitant

**Sur site.** L'API doit joindre `login.microsoftonline.com`, ou `accounts.google.com`, `oauth2.googleapis.com` et `www.googleapis.com`, en HTTPS.
Le fournisseur exige une adresse de QERP en HTTPS.

```bash
QERP_PUBLIC_URL=https://erp.exemple.com
# Facultatif : autres fournisseurs OpenID Connect (Keycloak, ADFS, Okta…). Plusieurs sociétés : <id de société>=https://… pour chacune.
QERP_IDENTITY_SSO_ISSUERS=https://sso.exemple.local/realms/entreprise
QERP_IDENTITY_SSO_CA_FILE=/app/data/identity/autorite-interne.pem
# Pour tout couper. Arrêter d'abord les connexions dans QERP : sinon, les membres rattachés n'ont plus aucun moyen d'entrer.
QERP_IDENTITY_SSO_ENABLED=false
```

Les secrets des sociétés sont chiffrés avec `QERP_IDENTITY_MFA_KEY_FILE` : le sauvegarder à part de la base.

**Nuage.** Déployer la fonction `sso` et poser ses secrets : `QERP_PUBLIC_URL`, `QERP_SSO_KEY` (`openssl rand -base64 32`, à sauvegarder :
la changer oblige chaque société à ressaisir son secret) et, au besoin, `QERP_SSO_ISSUERS` (`<id de société>=https://…`). Une connexion
d'entreprise annule un lien « Mot de passe oublié » encore en attente pour la même personne : il suffit d'en redemander un.

**Création automatique des comptes** avec un autre fournisseur que Microsoft ou Google : seulement si une seule société utilise l'installation.
