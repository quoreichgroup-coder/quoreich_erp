#!/usr/bin/env bash
# Dump d'UNE société (modèle Sage 300 « Database Dump ») : une archive rechargée par charger-societe.sh dans une base
# à la même version. LECTURE SEULE de la source : une transaction REPEATABLE READ, annulée à la fin.
#
#   SOCIETE=<uuid> DOSSIER=<hors dépôt> CONTENEUR=qerp-main-postgres BASE=qerp [API=qerp-main-api] \
#     bash scripts/sauvegarde/dump-societe.sh
#   (sans Docker : SITE_DB_URL et FICHIERS à la place de CONTENEUR / BASE / API, voir acces.sh)
#   SOCIETE=<uuid> DOSSIER=<hors dépôt> SOURCE_DB_URL=<Supabase, pooler 6543> bash scripts/sauvegarde/dump-societe.sh
#
# - Refuse une société en anomalie (écritures déséquilibrées, piste d'audit rompue) ; FORCER=oui l'accepte en le notant.
# - API : conteneur dont /app/data/files contient les pièces jointes. Sans lui, ou depuis le nuage (buckets), les
#   fichiers ne sont PAS dans l'archive : le manifeste et le message final le disent.
# - COMPTES=oui : écrit À PART les comptes de connexion des membres (empreintes bcrypt), jamais dans l'archive (D2).
set -euo pipefail
: "${SOCIETE:?SOCIETE requise (uuid)}"; : "${DOSSIER:?DOSSIER requis (hors dépôt)}"
BASE="${BASE:-qerp}"; SOURCE_DB_URL="${SOURCE_DB_URL:-}"; API="${API:-}"
FORCER="${FORCER:-non}"; COMPTES="${COMPTES:-non}"
[[ "$SOCIETE" =~ ^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ ]] || { echo "SOCIETE : uuid attendu." >&2; exit 1; }
export PGCLIENTENCODING=UTF8 MSYS_NO_PATHCONV=1
ICI="$(cd "$(dirname "$0")" && pwd)"; . "$ICI/acces.sh"
if [ -z "$SOURCE_DB_URL" ]; then exiger_acces_site
elif [ -n "$CONTENEUR$SITE_DB_URL" ]; then echo "SOURCE_DB_URL (nuage) exclut CONTENEUR et SITE_DB_URL." >&2; exit 1; fi
mkdir -p "$DOSSIER"; DOSSIER="$(cd "$DOSSIER" && pwd)"
case "$DOSSIER/" in "$(cd "$ICI/../.." && pwd)"/*) echo "REFUS : DOSSIER est dans le dépôt ; l'archive contient des données réelles." >&2; exit 1;; esac

TRAVAIL="$(mktemp -d "$DOSSIER/.dump-XXXXXX")"; DISTANT=""
nettoyer() { rm -rf "$TRAVAIL"; [ -z "$DISTANT" ] || docker exec "$CONTENEUR" rm -rf "$DISTANT" 2>/dev/null || true; }
trap nettoyer EXIT
umask 077; mkdir -p "$TRAVAIL/a/tables"
if [ -z "$SOURCE_DB_URL" ]; then sql() { psql_site -At -F $'\t' -v societe="$SOCIETE" "$@"; }; fi
if [ -n "$CONTENEUR" ]; then
  DISTANT="$(docker exec "$CONTENEUR" mktemp -d /tmp/dump-societe-XXXXXX)"; VERS="$DISTANT"
else
  [ -z "$SOURCE_DB_URL" ] || sql() { psql "$SOURCE_DB_URL" -X -q -At -F $'\t' -v ON_ERROR_STOP=1 -v societe="$SOCIETE" "$@"; }
  VERS="$(cygpath -m "$TRAVAIL/a/tables" 2>/dev/null || echo "$TRAVAIL/a/tables")"
fi

echo "1/4 Société, version et plan…"
NOM="$(sql <<< "SELECT name FROM public.tenants WHERE id = :'societe';" | tr -d '\r')"
[ -n "$NOM" ] || { echo "Société $SOCIETE introuvable." >&2; exit 1; }
if [ -z "$SOURCE_DB_URL" ]; then
  VERSION="$(sql <<< "SELECT 'V' || max(version::int) FROM public.flyway_schema_history WHERE success AND version ~ '^[0-9]+\$';" | tr -d '\r')"
else
  VERSION="$(sql <<< "SELECT filename FROM qerp_deploy.applied_migrations;" | tr -d '\r' | node "$(cygpath -m "$ICI" 2>/dev/null || echo "$ICI")/version-schema.mjs")"
fi
{ echo "BEGIN;"; cat "$ICI/plan-societe.sql"
  echo "SELECT tbl, cols, types, replace(cond, '%A%', 't') FROM _plan ORDER BY tbl COLLATE \"C\"; ROLLBACK;"; } | sql | tr -d '\r' > "$TRAVAIL/plan.tsv"
[ "$(wc -l < "$TRAVAIL/plan.tsv")" -gt 0 ] || { echo "Plan vide." >&2; exit 1; }
cut -f1-3 "$TRAVAIL/plan.tsv" > "$TRAVAIL/a/structure.tsv"
echo "  « $NOM » en $VERSION, $(wc -l < "$TRAVAIL/a/structure.tsv") tables"

echo "2/4 Export (une seule photo de la base)…"
{ echo "BEGIN ISOLATION LEVEL REPEATABLE READ;"; cat "$ICI/plan-societe.sql"
  awk -F'\t' -v d="$VERS" '{printf "\\copy (SELECT %s FROM %s t WHERE %s) TO '\''%s/%s.copy'\''\n", $2, $1, $4, d, $1}' "$TRAVAIL/plan.tsv"
  cat <<'SQL'
SELECT 'ANOMALIE', code, n FROM pg_temp.anomalies();
SELECT 'TABLE', tbl, lignes, empreinte FROM pg_temp.constat();
SELECT 'UTILISATEUR', u FROM pg_temp.utilisateurs() u;
-- Profils d'import communs à toutes les sociétés : leur identifiant est tiré au sort dans chaque base, leur code non.
SELECT 'PROFIL', id, code FROM public.import_profiles WHERE tenant_id IS NULL;
SELECT 'SEQUENCE', schemaname || '.' || sequencename, coalesce(last_value, 0) FROM pg_sequences WHERE schemaname IN ('public', 'qerp_capabilities');
SELECT 'FICHIER', f FROM (SELECT storage_path FROM public.document_attachments WHERE tenant_id = :'societe'::uuid
  UNION SELECT storage_path FROM public.issued_documents WHERE tenant_id = :'societe'::uuid
  UNION SELECT receipt_path FROM public.expense_lines WHERE tenant_id = :'societe'::uuid) x(f) WHERE f IS NOT NULL ORDER BY 1;
ROLLBACK;
SQL
} | sql | tr -d '\r' | grep -E $'^(ANOMALIE|TABLE|UTILISATEUR|SEQUENCE|FICHIER|PROFIL)\t' > "$TRAVAIL/a/constat.tsv"
[ "$(grep -c $'^TABLE\t' "$TRAVAIL/a/constat.tsv")" = "$(wc -l < "$TRAVAIL/a/structure.tsv")" ] || { echo "Export incomplet." >&2; exit 1; }
[ -z "$DISTANT" ] || docker cp -q "$CONTENEUR:$DISTANT/." "$(cygpath -m "$TRAVAIL/a/tables" 2>/dev/null || echo "$TRAVAIL/a/tables")"
ANOMALIES="$(awk -F'\t' '$1=="ANOMALIE" {n+=$3} END {print n+0}' "$TRAVAIL/a/constat.tsv")"
if [ "$ANOMALIES" -gt 0 ]; then
  awk -F'\t' '$1=="ANOMALIE" && $3>0 {print "  ANOMALIE " $2 " : " $3}' "$TRAVAIL/a/constat.tsv"
  [ "$FORCER" = oui ] || { echo "REFUS : société en anomalie (FORCER=oui pour l'exporter quand même)." >&2; exit 2; }
fi

echo "3/4 Fichiers…"
CITES="$(grep -c $'^FICHIER\t' "$TRAVAIL/a/constat.tsv" || true)"; COPIES=0; MANQUANTS=0
if [ "$CITES" -gt 0 ] && [ -n "$API$FICHIERS" ]; then
  mkdir -p "$TRAVAIL/a/fichiers"
  if [ -n "$FICHIERS" ]; then cp -r "$FICHIERS/$SOCIETE" "$TRAVAIL/a/fichiers/" || true
  else docker cp -q "$API:/app/data/files/$SOCIETE" "$(cygpath -m "$TRAVAIL/a/fichiers" 2>/dev/null || echo "$TRAVAIL/a/fichiers")/" || true; fi
  while IFS=$'\t' read -r _ f; do if [ -f "$TRAVAIL/a/fichiers/$f" ]; then COPIES=$((COPIES+1)); else MANQUANTS=$((MANQUANTS+1)); fi
  done < <(grep $'^FICHIER\t' "$TRAVAIL/a/constat.tsv")
fi
[ -n "$API$FICHIERS" ] || MANQUANTS="$CITES"

echo "4/4 Archive…"
HORODATAGE="$(date +%Y%m%d-%H%M%S)"
SLUG="$(printf '%s' "$NOM" | LC_ALL=C tr -cs 'a-zA-Z0-9' '-' | sed 's/^-*//;s/-*$//' | tr 'A-Z' 'a-z')"
ARCHIVE="$DOSSIER/societe-${SLUG:-sans-nom}-$VERSION-$HORODATAGE"
{ printf 'FORMAT\t1\nSOCIETE\t%s\nNOM\t%s\nVERSION\t%s\nDATE\t%s\n' "$SOCIETE" "$NOM" "$VERSION" "$HORODATAGE"
  printf 'ANOMALIES\t%s\nFICHIERS_CITES\t%s\nFICHIERS_COPIES\t%s\nFICHIERS_MANQUANTS\t%s\n' "$ANOMALIES" "$CITES" "$COPIES" "$MANQUANTS"; } > "$TRAVAIL/a/manifeste.tsv"
