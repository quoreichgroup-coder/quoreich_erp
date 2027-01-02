# Clés d'accès (empreinte, visage, clé de sécurité)

Une clé d'accès (« passkey ») ouvre QERP sans mot de passe ni code. L'appareil garde un secret qui ne le quitte jamais, et ne s'en sert
qu'après avoir reconnu la personne : empreinte, visage, ou code de l'appareil. Elle ne marche que sur la vraie adresse de QERP : un faux site ne
peut ni la demander ni la réutiliser.

## 1. Pour chaque personne

1. Ouvrir le menu du compte, puis **Sécurité du compte** → **Clés d'accès** → **Ajouter une clé d'accès**.
2. Si la session est ouverte depuis plus de dix minutes, QERP redemande le mot de passe ou le code.
3. Suivre la fenêtre de l'appareil (Windows Hello, Touch ID, téléphone, clé de sécurité USB).
4. À la connexion suivante : **Utiliser une clé d'accès**. Le bouton est aussi proposé sur l'écran verrouillé et à la place du code.

- Dix clés au plus par compte. Chacune se renomme et se retire. En retirer une ferme les autres sessions qu'elle a ouvertes.
- **Appareil perdu** : se connecter autrement et retirer sa clé. Sinon, l'administrateur utilise « Réinitialiser » (Paramètres → Sécurité) : cela
  retire l'application, les codes de secours **et** les clés d'accès. Un mot de passe provisoire retire aussi les clés.
- Changer de mot de passe **ne retire pas** les clés d'accès : en cas de doute, retirer celles que l'on ne reconnaît pas.
- Le mot de passe reste valable. Un compte qui doit la double authentification garde son application : c'est son secours.

## 2. Pour l'administrateur

**Paramètres → Sécurité des accès → Autoriser les clés d'accès** (oui par défaut). Fermer ce réglage refuse aussitôt les nouvelles connexions par
clé ; les clés sont gardées, et les sessions déjà ouvertes finissent normalement (« Déconnecter » les ferme). Le journal de sécurité note chaque ajout, retrait et connexion.

Un membre qui doit passer par le compte de son entreprise (Microsoft, Google, SAML) n'a pas de clé d'accès : elle survivrait à son départ. Les
administrateurs, qui gardent leur mot de passe pour les pannes, peuvent en avoir une.

## 3. Pour l'exploitant

Il faut une adresse en **HTTPS avec un nom de domaine** (une adresse IP ne convient pas).

**Choisir cette adresse avant que les membres ajoutent leurs clés.** Une clé est liée au nom de domaine : en changer les rend toutes
inutilisables, et chacun doit en ajouter une autre.

| Sur site | |
|---|---|
| `QERP_PUBLIC_URL` | Adresse de QERP, par exemple `https://erp.exemple.com`. Sans elle, le bouton n'apparaît pas. |
| `QERP_IDENTITY_PASSKEYS_ENABLED` | `false` : clés d'accès absentes de l'installation (oui par défaut). |
| `QERP_IDENTITY_EMAIL_NOTICES` | Avec la messagerie réglée, prévient le titulaire quand une clé est ajoutée. |

Dans le nuage :

1. Secret `QERP_PUBLIC_URL` du projet Supabase (le même que pour la connexion d'entreprise).
2. Installer la fonction `passkeys` (`deploy-fonctions.yml`, sur demande).
3. Variable `VITE_QERP_PASSKEYS=on` de l'environnement GitHub, puis reconstruire le client : sans elle, rien n'est affiché.

Le réglage « Passkeys » du tableau de bord Supabase n'est **pas** utilisé et reste fermé : il n'exige pas que l'appareil reconnaisse la
personne, et il ignore les règles de la société.

## 4. Messages

| Message | Cause |
|---|---|
| Aucune clé d'accès n'a été utilisée | Fenêtre fermée, délai dépassé, ou aucune clé pour QERP sur cet appareil. |
| Cette clé d'accès n'est plus enregistrée | Retirée dans QERP : la supprimer aussi dans les réglages de l'appareil. |
| La clé d'accès n'a pas pu être vérifiée | L'appareil n'a pas reconnu la personne, ou l'adresse a changé. |
| Ouvrez QERP à son adresse habituelle | Page ouverte à une autre adresse que `QERP_PUBLIC_URL`. |
