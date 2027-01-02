#!/usr/bin/env bash
# Remet une sauvegarde complète en place. Appelé par qerp.sh, API arrêtée. La sauvegarde est d'abord restaurée dans une base à part :
# si elle est illisible, rien n'a changé. L'ancienne base est gardée sous le nom qerp_avant_restauration.
#   restaurer.sh <fichier sous /sauvegardes, ex. quotidien/qerp-V810-….dump> <dernière version de schéma connue, ex. 810>
set -euo pipefail
F="/sauvegardes/$1"; CONNUE="$2"; BASE_NOM="${F%.dump}"
case "$1" in *..*|/*) echo "Nom de sauvegarde refusé." >&2; exit 1;; *.dump) ;; *) echo "Choisir un fichier .dump." >&2; exit 1;; esac
[ -f "$F" ] && [ -f "$BASE_NOM.txt" ] || { echo "REFUS : sauvegarde ou manifeste .txt introuvable." >&2; exit 1; }
lire() { awk -F'|' -v k="$1" '$1==k {print $2; exit}' "$BASE_NOM.txt"; }
[ "$(sha256sum "$F" | cut -d' ' -f1)" = "$(lire SHA256)" ] || { echo "REFUS : fichier abîmé ou modifié depuis sa création." >&2; exit 1; }
VERSION="$(lire VERSION | tr -dc '0-9')"
[ "${VERSION:-0}" -le "$CONNUE" ] || { echo "REFUS : sauvegarde d'une version plus récente (V$VERSION). Mettre QERP à jour d'abord." >&2; exit 1; }

export PGOPTIONS='-c client_min_messages=warning'
ADMIN="${SITE_DB_URL%/*}/postgres"; NEUVE="${SITE_DB_URL%/*}/qerp_restauration"
a() { psql "$ADMIN" -X -q -At -v ON_ERROR_STOP=1 -c "$1"; }
echo "1/3 Restauration dans une base à part…"
psql "$ADMIN" -X -q -v ON_ERROR_STOP=1 -f /scripts/roles.sql
a 'DROP DATABASE IF EXISTS qerp_restauration WITH (FORCE)'; a 'CREATE DATABASE qerp_restauration TEMPLATE template0'
pg_restore --exit-on-error --no-password -d "$NEUVE" "$F"
echo "2/3 Contrôle d'intégrité…"
psql "$NEUVE" -X -q -v ON_ERROR_STOP=1 -f /scripts/sauvegarde/controle.sql | awk -F'|' '$1=="CONTROLE" && $4+0>0 {print "  ANOMALIE déjà présente dans la sauvegarde : " $2 " (" $3 ") : " $4}'
echo "3/3 Mise en place…"
if [ -f "$BASE_NOM.cles.tar" ]; then
  # Une clé différente rendrait illisibles les applications d'authentification : la sauvegarde et ses clés vont ensemble.
  T="$(mktemp -d)"; tar -xf "$BASE_NOM.cles.tar" -C "$T"
  mkdir -p /app/data/identity; PROPRIETAIRE="$(stat -c %u:%g /app/data)"
  cp -a "$T/identity/." /app/data/identity/; chown -R "$PROPRIETAIRE" /app/data/identity; rm -rf "$T"
fi
[ ! -d /sauvegardes/fichiers ] || { mkdir -p /app/data/files; cp -a /sauvegardes/fichiers/. /app/data/files/; chown -R "$(stat -c %u:%g /app/data)" /app/data/files; }
a 'DROP DATABASE IF EXISTS qerp_avant_restauration WITH (FORCE)'
a "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('qerp', 'qerp_restauration')" > /dev/null
a 'ALTER DATABASE qerp RENAME TO qerp_avant_restauration'; a 'ALTER DATABASE qerp_restauration RENAME TO qerp'
echo "OK : base restaurée (V$VERSION)."
