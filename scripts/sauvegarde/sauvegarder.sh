#!/usr/bin/env bash
# Sauvegarde d'une base QUOREICH sur site, sur le modèle de Sage 300 : contrôle d'intégrité d'abord,
# sauvegarde ensuite, rotation enfin. Une base en anomalie n'est PAS sauvegardée par-dessus une bonne :
# le script s'arrête (code 2) et garde les sauvegardes existantes.
#
#   CONTENEUR=qerp-main-postgres BASE=qerp DOSSIER=/c/Users/.../QERP-backups/qerp-main \
#   [MOTIF=avant-migration] [FORCER=oui] bash scripts/sauvegarde/sauvegarder.sh
#
# - CONTENEUR et BASE, ou SITE_DB_URL (voir acces.sh).
# - DOSSIER : hors dépôt (les sauvegardes contiennent des données réelles). Sous-dossiers :
#     quotidien/ (7 gardées), hebdomadaire/ (4, le dimanche), mensuel/ (12, le 1er), ponctuel/ (jamais
#     supprimées : MOTIF donné = sauvegarde avant migration, déploiement, clôture ou script de correction).
# - DONNEES=<données de l'API> : chez un client, garde aussi les pièces jointes (copie cumulée dans fichiers/, elles ne changent
#   jamais) et, avec chaque sauvegarde, les clés de l'identité et REGLAGES (<nom>.cles.tar : un SECRET, autant que la base).
# - FORCER=oui : sauvegarde même si le contrôle trouve des anomalies (fichier suffixé -ANOMALIES).
# Chaque sauvegarde a son manifeste .txt : version du schéma, contrôles, volumes, SHA-256 du fichier.
set -euo pipefail

: "${DOSSIER:?DOSSIER requis (hors dépôt)}"
MOTIF="${MOTIF:-}"
FORCER="${FORCER:-non}"
ICI="$(cd "$(dirname "$0")" && pwd)"
. "$ICI/acces.sh"; exiger_acces_site
HORODATAGE="$(date +%Y%m%d-%H%M%S)"

case "$DOSSIER" in
  "$(git -C "$ICI" rev-parse --show-toplevel 2>/dev/null || echo /nulle-part)"*)
    echo "REFUS : DOSSIER est dans le dépôt ; les sauvegardes contiennent des données réelles." >&2; exit 1;;
esac

[ -z "${DONNEES:-}" ] || umask 077
mkdir -p "$DOSSIER"/{quotidien,hebdomadaire,mensuel,ponctuel}
CONTROLE="$(mktemp)"; trap 'rm -f "$CONTROLE"' EXIT

echo "1/3 Contrôle d'intégrité de $BASE…"
psql_site -f - \
  < "$ICI/controle.sql" > "$CONTROLE"
ANOMALIES="$(awk -F'|' '$1=="CONTROLE" && $4+0>0 {n+=$4} END {print n+0}' "$CONTROLE")"
VERSION="$(awk -F'|' '$1=="VERSION" {print $2}' "$CONTROLE")"
awk -F'|' '$1=="CONTROLE" && $4+0>0 {print "  ANOMALIE " $2 " (" $3 ") : " $4}' "$CONTROLE"

SUFFIXE=""
if [ "$ANOMALIES" -gt 0 ]; then
  if [ "$FORCER" != "oui" ]; then
    echo "REFUS : $ANOMALIES anomalie(s). Corriger, ou relancer avec FORCER=oui (fichier marqué -ANOMALIES)." >&2
    exit 2
  fi
  SUFFIXE="-ANOMALIES"
fi

if [ -n "$MOTIF" ]; then
  CIBLE="$DOSSIER/ponctuel"; NOM="$BASE-$VERSION-$HORODATAGE-${MOTIF//[^a-zA-Z0-9_-]/_}$SUFFIXE"
else
  CIBLE="$DOSSIER/quotidien"; NOM="$BASE-$VERSION-$HORODATAGE$SUFFIXE"
fi

echo "2/3 Sauvegarde ($VERSION) vers $CIBLE/$NOM.dump…"
pg_dump_site > "$CIBLE/$NOM.dump.part"
mv "$CIBLE/$NOM.dump.part" "$CIBLE/$NOM.dump"
if [ -n "${DONNEES:-}" ]; then
  # Après la base : tout fichier qu'elle cite est déjà écrit.
  # Ne rien créer dans DONNEES : un dossier à notre nom serait fermé à l'API.
  mkdir -p "$DOSSIER/fichiers"; [ ! -d "$DONNEES/files" ] || cp -au "$DONNEES/files/." "$DOSSIER/fichiers/"
  LOT="$(mktemp -d)"; cp -a "$DONNEES/identity" "$LOT/identity"; [ -z "${REGLAGES:-}" ] || cp "$REGLAGES" "$LOT/reglages.env"
  tar -cf "$CIBLE/$NOM.cles.tar" -C "$LOT" .; rm -rf "$LOT"; chmod 600 "$CIBLE/$NOM.cles.tar"
fi
EMPREINTE="$(sha256sum "$CIBLE/$NOM.dump" | cut -d' ' -f1)"
{
  echo "BASE|$BASE"; echo "CONTENEUR|${CONTENEUR:-connexion directe}"; echo "DATE|$HORODATAGE"; echo "MOTIF|${MOTIF:-quotidien}"
  echo "SHA256|$EMPREINTE"; echo "TAILLE|$(stat -c %s "$CIBLE/$NOM.dump")"
  cat "$CONTROLE"
} > "$CIBLE/$NOM.txt"

echo "3/3 Rotation…"
if [ -z "$MOTIF" ]; then
  [ "$(date +%u)" = 7 ] && cp "$CIBLE/$NOM".* "$DOSSIER/hebdomadaire/" 2>/dev/null || true
  [ "$(date +%d)" = 01 ] && cp "$CIBLE/$NOM".* "$DOSSIER/mensuel/" 2>/dev/null || true
  garder() { # $1 dossier, $2 nombre gardé : supprime les plus anciennes de CETTE base seulement
    ls -1t "$1/$BASE"-*.dump 2>/dev/null | tail -n +"$(( $2 + 1 ))" | while read -r f; do
      rm -f -- "$f" "${f%.dump}.txt" "${f%.dump}.cles.tar"; echo "  supprimée : $(basename "$f")"; done || true; }
  garder "$DOSSIER/quotidien" 7; garder "$DOSSIER/hebdomadaire" 4; garder "$DOSSIER/mensuel" 12
fi
echo "OK : $CIBLE/$NOM.dump (SHA-256 $EMPREINTE)"
