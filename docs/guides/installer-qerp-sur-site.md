# Installer QERP sur le serveur de l'entreprise

Tout reste chez vous : les comptes, les données, les fichiers et les sauvegardes. QERP n'a pas besoin d'Internet pour fonctionner.

## 1. Ce qu'il faut

| | |
|---|---|
| **Serveur** | Linux 64 bits (x86-64), 4 cœurs, 8 Go de mémoire, 100 Go de disque. **Windows Server 2022 ou 2025** : suivre d'abord la partie « Serveur Windows » ; prévoir 12 Go de mémoire au total. |
| **Programmes** | Docker avec Compose (version 2) et `openssl`. Ubuntu 24.04 : `sudo apt install docker.io docker-compose-v2 openssl`. Rien d'autre ne doit utiliser les ports 80 et 443. |
| **Adresse** | Un nom, par exemple `erp.societe.com`, que les postes du réseau savent trouver (DNS interne). Une adresse IP ne convient pas. |
| **Certificat HTTPS** | Pour ce nom, reconnu par les postes : autorité publique, ou autorité interne de l'entreprise. |
| **Messagerie** | Un compte d'envoi (SMTP, port 587). Sans elle, pas de « Mot de passe oublié ». |
| **Sauvegardes** | Un autre disque, ou un partage monté sur le serveur. |

**Choisir l'adresse définitive avant de commencer** : les clés d'accès des utilisateurs y sont liées. En changer les rend toutes inutilisables.

### Serveur Windows

QERP tourne sous Linux. Sur Windows Server, un script crée dans **Hyper-V**, inclus dans Windows, une machine Linux qui démarre et s'arrête avec le
serveur. Il faut une adresse IP libre, la virtualisation active dans le BIOS, et Internet pendant cette étape.

