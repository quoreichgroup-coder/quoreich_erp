# Installer « Se connecter avec Windows »

Pour l'informaticien de l'entreprise, sur une installation de QERP **sur site**. Une fois ce guide suivi, une personne dont l'ordinateur est
relié au domaine ouvre QERP d'un clic, sans identifiant ni mot de passe. Les autres continuent avec leur compte QERP.

Dans les exemples : domaine `EXEMPLE.LOCAL`, adresse de QERP `https://erp.exemple.local`.

## 1. Avant de commencer

- L'annuaire est déjà relié et actif dans QERP (Paramètres → Sécurité des accès). Voir `docs/mise-en-ligne-acces.md`.
- QERP s'ouvre en HTTPS avec un **nom**, pas une adresse IP. Dans le DNS, ce nom est un enregistrement **A**, pas un alias (CNAME).
- La page et l'API ont la même adresse (modèle `infra/web/nginx.conf`, qui accepte aussi les grands en-têtes : un ticket contient les groupes
  de la personne).
- Les horloges du serveur QERP, du contrôleur de domaine et des postes ont moins de cinq minutes d'écart.

## 2. Dans Active Directory

Créer un compte réservé à ce service, sans aucun droit particulier, par exemple `svc-qerp` :

- mot de passe long et aléatoire, qui n'expire pas ;
- onglet « Compte » : cocher « Ce compte prend en charge le chiffrement AES 256 bits via Kerberos » ;
- ne pas activer la délégation.

Puis, sur un contrôleur de domaine, dans une invite de commandes d'administrateur :

```bat
ktpass -out qerp.keytab -princ HTTP/erp.exemple.local@EXEMPLE.LOCAL -mapUser EXEMPLE\svc-qerp -crypto AES256-SHA1 -ptype KRB5_NT_PRINCIPAL -pass *
setspn -Q HTTP/erp.exemple.local
```

`setspn -Q` doit montrer **un seul** compte. Le fichier `qerp.keytab` vaut un mot de passe : le copier sur le serveur QERP par un moyen sûr, le
rendre lisible par le seul service, puis effacer l'original. Changer le mot de passe de `svc-qerp` oblige à refaire le fichier.

Avec Samba : `samba-tool spn add HTTP/erp.exemple.local svc-qerp`, puis `samba-tool domain exportkeytab qerp.keytab --principal=HTTP/erp.exemple.local`.

## 3. Sur le serveur QERP

```bash
QERP_IDENTITY_KERBEROS_KEYTAB=/app/data/identity/qerp.keytab
QERP_IDENTITY_KERBEROS_PRINCIPAL=HTTP/erp.exemple.local@EXEMPLE.LOCAL
```

Domaine en majuscules. Plusieurs sociétés sur la même installation : ajouter `QERP_IDENTITY_KERBEROS_REALMS=<id de société>=EXEMPLE.LOCAL`.
Redémarrer l'API. Le journal signale un fichier illisible.

## 4. Sur les ordinateurs

Le navigateur n'envoie la session qu'aux adresses déclarées. À régler une fois, par stratégie de groupe :

| Navigateur | Réglage |
|---|---|
| Edge, Chrome | Stratégie `AuthServerAllowlist` = `erp.exemple.local` (ou placer l'adresse dans la zone « Intranet local » de Windows) |
| Firefox | `network.negotiate-auth.trusted-uris` = `https://erp.exemple.local` |
| Linux | Session ouverte avec le compte du domaine (`klist` montre un ticket), et le même réglage du navigateur |

La navigation privée n'envoie jamais la session : c'est normal.

## 5. Dans QERP

Un administrateur ouvre Paramètres → Sécurité des accès :

1. activer « Connexion avec la session Windows ou Linux » sous l'annuaire ;
2. « Associer un membre » : chercher la personne, puis l'associer à son compte QERP ou l'ajouter à la société. Un administrateur, lui, rattache son
   compte lui-même dans « Sécurité du compte ».

## 6. Essayer

Sur un poste du domaine : ouvrir la page de connexion, cliquer « Se connecter avec Windows ». Essayer aussi avec une personne désactivée dans
l'annuaire, et depuis un poste hors du domaine : les deux doivent être refusés avec un message clair.

| Ce que l'on voit | À vérifier |
|---|---|
| Le bouton n'apparaît pas | fichier de clés, nom du service, réglage activé dans QERP, même adresse pour la page et l'API |
| « Cet ordinateur n'a pas de session d'entreprise reconnue » | réglage du navigateur, poste relié au domaine, pas de navigation privée, pas d'alias DNS |
| « La session de cet ordinateur n'a pas été acceptée » | journal de l'API : heure, clé refaite après un changement de mot de passe, groupe exigé, domaine de l'annuaire |
| « Votre compte d'entreprise n'est pas encore rattaché » | associer la personne (étape 5) |

## Sécurité

- Un ordinateur laissé ouvert ouvre QERP d'un clic. Le verrouillage de Windows et la double authentification protègent ; cette dernière reste
  demandée aux administrateurs, aux approbateurs et à la trésorerie.
- Dans Active Directory, QERP compare aussi le numéro du compte (SID) inscrit dans le ticket : il ne se fie pas au nom seul. Ne pas retirer les
  données d'autorisation (PAC) des tickets de `svc-qerp`.