( cd "$TRAVAIL/a" && find . -type f ! -name SOMMES | LC_ALL=C sort | tr '\n' '\0' | xargs -0 sha256sum > ../SOMMES && mv ../SOMMES SOMMES )
tar -C "$TRAVAIL/a" -czf "$ARCHIVE.tar.gz.part" . && mv "$ARCHIVE.tar.gz.part" "$ARCHIVE.tar.gz"
( cd "$DOSSIER" && sha256sum "$(basename "$ARCHIVE").tar.gz" > "$ARCHIVE.sha256" )

if [ "$COMPTES" = oui ]; then
  if [ -z "$SOURCE_DB_URL" ]; then
    sql <<< "COPY (SELECT a.user_id, a.email, a.password_hash, a.email_confirmed_at, p.full_name, a.created_at FROM qerp_identity.accounts a JOIN public.profiles p ON p.id = a.user_id WHERE p.tenant_id = :'societe'::uuid) TO STDOUT WITH (FORMAT csv);"
  else
    sql <<< "COPY (SELECT u.id, lower(btrim(u.email)), u.encrypted_password, u.email_confirmed_at, p.full_name, u.created_at FROM auth.users u JOIN public.profiles p ON p.id = u.id WHERE p.tenant_id = :'societe'::uuid AND u.deleted_at IS NULL AND u.encrypted_password ~ '^\\\$2[aby]\\\$[0-9]{2}\\\$.{53}\$') TO STDOUT WITH (FORMAT csv);"
  fi | tr -d '\r' > "$ARCHIVE.comptes.csv"
  echo "Comptes de connexion (SECRET, empreintes) : $ARCHIVE.comptes.csv ($(wc -l < "$ARCHIVE.comptes.csv") compte(s))"
fi
LIGNES="$(awk -F'\t' '$1=="TABLE" {n+=$3} END {print n+0}' "$TRAVAIL/a/constat.tsv")"
[ "$MANQUANTS" -eq 0 ] || echo "ATTENTION : $MANQUANTS fichier(s) cité(s) par la société ne sont PAS dans l'archive."
echo "OK : $ARCHIVE.tar.gz ($LIGNES lignes, $COPIES fichier(s), $ANOMALIES anomalie(s))"
