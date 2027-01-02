# Mise en ligne des accès

À suivre avant d'ouvrir une installation à ses utilisateurs, puis après chaque changement de serveur ou d'adresse.

## Sur site

Avec le paquet d'installation (`docs/guides/installer-qerp-sur-site.md`), les points 1 à 4 et 6 sont faits par `qerp.sh` ; il reste le premier
compte, la messagerie et l'essai d'un vrai courriel. Sans lui :

1. **Adresse et HTTPS.** Partir de `infra/web/nginx.conf` : adresse, certificat, adresse de l'API. Le port de l'API ne doit pas être joignable de
   l'extérieur.
2. **Front.** `VITE_QERP_API_URL=https://<adresse> npm run build`, puis publier `dist/`.
3. **API.** `SPRING_PROFILES_ACTIVE=prod`, `QERP_FORWARD_HEADERS=native`, `QERP_PUBLIC_URL=https://<adresse>`, `QERP_SMTP_*`. Ne pas poser
   `QERP_IDENTITY_SIGNUP_ENABLED`, `QERP_IDENTITY_MFA_ENABLED` ni `QERP_IDENTITY_PASSWORD_MIN_LENGTH` : les valeurs par défaut sont les bonnes.
4. **Secrets.** Sauvegarder `QERP_IDENTITY_KEY_FILE` et `QERP_IDENTITY_MFA_KEY_FILE` à part de la base.
5. **Premier compte.** Le créer tout de suite : il est le seul à ne demander ni invitation ni confirmation.
6. **Contrôle.** `npm run security:live -- https://<adresse>` : tous les points doivent être « ok ».
7. **Essai d'un vrai courriel.** « Mot de passe oublié ? » avec un compte réel : reçu, hors des indésirables, lien utilisable. Si le message
   est classé indésirable, vérifier SPF, DKIM et DMARC du domaine d'envoi.

8. **Annuaire d'entreprise (facultatif).** `QERP_IDENTITY_LDAP_HOSTS` avec le nom des serveurs LDAP / Active Directory, joignables depuis l'API en
   `ldaps` (636) ou `ldap` avec StartTLS (389). Plusieurs sociétés : `<id de société>=serveur` pour chacune. Le reste se règle dans Paramètres → Sécurité des accès. Avant d'activer, essayer avec une
   personne présente, une personne désactivée et une personne hors du groupe exigé.
9. **« Se connecter avec Windows » (facultatif).** Suivre `docs/guides/installer-connexion-windows.md`.
10. **Microsoft ou Google (facultatif).** Suivre `docs/guides/connexion-microsoft-google.md`, partie 5 (SAML : `docs/guides/connexion-saml.md`).
11. **Clés d'accès (facultatif).** Suivre `docs/guides/cles-acces.md`, partie 3, une fois l'adresse définitive choisie : en changer rend les clés inutilisables.

## Nuage (Supabase)

1. **Publier ensemble** la base, le front et les fonctions.
2. **Réglages du projet** (Authentication) : adresse du site et adresses de retour limitées à celle de QERP ; confirmation d'adresse active ;
   connexions anonymes coupées ; TOTP actif ; 12 caractères au moins ; mot de passe actuel exigé pour le changer ; serveur SMTP propre à
   QUOREICH (celui de Supabase est réservé aux essais) ; avis de changement de mot de passe actif.
3. **Serveur web** : les mêmes en-têtes que dans `infra/web/nginx.conf`, à l'endroit prévu par l'hébergeur.
4. **Connexion d'entreprise.** Déployer la fonction `sso` et ses secrets : `docs/guides/connexion-microsoft-google.md`, partie 5. Sans elle, le bouton
   « compte de mon entreprise » répond que la connexion n'est pas installée.
5. **Contrôle.** `npm run security:live -- https://<adresse> https://<projet>.supabase.co <clé publiable>`, puis l'essai d'un vrai courriel.

Recommandé : dans les modèles « Reset Password » et « Confirm signup », utiliser
`{{ .SiteURL }}/email-link#type=recovery&token_hash={{ .TokenHash }}` (et `type=signup`), pour que l'antivirus d'une messagerie ne
consomme pas le lien à la place de son destinataire.

## Dans les deux cas

- Prévenir les administrateurs, approbateurs et la trésorerie : une application d'authentification leur sera demandée.
- Deux administrateurs actifs par société au moins.
