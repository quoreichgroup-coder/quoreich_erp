#!/usr/bin/env bash
# Load d'UNE société (modèle Sage 300 « Database Load ») depuis une archive de dump-societe.sh.
#
#   ARCHIVE=<...tar.gz> CONTENEUR=<postgres> BASE=<base> [API=<api>] [COMPTES=<...comptes.csv>] \
#     [SAUVEGARDES=<dossier hors dépôt> APPLIQUER=oui NOM='<nom exact>'] bash scripts/sauvegarde/charger-societe.sh
#
# Sans Docker : SITE_DB_URL et FICHIERS à la place de CONTENEUR / BASE / API (voir acces.sh).
# SOCIETE=<uuid> (facultatif) : refuse toute archive d'une autre société.
#
# SIMULATION PAR DÉFAUT : tout est chargé et contrôlé, puis annulé. APPLIQUER=oui exige NOM (le nom exact de la société)
# et SAUVEGARDES : la base est d'abord sauvegardée entière (sauvegarder.sh).
#
# Décision D1 (20/12/2026, modèle Sage 300) : même version de schéma, sinon refus ; si la société existe déjà dans la
# cible, ses données sont REMPLACÉES (jamais fusionnées) ; les autres sociétés ne sont pas touchées ; les numéros et la
# piste d'audit sont gardés, et le chargement est refusé si l'un d'eux est pris par une autre société.
# Décision D2 : rôles et affectations suivent la société ; les comptes de connexion seulement avec COMPTES.
# Cible sur site uniquement : le nuage a sa propre table auth.users, un chargement y est refusé dans ce lot.
#
# Les déclencheurs sont neutralisés (sinon tout serait recomptabilisé et renuméroté). PostgreSQL ne contrôle alors plus
# les clés étrangères : le script les vérifie toutes lui-même avant d'enregistrer.
set -euo pipefail
: "${ARCHIVE:?ARCHIVE requise}"
API="${API:-}"; COMPTES="${COMPTES:-}"; APPLIQUER="${APPLIQUER:-non}"
export PGCLIENTENCODING=UTF8 MSYS_NO_PATHCONV=1
ICI="$(cd "$(dirname "$0")" && pwd)"; . "$ICI/acces.sh"; exiger_acces_site
natif() { cygpath -m "$1" 2>/dev/null || echo "$1"; }
[ -f "$ARCHIVE" ] || { echo "Archive introuvable : $ARCHIVE" >&2; exit 1; }
[ -z "$COMPTES" ] || [ -f "$COMPTES" ] || { echo "Fichier de comptes introuvable : $COMPTES" >&2; exit 1; }
if [ "$APPLIQUER" = oui ]; then : "${SAUVEGARDES:?SAUVEGARDES requis (dossier de sauvegarde, hors dépôt)}"; fi

umask 077; TRAVAIL="$(mktemp -d)"; DISTANT=""
nettoyer() { rm -rf "$TRAVAIL"; [ -z "$DISTANT" ] || docker exec -u root "$CONTENEUR" rm -rf "$DISTANT" 2>/dev/null || true; }
trap nettoyer EXIT

echo "1/5 Archive…"
tar -C "$TRAVAIL" -xzf "$ARCHIVE"
( cd "$TRAVAIL" && sha256sum -c SOMMES > /dev/null ) || { echo "REFUS : archive altérée." >&2; exit 1; }
[ "$(find "$TRAVAIL" -type f ! -name SOMMES | wc -l)" = "$(wc -l < "$TRAVAIL/SOMMES")" ] || { echo "REFUS : fichier non déclaré dans l'archive." >&2; exit 1; }
lire() { awk -F'\t' -v k="$1" '$1==k {print $2}' "$TRAVAIL/manifeste.tsv"; }
[ "$(lire FORMAT)" = 1 ] || { echo "REFUS : format d'archive inconnu." >&2; exit 1; }
ATTENDUE="${SOCIETE:-}"; SOCIETE="$(lire SOCIETE)"; NOM_ARCHIVE="$(lire NOM)"; VERSION="$(lire VERSION)"
[[ "$SOCIETE" =~ ^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ ]] || { echo "REFUS : manifeste invalide." >&2; exit 1; }
[ -z "$ATTENDUE" ] || [ "$ATTENDUE" = "$SOCIETE" ] || { echo "REFUS : l'archive est celle d'une autre société ($SOCIETE)." >&2; exit 1; }
if [ "$APPLIQUER" = oui ] && [ "${NOM:-}" != "$NOM_ARCHIVE" ]; then echo "REFUS : NOM doit valoir exactement « $NOM_ARCHIVE »." >&2; exit 1; fi
sql() { psql_site -At -F $'\t' -v societe="$SOCIETE" "$@"; }

