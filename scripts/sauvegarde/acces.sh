# Accès à une base SUR SITE, commun aux trois scripts (à sourcer). Deux modes :
#   CONTENEUR=<postgres> BASE=<base>      depuis le poste : psql et pg_dump dans le conteneur (docker exec) ;
#   SITE_DB_URL=postgresql://…/<base>     depuis le service de sauvegarde : connexion directe, sans Docker. Lui donner
#                                         le socket Docker reviendrait à lui donner l'hôte. Fichiers joints : FICHIERS=<dossier>.
CONTENEUR="${CONTENEUR:-}"; SITE_DB_URL="${SITE_DB_URL:-}"; FICHIERS="${FICHIERS:-}"
exiger_acces_site() {
  if [ -n "$CONTENEUR" ] && [ -n "$SITE_DB_URL" ]; then echo "Donner CONTENEUR ou SITE_DB_URL, pas les deux." >&2; exit 1; fi
  if [ -n "$SITE_DB_URL" ]; then BASE="$(psql "$SITE_DB_URL" -X -At -c 'SELECT current_database()')"
  elif [ -z "$CONTENEUR" ] || [ -z "${BASE:-}" ]; then echo "Donner CONTENEUR et BASE, ou SITE_DB_URL." >&2; exit 1; fi
}
psql_site() { if [ -n "$SITE_DB_URL" ]; then psql "$SITE_DB_URL" -X -q -v ON_ERROR_STOP=1 "$@"; else docker exec -i "$CONTENEUR" psql -U postgres -d "$BASE" -X -q -v ON_ERROR_STOP=1 "$@"; fi; }
pg_dump_site() { if [ -n "$SITE_DB_URL" ]; then pg_dump -Fc -d "$SITE_DB_URL"; else docker exec "$CONTENEUR" pg_dump -U postgres -Fc -d "$BASE"; fi; }
