#!/usr/bin/env bash
# QERP sur le serveur d'un client. Sans argument : la liste des commandes. Guide : LISEZ-MOI.md.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
umask 077
dire() { printf '%s\n' "$@"; }
stop() { printf 'ARRÊT : %s\n' "$*" >&2; exit 1; }
VERSION="$(cat VERSION)"; SCHEMA="$(cat SCHEMA)"; export QERP_VERSION="$VERSION"
dc() { docker compose --env-file reglages.env -f compose.yml "$@"; }
reglage() { sed -n "s/^$1=//p" reglages.env | tail -1 | sed "s/^'\(.*\)'\$/\1/"; }
installe() { [ -f reglages.env ] || stop "QERP n'est pas installé dans ce dossier. Lancer ./qerp.sh installer"; }
outil() { dc run --rm --no-deps -T "$@"; }

aide() { cat <<'FIN'
  ./qerp.sh console                    TOUT faire dans un navigateur (--nouveau-code : mot de passe perdu ; --arreter)
  ./qerp.sh installer                  première installation (questions posées une à une)
  ./qerp.sh messagerie                 régler l'envoi des courriels, avec un vrai message d'essai
  ./qerp.sh etat                       ce qui tourne, certificat, dernière sauvegarde
  ./qerp.sh controler                  protections du site, vues de l'extérieur
  ./qerp.sh demarrer | arreter         appliquer reglages.env et démarrer, ou tout arrêter (les données restent)
  ./qerp.sh journaux [api|web|…]       derniers messages
  ./qerp.sh certificat                 après avoir remplacé certificats/qerp.crt et qerp.key
  ./qerp.sh sauvegarder [motif]        sauvegarde immédiate, gardée jusqu'à ce que vous la supprimiez
  ./qerp.sh sauvegardes                liste des sauvegardes
  ./qerp.sh restaurer <sauvegarde>     remettre une sauvegarde en place
  ./qerp.sh mettre-a-jour <dossier>    depuis le NOUVEAU paquet : mettre à jour l'installation de <dossier>
FIN
}