echo "2/5 Version et structure de la cible…"
CIBLE="$(sql <<< "SELECT 'V' || max(version::int) FROM public.flyway_schema_history WHERE success AND version ~ '^[0-9]+\$';" | tr -d '\r')"
[ "$CIBLE" = "$VERSION" ] || { echo "REFUS : archive en $VERSION, base en $CIBLE. Mettre les deux à la même version." >&2; exit 1; }
{ echo "BEGIN;"; cat "$ICI/plan-societe.sql"; echo "SELECT tbl, cols, types FROM _plan ORDER BY tbl COLLATE \"C\"; ROLLBACK;"; } | sql | tr -d '\r' > "$TRAVAIL/cible.tsv"
diff "$TRAVAIL/structure.tsv" "$TRAVAIL/cible.tsv" > "$TRAVAIL/ecart" || { echo "REFUS : structure différente malgré la même version :" >&2; cut -c1-200 "$TRAVAIL/ecart" | head -10 >&2; exit 1; }
EXISTE="$(sql <<< "SELECT name FROM public.tenants WHERE id = :'societe';" | tr -d '\r')"
# Le nom de l'archive ne prouve rien : c'est la société remplacée, dans la cible, qui doit porter ce nom.
[ -z "$EXISTE" ] || [ "$EXISTE" = "$NOM_ARCHIVE" ] || { echo "REFUS : cette base connaît la société $SOCIETE sous le nom « $EXISTE », l'archive sous « $NOM_ARCHIVE »." >&2; exit 1; }
[ -n "$EXISTE" ] && echo "  « $EXISTE » existe déjà : ses données seront REMPLACÉES" || echo "  « $NOM_ARCHIVE » : nouvelle société dans cette base"

if [ "$APPLIQUER" = oui ]; then
  echo "3/5 Sauvegarde de la base cible…"
  CONTENEUR="$CONTENEUR" SITE_DB_URL="$SITE_DB_URL" BASE="$BASE" DOSSIER="$SAUVEGARDES" MOTIF=avant-chargement-societe FORCER=oui bash "$ICI/sauvegarder.sh"
else echo "3/5 Simulation : pas de sauvegarde"; fi

echo "4/5 Chargement et contrôles…"
if [ -n "$CONTENEUR" ]; then DISTANT="$(docker exec "$CONTENEUR" mktemp -d /tmp/charger-societe-XXXXXX)"; LU="$DISTANT"; else LU="$(natif "$TRAVAIL/tables")"; fi
grep $'^TABLE\t' "$TRAVAIL/constat.tsv" | cut -f2- > "$TRAVAIL/tables/_attendu"
grep $'^UTILISATEUR\t' "$TRAVAIL/constat.tsv" | cut -f2- > "$TRAVAIL/tables/_utilisateurs" || true
grep $'^SEQUENCE\t' "$TRAVAIL/constat.tsv" | cut -f2- > "$TRAVAIL/tables/_sequences" || true
grep $'^PROFIL\t' "$TRAVAIL/constat.tsv" | cut -f2- > "$TRAVAIL/tables/_profils_import" || true
if [ -n "$CONTENEUR" ]; then
  docker cp -q "$(natif "$TRAVAIL/tables")/." "$CONTENEUR:$DISTANT"
  docker exec -u root "$CONTENEUR" chown -R postgres "$DISTANT"