1. Télécharger Ubuntu Server 24.04 (<https://ubuntu.com/download/server>).
2. Décompresser le paquet QERP : clic droit, « Extraire », ou `tar -xf qerp-<version>.tar` sous Windows Server 2022.
3. Dans son dossier `windows`, **double-cliquer sur « Installer QERP »** et remplir le formulaire : image d'Ubuntu, adresse libre, passerelle, DNS.
   Si Hyper-V n'était pas actif, le script l'active et demande de redémarrer Windows : recommencer ensuite.
4. Attendre de 15 à 50 minutes. Une fenêtre affiche alors l'utilisateur de la machine, son mot de passe, et l'adresse de la **console du serveur** avec
   son code d'ouverture. Garder ces informations dans un coffre, puis continuer à la partie 2, étape 3.

En ligne de commande, `windows\creer-serveur-linux.ps1` accepte les mêmes réponses (`Get-Help` les décrit).

**Copier le paquet à la main**, si la fenêtre le demande : depuis le dossier du fichier `.tar`, `scp qerp-<version>.tar qerp@<adresse>:`, puis
`ssh qerp@<adresse>` et la partie 2 depuis le début.

Le nom de QERP doit désigner l'adresse de cette machine, pas celle de Windows. Docker Desktop et WSL conviennent à un poste d'essai, pas à un serveur.

## 2. Installer

1. Copier `qerp-<version>.tar` sur le serveur, vérifier son empreinte, puis le décompresser :
   ```bash
   sha256sum -c qerp-<version>.tar.sha256
   sudo tar -xf qerp-<version>.tar -C /opt && sudo mv /opt/qerp-<version> /opt/qerp && cd /opt/qerp
   ```
2. Ouvrir la **console du serveur**. C'est la dernière commande à taper : elle affiche une adresse et un code d'ouverture.
   ```bash
   sudo ./qerp.sh console
   ```
3. Dans un navigateur, ouvrir cette adresse (`https://<adresse du serveur>:8443`). Il avertit que le certificat est inconnu : c'est normal pour la
   console, continuer. Saisir le code, choisir un mot de passe, puis scanner le code avec une application d'authentification.
4. **Installer QERP** : saisir l'adresse définitive, choisir le certificat et sa clé. Sans certificat, cocher « simple essai » : le navigateur
   affichera une alerte et les clés d'accès ne marcheront pas.
5. **Créer tout de suite le premier compte** à l'adresse affichée : c'est l'administrateur, le seul qui ne demande pas d'invitation. Tant qu'il
   n'existe pas, toute personne du réseau peut le prendre.
6. Dans la console : **Messagerie** (un vrai message d'essai est envoyé ; un refus n'enregistre rien), **Sauvegardes** (choisir un autre disque), puis
   **Vue d'ensemble → Contrôler le site**. Tous les points doivent être « ok ».

### La console du serveur

| Rubrique | Ce qu'on y fait |
|---|---|
| Vue d'ensemble | Voir ce qui marche, contrôler, démarrer, arrêter |
| Certificat | Le remplacer sans coupure ; un certificat qui ne convient pas est refusé |
| Messagerie | Régler l'envoi des courriels |
| Sauvegardes | Sauvegarder, choisir l'heure et le disque, restaurer |
| Connexion d'entreprise | Autoriser Active Directory, Windows, ADFS, Keycloak |
| Réglages avancés | Fuseau horaire, mémoire, analyses par IA |
| Journaux | Derniers messages, pour le support |

Arrêter et restaurer redemandent un code. Après cinq erreurs, attendre quinze minutes. Mot de passe ou téléphone perdu :
`sudo ./qerp.sh console --nouveau-code`. Pour fermer la console quand elle ne sert pas : `sudo ./qerp.sh console --arreter`.
Chaque action est notée dans `console/historique.log`. La mise à jour de QERP se fait encore par commande (partie 6).

Tout peut aussi se faire sans navigateur : `sudo ./qerp.sh` donne la liste des commandes.

## 3. Configurer l'entreprise et les utilisateurs

Tout se fait dans le navigateur, depuis n'importe quel poste du réseau.

**L'administrateur**

1. Créer le premier compte, puis **Créer une entreprise**.
2. Enregistrer une application d'authentification (Google ou Microsoft Authenticator) et garder les dix codes de secours.
3. Suivre l'assistant : identité, devise de base, langue, formats, fuseau horaire.
4. **Administration → Gestion des modules** : activer les modules utiles. Ceux dont ils dépendent sont proposés ensemble.
5. **Paramètres** : comptabilisation, exercice fiscal, numérotation des pièces.
6. **Paramètres → Rôles et autorisations → Invitations** : choisir un rôle, créer un code par personne et le lui transmettre. Inviter vite un
   deuxième administrateur.

**Chaque utilisateur**

1. Ouvrir l'adresse de QERP, **Créer un compte**, saisir le code d'invitation.
2. Ouvrir le courriel reçu et confirmer l'adresse avec le mot de passe choisi.
3. **Rejoindre** l'entreprise : le code est repris si c'est le même navigateur, sinon le saisir à nouveau.
4. Facultatif : ajouter une clé d'accès (Windows Hello, téléphone) dans la page de son compte.

Un utilisateur ne voit que les modules actifs auxquels son rôle donne droit. S'il n'en voit aucun : activer le module, ou changer son rôle.

## 4. Chaque jour

La console du serveur montre tout. Les mêmes actions, par commande :

| Commande (avec `sudo`) | Rôle |
|---|---|
| `./qerp.sh etat` | Ce qui tourne, fin du certificat, dernière sauvegarde |
| `./qerp.sh journaux api` | Derniers messages |
| `./qerp.sh demarrer` | Applique `reglages.env` et démarre |
| `./qerp.sh arreter` | Arrête tout ; les données restent |
| `./qerp.sh certificat` | Après le remplacement du certificat, sans coupure |

QERP redémarre seul avec le serveur.

## 5. Sauvegardes

Chaque nuit à 2 h : 7 jours, 4 semaines et 12 mois sont gardés. Une base abîmée n'est pas sauvegardée par-dessus une bonne. Chaque sauvegarde contient la base,
les pièces jointes et les clés de chiffrement.

- Choisir **un autre disque** dès le départ (console, **Sauvegardes**) : une sauvegarde sur le disque du serveur disparaît avec lui.
- Garder aussi une copie **hors du bâtiment**. Ce dossier donne accès à tout QERP : le protéger et chiffrer la copie.
- Essayer une restauration sur un autre serveur au moins deux fois par an.

```bash
sudo ./qerp.sh sauvegarder avant-cloture
sudo ./qerp.sh sauvegardes
sudo ./qerp.sh restaurer ponctuel/<fichier>.dump
```

**Serveur perdu** : installer le même paquet sur un nouveau serveur avec la même adresse, copier le dossier des sauvegardes à sa place, puis
`restaurer`. Comptes, mots de passe, applications d'authentification et clés d'accès reviennent avec la sauvegarde. Reprendre les autres réglages
(messagerie, annuaire) dans l'ancien `reglages.env`, gardé dans `<sauvegarde>.cles.tar` : ne pas recopier les lignes `QERP_*DB_PASSWORD`.

## 6. Mettre à jour

Décompresser le nouveau paquet **à côté** de l'installation, puis le lancer depuis son dossier :

```bash
cd /opt/qerp-<nouvelle version>
sudo ./qerp.sh mettre-a-jour /opt/qerp
```

Une sauvegarde est faite avant. QERP est fermé pendant quelques minutes. En cas d'échec, les commandes pour revenir à l'ancienne version
s'affichent.

## 7. Connexion des utilisateurs

Mots de passe, application d'authentification et clés d'accès marchent sans rien régler ici.

| Pour | Suivre |
|---|---|
| Active Directory ou LDAP | Console du serveur, **Connexion d'entreprise**, puis dans QERP **Paramètres → Sécurité des accès** |
| « Se connecter avec Windows » | Guide « Installer la connexion Windows » ; fichier de clés à déposer dans la console, **Connexion d'entreprise** |
| Microsoft ou Google | Guide « Connexion Microsoft et Google » ; le serveur doit joindre Internet |
| ADFS, Keycloak, SAML | Guides « Connexion Microsoft et Google » et « SAML » |

Sans Internet, un téléphone ne peut pas servir de clé d'accès pour un ordinateur (code à scanner) : utiliser Windows Hello ou une clé USB.

## 8. Protection du serveur

- Ports ouverts : 80 et 443 pour tous ; SSH et 8443 (console) pour les administrateurs du serveur seulement, **jamais depuis Internet**. Docker contourne le pare-feu local
  (`ufw`) : limiter l'accès depuis Internet sur le pare-feu du réseau.
- Installer les mises à jour de sécurité du système et de Docker.
- `reglages.env`, `certificats/`, `secrets/`, `console/` et les sauvegardes sont des secrets.

## 9. Pour l'éditeur : construire le paquet

Sur un poste avec Docker et Internet, depuis le dépôt, à un commit vert de `main` :

```bash
bash infra/client/construire-paquet.sh 2027.1
```

Le paquet (`.tmp_paquet/qerp-2027.1.tar` et son empreinte) contient les programmes et l'outil, sans le code source. Essai complet avant envoi :
`sudo bash infra/client/essai.sh .tmp_paquet/qerp-2027.1`. GitHub rejoue cet essai, et la création de la machine sous Windows Server, à chaque changement du kit.