admis() { case "$1" in *"'"*|*$'\n'*|*'\') stop "Ni apostrophe, ni barre oblique inverse à la fin : reglages.env ne saurait pas garder cette valeur.";; esac; }
poser() { # nom, valeur : remplace la ligne, ou l'ajoute
  admis "$2"
  local t; t="$(mktemp -p .)"; N="$1" V="$2" awk 'BEGIN {n=ENVIRON["N"]; l=n "=\047" ENVIRON["V"] "\047"} index($0, n "=")==1 {if (!f++) print l; next} {print} END {if (!f) print l}' reglages.env > "$t"; mv "$t" reglages.env
}

prerequis() {
  command -v docker > /dev/null || stop "Docker n'est pas installé."
  docker info > /dev/null 2>&1 || stop "Docker ne répond pas : le démarrer, ou lancer cette commande avec sudo."
  docker compose version > /dev/null 2>&1 || stop "Docker Compose (version 2) manque."
  command -v openssl > /dev/null || stop "openssl manque."
  local m; m="$(awk '/MemTotal/ {print int($2/1048576 + 0.5)}' /proc/meminfo)"
  [ "$m" -ge 8 ] || dire "ATTENTION : $m Go de mémoire ; 8 Go sont recommandés."
}

images() {
  local i manque=0
  for i in "qerp-api:$VERSION" "qerp-web:$VERSION" "qerp-pdf:$VERSION" "qerp-outils:$VERSION" postgres:18.6-alpine; do
    docker image inspect "$i" > /dev/null 2>&1 || manque=1; done
  [ "$manque" = 1 ] || return 0
  [ -f images.tar.gz ] || stop "images.tar.gz manque dans ce dossier."
  dire "Contrôle et chargement des programmes (quelques minutes)…"
  sha256sum -c --quiet images.sha256 || stop "images.tar.gz est abîmé : recopier le paquet."
  docker load -q -i images.tar.gz > /dev/null
}

occupants() { ! command -v ss > /dev/null || ss -Htanp '( sport = :80 or sport = :443 )' 2>/dev/null | awk '{print "  " $1, $4, $6}' | sort -u; }

certificat() { # adresse
  local c=certificats/qerp.crt k=certificats/qerp.key
  [ -f "$c" ] && [ -f "$k" ] || stop "Il manque certificats/qerp.crt (certificat suivi de sa chaîne) ou certificats/qerp.key."
  openssl x509 -in "$c" -noout 2>/dev/null || stop "$c n'est pas un certificat PEM."
  [ "$(openssl x509 -in "$c" -noout -pubkey)" = "$(openssl pkey -in "$k" -passin pass: -pubout 2>/dev/null)" ] \
    || stop "qerp.key ne correspond pas à qerp.crt, ou elle est protégée par un mot de passe."
  openssl x509 -in "$c" -noout -checkhost "$1" | grep -q 'does match' || stop "Le certificat n'est pas fait pour $1."
  openssl x509 -in "$c" -noout -checkend 0 > /dev/null || stop "Le certificat a expiré."
  openssl x509 -in "$c" -noout -checkend 2592000 > /dev/null || dire "ATTENTION : le certificat expire dans moins de 30 jours."
}

demarrer() {
  installe; prerequis; images; certificat "$(reglage QERP_ADRESSE)"; mkdir -p secrets "$(sauvegardes_dossier)"
  # L'API lit secrets/ sous son propre compte, jamais root.
  chown -R "$(docker run --rm --entrypoint id "qerp-api:$VERSION" -u)" secrets 2>/dev/null || true
  dire "Démarrage (jusqu'à 10 minutes la première fois)…"
  dc up -d --wait --wait-timeout 1200 --remove-orphans || { dc ps -a; dire "Ports 80 et 443 :" "$(occupants)"; stop "QERP n'a pas démarré. Lire : ./qerp.sh journaux api"; }
}
sauvegardes_dossier() { local d; d="$(reglage QERP_SAUVEGARDES)"; printf '%s' "${d:-./sauvegardes}"; }

nom_adresse() { printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | sed -E 's#^https?://##; s#/+$##'; }

installer() {
  local adresse="" essai=non
  while [ $# -gt 0 ]; do case "$1" in
    --adresse) adresse="$2"; shift 2;;
    --certificat-essai) essai=oui; shift;;
    *) stop "Option inconnue : $1";; esac; done
  [ ! -f reglages.env ] || stop "QERP est déjà installé ici. Pour appliquer un réglage : ./qerp.sh demarrer"
  prerequis
  ! docker volume inspect qerp_base > /dev/null 2>&1 || stop "Une base QERP existe déjà sur ce serveur (volume qerp_base). Utiliser son dossier d'installation."
  local pris p; pris="$(occupants | grep LISTEN || true)"
  [ -n "$pris" ] || for p in 80 443; do ! (: < "/dev/tcp/127.0.0.1/$p") 2>/dev/null || pris="  port $p"; done # sans « ss »
  [ -z "$pris" ] || { dire "$pris"; stop "Les ports 80 et 443 doivent être libres : arrêter d'abord le programme qui les utilise (ci-dessus)."; }
  if [ -z "$adresse" ]; then
    dire "Adresse de QERP sur votre réseau, par exemple erp.societe.com."
    dire "Elle est définitive : les clés d'accès de vos utilisateurs y sont liées."
    read -r -p "Adresse : " adresse
  fi
  adresse="$(nom_adresse "$adresse")"
  [[ "$adresse" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$ ]] || stop "Il faut un nom complet comme erp.societe.com, pas une adresse IP ni un port."
  mkdir -p certificats secrets sauvegardes
  if [ "$essai" = oui ] && [ ! -f certificats/qerp.crt ]; then
    openssl req -x509 -newkey rsa:2048 -nodes -days 90 -subj "/CN=$adresse" -addext "subjectAltName=DNS:$adresse" \
      -keyout certificats/qerp.key -out certificats/qerp.crt 2>/dev/null
    dire "ATTENTION : certificat d'essai. Les navigateurs afficheront une alerte et refuseront les clés d'accès."
  fi
  certificat "$adresse"
  images
  sed -e "s/^QERP_ADRESSE=.*/QERP_ADRESSE=$adresse/" \
      -e "s/^QERP_DB_PASSWORD=.*/QERP_DB_PASSWORD=$(openssl rand -hex 24)/" \
      -e "s/^QERP_MIGRATION_DB_PASSWORD=.*/QERP_MIGRATION_DB_PASSWORD=$(openssl rand -hex 24)/" reglages.exemple.env > reglages.env
  demarrer
  dire "" "QERP est ouvert : https://$adresse" ""
  dire "À faire MAINTENANT : ouvrir cette adresse et créer le premier compte, celui de l'administrateur."
  dire "C'est le seul qui ne demande pas d'invitation : tant qu'il n'existe pas, toute personne du réseau peut le prendre."
  dire "Ensuite : ./qerp.sh messagerie, puis ./qerp.sh controler."
}