fi
{ echo "BEGIN;"; cat "$ICI/plan-societe.sql"
  cat <<SQL
CREATE TEMP TABLE _attendu (tbl text, lignes bigint, empreinte text) ON COMMIT DROP;
CREATE TEMP TABLE _utilisateurs (id uuid) ON COMMIT DROP;
CREATE TEMP TABLE _sequences (nom text, valeur bigint) ON COMMIT DROP;
CREATE TEMP TABLE _profils_import (ancien uuid, code text) ON COMMIT DROP;
CREATE TEMP TABLE _avant (tbl text, lignes bigint) ON COMMIT DROP;
CREATE TEMP TABLE _profils (LIKE public.profiles) ON COMMIT DROP;
\\copy _attendu FROM '$LU/_attendu'
\\copy _utilisateurs FROM '$LU/_utilisateurs'
\\copy _sequences FROM '$LU/_sequences'
\\copy _profils_import FROM '$LU/_profils_import'
SQL
  awk -F'\t' -v d="$LU" '$1=="public.profiles" {printf "\\copy _profils (%s) FROM '\''%s/public.profiles.copy'\''\n", $2, d}' "$TRAVAIL/structure.tsv"
  cat <<'SQL'
SET LOCAL session_replication_role = replica;
DO $vider$
DECLARE _p record; _n bigint; _pris text;
BEGIN
  SELECT string_agg(p.id::text, ', ') INTO _pris FROM public.profiles p JOIN _profils a ON a.id = p.id
   WHERE p.tenant_id IS NOT NULL AND p.tenant_id <> current_setting('qerp.societe')::uuid;
  IF _pris IS NOT NULL THEN RAISE EXCEPTION 'Utilisateur(s) déjà membre(s) d''une autre société de cette base : %', _pris; END IF;
  -- Un membre absent de l'archive garde son compte, sans société (comme supprimer-societe.sql).
  UPDATE public.profiles SET tenant_id = NULL WHERE tenant_id = current_setting('qerp.societe')::uuid AND id NOT IN (SELECT id FROM _profils);
  DELETE FROM public.profiles WHERE id IN (SELECT id FROM _profils);
  FOR _p IN SELECT * FROM _plan ORDER BY niveau DESC, tbl LOOP
    EXECUTE format('DELETE FROM %s t WHERE %s', _p.tbl, replace(_p.cond, '%A%', 't'));
  END LOOP;
  FOR _p IN SELECT * FROM _plan LOOP
    EXECUTE format('INSERT INTO _avant SELECT %L, count(*) FROM %s', _p.tbl, _p.tbl);
  END LOOP;
END $vider$;
INSERT INTO auth.users (id) SELECT id FROM _utilisateurs ON CONFLICT (id) DO NOTHING;
SQL
  awk -F'\t' -v d="$LU" '{printf "\\copy %s (%s) FROM '\''%s/%s.copy'\''\n", $1, $2, d, $1}' "$TRAVAIL/structure.tsv"
  cat <<'SQL'
SELECT count(setval(s.nom::regclass, s.valeur)) FROM _sequences s JOIN pg_sequences q ON q.schemaname || '.' || q.sequencename = s.nom
 WHERE s.valeur > coalesce(q.last_value, 0) \gset seq_
DO $controles$
DECLARE _r record; _n bigint; _e text := '';
BEGIN
  FOR _r IN SELECT coalesce(a.tbl, c.tbl) AS tbl, a.lignes AS la, c.lignes AS lc FROM _attendu a FULL JOIN pg_temp.constat() c USING (tbl)
             WHERE (a.lignes, a.empreinte) IS DISTINCT FROM (c.lignes, c.empreinte) LOOP
    _e := _e || format(E'\n  %s : %s ligne(s) attendue(s), %s chargée(s), contenu différent', _r.tbl, _r.la, _r.lc);
  END LOOP;
  -- Le constat ne voit que les lignes de la société : une ligne d'une autre société, glissée dans l'archive, se voit au total.
  FOR _r IN SELECT c.tbl, a.lignes + c.lignes AS attendu FROM _avant a JOIN pg_temp.constat() c USING (tbl) LOOP
    EXECUTE format('SELECT count(*) - $1 FROM %s', _r.tbl) INTO _n USING _r.attendu;
    IF _n <> 0 THEN _e := _e || format(E'\n  %s : %s ligne(s) étrangère(s) à la société dans l''archive', _r.tbl, _n); END IF;
  END LOOP;
  -- Une fois le contenu comparé : profils d'import communs, retrouvés par leur code (identifiant propre à chaque base).
  UPDATE public.chart_import_runs t SET profile_id = i.id FROM _profils_import a JOIN public.import_profiles i ON i.code = a.code AND i.tenant_id IS NULL
   WHERE t.tenant_id = current_setting('qerp.societe')::uuid AND t.profile_id = a.ancien AND i.id <> a.ancien;
  FOR _r IN SELECT * FROM pg_temp.anomalies() WHERE n > 0 LOOP
    _e := _e || format(E'\n  %s : %s', _r.code, _r.n);
  END LOOP;
  -- Numéros globaux (piste d'audit, journaux) : uniques toutes sociétés confondues.
  FOR _r IN SELECT p.tbl, a.attname FROM _plan p JOIN pg_attribute a ON a.attrelid = p.oid AND a.attidentity <> '' LOOP
    EXECUTE format('SELECT count(*) - count(DISTINCT %I) FROM %s', _r.attname, _r.tbl) INTO _n;
    IF _n > 0 THEN _e := _e || format(E'\n  %s.%s : %s numéro(s) déjà pris par une autre société', _r.tbl, _r.attname, _n); END IF;
  END LOOP;
  -- Clés étrangères des lignes chargées.
  FOR _r IN
    SELECT k.conname, p.tbl, k.confrelid::regclass AS ref,
           (SELECT string_agg(format('t.%I IS NOT NULL', a.attname), ' AND ') FROM unnest(k.conkey) c JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = c) AS remplies,
           (SELECT string_agg(format('r.%I = t.%I', ra.attname, a.attname), ' AND ') FROM unnest(k.conkey, k.confkey) u(c, f)
              JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = u.c JOIN pg_attribute ra ON ra.attrelid = k.confrelid AND ra.attnum = u.f) AS egal,
           replace(p.cond, '%A%', 't') AS cond
      FROM pg_constraint k JOIN _plan p ON p.oid = k.conrelid JOIN _attendu a ON a.tbl = p.tbl AND a.lignes > 0 WHERE k.contype = 'f' LOOP
    EXECUTE format('SELECT count(*) FROM %s t WHERE %s AND %s AND NOT EXISTS (SELECT 1 FROM %s r WHERE %s)', _r.tbl, _r.cond, _r.remplies, _r.ref, _r.egal) INTO _n;
    IF _n > 0 THEN _e := _e || format(E'\n  %s (%s) : %s référence(s) sans cible', _r.tbl, _r.conname, _n); END IF;
  END LOOP;
  IF _e <> '' THEN RAISE EXCEPTION 'Chargement refusé, rien n''est enregistré :%', _e; END IF;
END $controles$;
SET LOCAL session_replication_role = origin;
SELECT 'CONTROLES', count(*), sum(lignes) FROM _attendu;
SQL
  if [ "$APPLIQUER" = oui ]; then echo "COMMIT;"; else echo "ROLLBACK;"; fi
  echo "SELECT 'FIN';"
} | sql | tr -d '\r' > "$TRAVAIL/resultat"
grep -q '^FIN$' "$TRAVAIL/resultat" || { echo "Chargement interrompu." >&2; exit 1; }
awk -F'\t' '$1=="CONTROLES" {print "  " $2 " tables, " $3 " lignes : contenu identique à l'\''archive, références et piste d'\''audit vérifiées"}' "$TRAVAIL/resultat"

echo "5/5 Fichiers et comptes…"
NB_FICHIERS="$(lire FICHIERS_COPIES)"; MANQUANTS="$(lire FICHIERS_MANQUANTS)"
if [ "$APPLIQUER" = oui ]; then
  if [ "$NB_FICHIERS" -gt 0 ] && [ -n "$FICHIERS" ]; then
    cp -r "$TRAVAIL/fichiers/$SOCIETE" "$FICHIERS/"; chown -R "$(stat -c %u:%g "$FICHIERS")" "$FICHIERS/$SOCIETE"; echo "  $NB_FICHIERS fichier(s) copiés"
  elif [ "$NB_FICHIERS" -gt 0 ] && [ -n "$API" ]; then
    docker cp -q "$(natif "$TRAVAIL/fichiers/$SOCIETE")" "$API:/app/data/files/"
    docker exec -u root "$API" chown -R --reference=/app/data/files "/app/data/files/$SOCIETE"; echo "  $NB_FICHIERS fichier(s) copiés"
  elif [ "$NB_FICHIERS" -gt 0 ]; then echo "  ATTENTION : ni API ni FICHIERS, $NB_FICHIERS fichier(s) de l'archive NON copiés."; fi
fi
[ "$MANQUANTS" -eq 0 ] || echo "  ATTENTION : $MANQUANTS fichier(s) cité(s) étaient absents de l'archive."
if [ -n "$COMPTES" ]; then sql -v appliquer="$APPLIQUER" -f /dev/stdin < <(sed 's/^\\copy reprise FROM pstdin/\\copy reprise FROM stdin/' "$ICI/../identite/reprendre-comptes.sql" | awk -v f="$COMPTES" '{print} /^\\copy reprise/ {while ((getline l < f) > 0) print l; print "\\."}'); fi
if [ "$APPLIQUER" = oui ]; then echo "ENREGISTRÉ : « $NOM_ARCHIVE » chargée dans $BASE."; else echo "SIMULATION : rien n'est enregistré (APPLIQUER=oui NOM='$NOM_ARCHIVE' SAUVEGARDES=… pour enregistrer)."; fi
