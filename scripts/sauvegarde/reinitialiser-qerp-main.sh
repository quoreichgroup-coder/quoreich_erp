#!/usr/bin/env bash
# Remet la pile de test qerp-main à zéro avant une campagne Playwright (politique de sauvegarde, point 8).
#
#   SOURCE_DB_URL=<Supabase, pooler 6543> [REFERENCE=<dump vide>] [CONFIRMER=oui] \
#     bash scripts/sauvegarde/reinitialiser-qerp-main.sh
#
# Étapes :
#   1. sauvegarde ponctuelle de la base actuelle (sauvegarder.sh, MOTIF=avant-reinitialisation) ;
#   2. base supprimée puis recréée vide ;
#   3. schéma : REFERENCE (pg_restore d'un dump vide à la version courante) si fourni, sinon
#      redémarrage de l'API, dont Flyway construit le schéma ; CREER_REFERENCE=oui enregistre
#      alors ce schéma vide comme référence pour les fois suivantes ;
#   4. les deux comptes de test (@quoreich-e2e.invalid) repris du nuage avec leur identifiant et
#      leur empreinte (scripts/identite/reprendre-comptes.sh) ;
#   5. société « E2E QUOREICH (sur site) » et second membre (scripts/e2e/*-sur-site.sql).
#
# Sans CONFIRMER=oui, le script affiche ce qu'il ferait et s'arrête. Il refuse toute base autre
# que qerp-main (jamais qerp_reel ni la pile de développement).
set -euo pipefail

CONTENEUR="${CONTENEUR:-qerp-main-postgres}"
API="${API:-qerp-main-api}"
BASE="${BASE:-qerp}"
PORT_HOTE="${PORT_HOTE:-55437}"
DOSSIER="${DOSSIER:-/c/Users/Abdouramane/QERP-backups/qerp-main}"
REFERENCE="${REFERENCE:-}"
CONFIRMER="${CONFIRMER:-non}"
: "${SOURCE_DB_URL:?SOURCE_DB_URL requis (Supabase, lecture des comptes de test)}"
export PGCLIENTENCODING=UTF8
ICI="$(cd "$(dirname "$0")" && pwd)"
RACINE="$(cd "$ICI/../.." && pwd)"

case "$CONTENEUR" in qerp-main-postgres) ;; *) echo "Refus : seul qerp-main-postgres peut être réinitialisé." >&2; exit 1 ;; esac
case "$BASE" in qerp_reel) echo "Refus : qerp_reel n'est jamais réinitialisée." >&2; exit 1 ;; esac
[ -z "$REFERENCE" ] || [ -f "$REFERENCE" ] || { echo "Référence introuvable : $REFERENCE" >&2; exit 1; }

psql_c() { docker exec -i "$CONTENEUR" psql -U postgres -X -q -v ON_ERROR_STOP=1 "$@"; }

# Identifiants des comptes de test dans le nuage (mêmes ids sur site).
ids=$(psql "$SOURCE_DB_URL" -X -q -At -v ON_ERROR_STOP=1 -c \
  "SELECT email || '|' || id FROM auth.users WHERE email IN ('e2e-lot3@quoreich-e2e.invalid','e2e-approbateur@quoreich-e2e.invalid')")
AUTEUR=$(printf '%s\n' "$ids" | sed -n 's/^e2e-lot3@[^|]*|//p')
APPROBATEUR=$(printf '%s\n' "$ids" | sed -n 's/^e2e-approbateur@[^|]*|//p')
[ -n "$AUTEUR" ] && [ -n "$APPROBATEUR" ] || { echo "Comptes de test introuvables dans le nuage." >&2; exit 1; }

echo "Cible : $CONTENEUR / base $BASE (port hôte $PORT_HOTE), API $API"
SCHEMA_SOURCE="${REFERENCE:-Flyway au redémarrage de l API}"; echo "Schéma : $SCHEMA_SOURCE"
echo "Comptes : auteur $AUTEUR, approbateur $APPROBATEUR"
if [ "$CONFIRMER" != oui ]; then echo "SIMULATION : rien n'est modifié. Relancer avec CONFIRMER=oui."; exit 0; fi

echo "1/5 Sauvegarde avant réinitialisation…"
CONTENEUR="$CONTENEUR" BASE="$BASE" DOSSIER="$DOSSIER" MOTIF=avant-reinitialisation FORCER=oui \
  bash "$ICI/sauvegarder.sh"

echo "2/5 Base $BASE vidée…"
psql_c -d postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$BASE' AND pid <> pg_backend_pid()" >/dev/null
psql_c -d postgres -c "DROP DATABASE IF EXISTS \"$BASE\"" -c "CREATE DATABASE \"$BASE\""

echo "3/5 Schéma…"
if [ -n "$REFERENCE" ]; then
  docker exec -i "$CONTENEUR" pg_restore -U postgres -d "$BASE" --no-owner --exit-on-error < "$REFERENCE"
  docker restart "$API" >/dev/null
else
  docker restart "$API" >/dev/null
fi
for _ in $(seq 1 90); do
  etat=$(docker inspect -f '{{.State.Health.Status}}' "$API" 2>/dev/null || echo absent)
  [ "$etat" = healthy ] && break; sleep 5
done
[ "$etat" = healthy ] || { echo "L'API $API n'est pas saine ($etat)." >&2; exit 1; }
VERSION=$(psql_c -d "$BASE" -At -c "SELECT 'V' || version FROM flyway_schema_history WHERE success AND version IS NOT NULL ORDER BY installed_rank DESC LIMIT 1")
echo "  schéma en $VERSION"
if [ -z "$REFERENCE" ] && [ "${CREER_REFERENCE:-non}" = oui ]; then
  mkdir -p "$DOSSIER/reference"
  docker exec "$CONTENEUR" pg_dump -U postgres -Fc "$BASE" > "$DOSSIER/reference/qerp-vide-$VERSION.dump"
  echo "  référence enregistrée : $DOSSIER/reference/qerp-vide-$VERSION.dump"
fi

echo "4/5 Comptes de test…"
SOURCE_DB_URL="$SOURCE_DB_URL" CIBLE_DB_URL="postgresql://postgres:postgres@localhost:$PORT_HOTE/$BASE" \
  FILTRE='%@quoreich-e2e.invalid' APPLIQUER=oui bash "$RACINE/scripts/identite/reprendre-comptes.sh"

echo "5/5 Société de test…"
psql_c -d "$BASE" -v user_id="$AUTEUR" --single-transaction -f - < "$RACINE/scripts/e2e/societe-sur-site.sql" >/dev/null
psql_c -d "$BASE" -v user_id="$AUTEUR" -v approver_id="$APPROBATEUR" --single-transaction -f - \
  < "$RACINE/scripts/e2e/approbateur-sur-site.sql" >/dev/null

psql_c -d "$BASE" -At -c "SELECT 'société : ' || name FROM tenants" -c "SELECT 'comptes : ' || count(*) FROM qerp_identity.accounts"
echo "OK : qerp-main prête pour les parcours sur site ($VERSION)."