etat() {
  installe; dc ps --format 'table {{.Service}}\t{{.Status}}'
  dire "" "Version : $VERSION (base V$SCHEMA)" "Adresse : https://$(reglage QERP_ADRESSE)"
  dire "Certificat valable jusqu'au : $(openssl x509 -in certificats/qerp.crt -noout -enddate | cut -d= -f2)"
  local d; d="$(find "$(sauvegardes_dossier)" -name '*.dump' -printf '%T@ %TY-%Tm-%Td %TH:%TM  %f\n' 2>/dev/null | sort -n | tail -1 | cut -d' ' -f2-)"
  dire "Dernière sauvegarde : ${d:-AUCUNE}"
}

messagerie() {
  installe
  local h p u m="" f d n actuel; actuel="$(reglage QERP_SMTP_HOST)"
  dire "Serveur d'envoi de l'entreprise, par exemple smtp.office365.com ou smtp.gmail.com."
  read -r -p "Serveur${actuel:+ [$actuel]} : " h; h="${h:-$actuel}"; [[ "$h" =~ ^[A-Za-z0-9.-]+$ ]] || stop "Nom de serveur invalide."
  read -r -p "Port [587] (587 ou 465 : chiffré ; 25 : relais interne sans chiffrement) : " p; p="${p:-587}"; [[ "$p" =~ ^[0-9]+$ ]] || stop "Port invalide."
  read -r -p "Compte (vide si le relais n'en demande pas) : " u
  [ -z "$u" ] || { read -r -s -p "Mot de passe (il ne s'affiche pas) : " m; dire ""; }
  read -r -p "Adresse d'expédition${u:+ [$u]} : " f; f="${f:-$u}"
  read -r -p "Envoyer le message d'essai à : " d
  admis "$u"; admis "$m"; admis "$f"
  local chiffre=true; [ "$p" != 25 ] || chiffre=false
  QERP_SMTP_PASSWORD="$m" outil -e QERP_SMTP_PASSWORD -e QERP_SMTP_HOST="$h" -e QERP_SMTP_PORT="$p" -e QERP_SMTP_USERNAME="$u" -e QERP_SMTP_FROM="$f" -e QERP_SMTP_STARTTLS="$chiffre" \
    -e DESTINATAIRE="$d" -e QERP_ADRESSE="$(reglage QERP_ADRESSE)" outils node /scripts/messagerie.mjs || stop "Rien n'a été enregistré."
  poser QERP_SMTP_HOST "$h"; poser QERP_SMTP_PORT "$p"; poser QERP_SMTP_USERNAME "$u"; poser QERP_SMTP_PASSWORD "$m"; poser QERP_SMTP_FROM "$f"; poser QERP_SMTP_STARTTLS "$chiffre"
  demarrer; dire "Messagerie enregistrée. Vérifier que le message est bien arrivé, hors des indésirables."
}

controler() {
  installe
  # Le certificat du client est admis tel quel : ce contrôle ne dit pas si les postes le reconnaissent.
  outil -e NODE_EXTRA_CA_CERTS=/certs/qerp.crt -v "$PWD/certificats:/certs:ro" outils node /scripts/verifier-mise-en-ligne.mjs "https://$(reglage QERP_ADRESSE)"
}

