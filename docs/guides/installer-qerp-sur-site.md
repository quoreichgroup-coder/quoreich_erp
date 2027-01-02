# Installer QERP sur le serveur de l'entreprise

Tout reste chez vous : les comptes, les données, les fichiers et les sauvegardes. QERP n'a pas besoin d'Internet pour fonctionner.

## 1. Ce qu'il faut

| | |
|---|---|
| **Serveur** | Linux 64 bits (x86-64), 4 cœurs, 8 Go de mémoire, 100 Go de disque. Avec Windows Server : une machine virtuelle Linux. |
| **Programmes** | Docker avec Compose (version 2) et `openssl`. Rien d'autre ne doit utiliser les ports 80 et 443. |
| **Adresse** | Un nom, par exemple `erp.societe.com`, que les postes du réseau savent trouver (DNS interne). Une adresse IP ne convient pas. |
| **Certificat HTTPS** | Pour ce nom, reconnu par les postes : autorité publique, ou autorité interne de l'entreprise. |
| **Messagerie** | Un compte d'envoi (SMTP, port 587). Sans elle, pas de « Mot de passe oublié ». |
| **Sauvegardes** | Un autre disque, ou un partage monté sur le serveur. |

**Choisir l'adresse définitive avant de commencer** : les clés d'accès des utilisateurs y sont liées. En changer les rend toutes inutilisables.

## 2. Installer

1. Copier `qerp-<version>.tar` sur le serveur, vérifier son empreinte, puis le décompresser :
   ```bash
   sha256sum -c qerp-<version>.tar.sha256
   sudo tar -xf qerp-<version>.tar -C /opt && sudo mv /opt/qerp-<version> /opt/qerp && cd /opt/qerp
   ```
2. Déposer le certificat :
   ```bash
   sudo mkdir -p certificats
   sudo cp mon-certificat.pem certificats/qerp.crt    # certificat du site, suivi des certificats intermédiaires
   sudo cp ma-cle.pem certificats/qerp.key            # clé, sans mot de passe
   ```
3. Installer, puis répondre à la question :
   ```bash
   sudo ./qerp.sh installer
   ```
4. **Créer tout de suite le premier compte** à l'adresse affichée : c'est l'administrateur, le seul qui ne demande pas d'invitation. Tant qu'il
   n'existe pas, toute personne du réseau peut le prendre.
5. Remplir la messagerie dans `reglages.env`, puis :
   ```bash
   sudo ./qerp.sh demarrer
   sudo ./qerp.sh controler
   ```
   Tous les points doivent être « ok ».
6. Dans QERP, **Paramètres → Rôles et autorisations → Invitations** : inviter les utilisateurs. Prévoir deux administrateurs.

Pour un simple essai sans certificat : `sudo ./qerp.sh installer --certificat-essai`. Le navigateur affichera une alerte et les clés d'accès ne
marcheront pas.

## 3. Chaque jour

| Commande (avec `sudo`) | Rôle |
|---|---|
| `./qerp.sh etat` | Ce qui tourne, fin du certificat, dernière sauvegarde |
| `./qerp.sh journaux api` | Derniers messages |
| `./qerp.sh demarrer` | Applique `reglages.env` et démarre |
| `./qerp.sh arreter` | Arrête tout ; les données restent |
| `./qerp.sh certificat` | Après le remplacement du certificat, sans coupure |

QERP redémarre seul avec le serveur.

## 4. Sauvegardes

Chaque nuit à 2 h : 7 jours, 4 semaines et 12 mois sont gardés. Une base abîmée n'est pas sauvegardée par-dessus une bonne. Chaque sauvegarde contient la base,
les pièces jointes et les clés de chiffrement.

- Mettre `QERP_SAUVEGARDES` sur **un autre disque** dès le départ : une sauvegarde sur le disque du serveur disparaît avec lui.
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

## 5. Mettre à jour

Décompresser le nouveau paquet **à côté** de l'installation, puis le lancer depuis son dossier :

```bash
cd /opt/qerp-<nouvelle version>
sudo ./qerp.sh mettre-a-jour /opt/qerp
```

Une sauvegarde est faite avant. QERP est fermé pendant quelques minutes. En cas d'échec, les commandes pour revenir à l'ancienne version
s'affichent.

## 6. Connexion des utilisateurs

Mots de passe, application d'authentification et clés d'accès marchent sans rien régler ici.

| Pour | Suivre |
|---|---|
| Active Directory ou LDAP | `QERP_IDENTITY_LDAP_HOSTS` dans `reglages.env`, puis **Paramètres → Sécurité des accès** |
| « Se connecter avec Windows » | Guide « Installer la connexion Windows » ; fichier de clés dans `secrets/` |
| Microsoft ou Google | Guide « Connexion Microsoft et Google » ; le serveur doit joindre Internet |
| ADFS, Keycloak, SAML | Guides « Connexion Microsoft et Google » et « SAML » |

Sans Internet, un téléphone ne peut pas servir de clé d'accès pour un ordinateur (code à scanner) : utiliser Windows Hello ou une clé USB.

## 7. Protection du serveur

- Ports ouverts : 80 et 443 seulement, et SSH pour les administrateurs du serveur. QERP n'en ouvre pas d'autre. Docker contourne le pare-feu local
  (`ufw`) : limiter l'accès depuis Internet sur le pare-feu du réseau.
- Installer les mises à jour de sécurité du système et de Docker.
- `reglages.env`, `certificats/`, `secrets/` et les sauvegardes sont des secrets.

## 8. Pour l'éditeur : construire le paquet

Sur un poste avec Docker et Internet, depuis le dépôt, à un commit vert de `main` :

```bash
bash infra/client/construire-paquet.sh 2027.1
```

Le paquet (`.tmp_paquet/qerp-2027.1.tar` et son empreinte) contient les programmes et l'outil, sans le code source. Essai complet avant envoi :
`sudo bash infra/client/essai.sh .tmp_paquet/qerp-2027.1`.