sauvegarder() { installe; outil -e MOTIF="${1:-manuelle}" outils bash /scripts/sauvegarde/sauvegarder.sh; }
sauvegardes() { installe; (cd "$(sauvegardes_dossier)" && find . -name '*.dump' -printf '%T@ %TY-%Tm-%Td %TH:%TM  %P\n' | sort -rn | cut -d' ' -f2-); }

restaurer() {
  installe; [ $# -ge 1 ] || stop "Donner une sauvegarde de la liste : ./qerp.sh sauvegardes"
  [ -f "$(sauvegardes_dossier)/$1" ] || stop "Sauvegarde introuvable : $1"
  if [ "${2:-}" != --oui ]; then
    dire "Tout ce qui a été saisi depuis cette sauvegarde disparaîtra de QERP, pour toutes les sociétés."
    local r; read -r -p "Taper RESTAURER pour continuer : " r; [ "$r" = RESTAURER ] || stop "Rien n'a changé."
  fi
  dc stop web api sauvegarde; dc up -d --wait postgres
  if ! outil outils bash /scripts/restaurer.sh "$1" "$SCHEMA"; then demarrer; stop "Restauration refusée, l'installation est restée comme avant."; fi
  demarrer; dire "Restauration terminée. L'état d'avant est gardé dans la base qerp_avant_restauration, jusqu'à la prochaine restauration."
}

mettre_a_jour() {
  [ $# -eq 1 ] && [ -f "$1/reglages.env" ] || stop "Donner le dossier de l'installation actuelle."
  local cible; cible="$(readlink -f "$1")"; [ "$cible" != "$PWD" ] || stop "Lancer cette commande depuis le dossier du nouveau paquet."
  local avant schema; avant="$(cat "$cible/VERSION")"; schema="$(cat "$cible/SCHEMA")"
  [ "$SCHEMA" -ge "$schema" ] || stop "Ce paquet ($VERSION) est plus ancien que l'installation ($avant)."
  prerequis; images
  dire "Sauvegarde avant la mise à jour de $avant vers $VERSION…"
  "$cible/qerp.sh" sauvegarder "avant-$VERSION"
  local garde="$cible/versions/$avant"; mkdir -p "$garde"
  local f; for f in qerp.sh console.sh console.yml compose.yml VERSION SCHEMA LISEZ-MOI.md reglages.exemple.env postgres; do [ ! -e "$cible/$f" ] || cp -a "$cible/$f" "$garde/"; done
  cp -a qerp.sh console.sh console.yml compose.yml VERSION SCHEMA LISEZ-MOI.md reglages.exemple.env postgres "$cible/"
  if ! "$cible/qerp.sh" demarrer; then
    local avant_maj; avant_maj="$("$cible/qerp.sh" sauvegardes | awk '{print $3}' | grep -F -- "-avant-$VERSION.dump" | head -1)"
    dire "" "La mise à jour a échoué. Pour revenir à $avant, depuis $cible :"
    dire "  cp -a versions/$avant/. ." "  ./qerp.sh restaurer $avant_maj"
    exit 1
  fi
  [ ! -f "$cible/console/prive/compte.json" ] || "$cible/qerp.sh" console > /dev/null
  dire "QERP est en version $VERSION. Nouveaux réglages possibles : comparer reglages.exemple.env."
}

. ./console.sh

COMMANDE="${1:-aide}"; [ $# -eq 0 ] || shift
case "$COMMANDE" in
  installer) installer "$@";; demarrer) demarrer;; arreter) installe; dc down;; messagerie) messagerie;; etat) etat;; controler) controler;;
  journaux) installe; dc logs --tail 200 "$@";; certificat) installe; certificat "$(reglage QERP_ADRESSE)"; dc exec web nginx -s reload;;
  sauvegarder) sauvegarder "$@";; sauvegardes) sauvegardes;; restaurer) restaurer "$@";; mettre-a-jour) mettre_a_jour "$@";;
  console) console "$@";; agent) agent;; _demande) demande "$@";;
  aide|--help|-h) aide;; *) aide; stop "Commande inconnue : $COMMANDE";;
esac
