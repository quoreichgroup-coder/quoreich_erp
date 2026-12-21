#!/usr/bin/env bash
# Service de sauvegarde sur site : exécute les demandes de l'écran Administration → Sauvegardes (journal qerp_jobs, V413)
# et, si SAUVEGARDE_HEURE est donnée (0 à 23), une sauvegarde complète par jour.
#
#   SITE_DB_URL=<propriétaire> FICHIERS=<pièces jointes> SAUVEGARDES=<dossier> [SAUVEGARDE_HEURE=2] service.sh [--une-fois]
#
# Aucun port, aucun socket Docker. La société et l'archive viennent du journal, jamais d'un texte saisi ; l'empreinte de
# l'archive est celle enregistrée à sa création. Un Load : simulation, puis sauvegarde complète, puis remplacement.
set -uo pipefail
: "${SITE_DB_URL:?SITE_DB_URL requis}"; : "${FICHIERS:?FICHIERS requis}"; : "${SAUVEGARDES:?SAUVEGARDES requis}"
export SITE_DB_URL FICHIERS; umask 077
ICI="$(cd "$(dirname "$0")" && pwd)"; ARCHIVES="$SAUVEGARDES/societes"; mkdir -p "$ARCHIVES"
q() { psql "$SITE_DB_URL" -X -q -At -F $'\t' -v ON_ERROR_STOP=1 "$@"; }
finir() { # id, statut, journal : les dernières lignes utiles, sans chemin du serveur
  local m; m="$(grep -vE '^(CONTEXT|[1-5]/[1-5])' "$3" | sed -E "s#($SAUVEGARDES|/tmp)[^ ]*/##g" | tail -6 | cut -c1-600)"
  q -v id="$1" -v s="$2" -v m="$m" <<< "UPDATE qerp_jobs.backup_requests SET status = :'s', finished_at = now(), message = nullif(:'m', '') WHERE id = :'id';"
}
dump() { # id, société
  local avant apres a j="$TRAVAIL/journal"
  SOCIETE="$2" DOSSIER="$TRAVAIL/dump" bash "$ICI/dump-societe.sh" > "$j" 2>&1 || { finir "$1" failed "$j"; return; }
  a="$(ls "$TRAVAIL"/dump/*.tar.gz)"
  m() { tar -xzOf "$a" ./manifeste.tsv | awk -F'\t' -v k="$1" '$1==k {print $2}'; }
  mv "$a" "${a%.tar.gz}.sha256" "$ARCHIVES/"; a="$ARCHIVES/$(basename "$a")"
  if q -v s="$2" -v f="$(basename "$a")" -v h="$(sha256sum "$a" | cut -d' ' -f1)" -v v="$(m VERSION)" -v n="$(m FICHIERS_COPIES)" -v x="$(m FICHIERS_MANQUANTS)" \
    -v t="$(stat -c %s "$a")" -v l="$(tar -xzOf "$a" ./constat.tsv | awk -F'\t' '$1=="TABLE" {n+=$3} END {print n+0}')" \
    <<< "INSERT INTO qerp_jobs.backup_archives (tenant_id, file_name, sha256, schema_version, row_count, file_count, missing_files, size_bytes) VALUES (:'s', :'f', :'h', :'v', :'l', :'n', :'x', :'t');" 2>> "$j"
  then finir "$1" done "$j"; else finir "$1" failed "$j"; fi
}
load() { # id, société, fichier, empreinte, nom
  local j="$TRAVAIL/journal" a="$ARCHIVES/$3"
  [ "$(sha256sum "$a" 2>/dev/null | cut -d' ' -f1)" = "$4" ] || { echo "REFUS : archive absente ou modifiée depuis sa création." > "$j"; finir "$1" failed "$j"; return; }
  if SOCIETE="$2" ARCHIVE="$a" bash "$ICI/charger-societe.sh" > "$j" 2>&1 \
    && SOCIETE="$2" ARCHIVE="$a" APPLIQUER=oui NOM="$5" SAUVEGARDES="$SAUVEGARDES" bash "$ICI/charger-societe.sh" > "$j" 2>&1
  then finir "$1" done "$j"; else finir "$1" failed "$j"; fi
}
complete() { # une fois par jour, à partir de l'heure demandée ; un échec est montré à l'écran et retenté une heure plus tard
  [ -n "${SAUVEGARDE_HEURE:-}" ] && [ "$(date +%-H)" -ge "$SAUVEGARDE_HEURE" ] || return 0
  local jour; jour="$(date +%Y%m%d)"
  ls "$SAUVEGARDES"/quotidien/*-"$jour"-*.dump > /dev/null 2>&1 && return 0
  [ -z "$(find "$SAUVEGARDES/.echec" -mmin -60 2>/dev/null)" ] || return 0
  if DOSSIER="$SAUVEGARDES" bash "$ICI/sauvegarder.sh" > "$SAUVEGARDES/.journal" 2>&1; then
    rm -f "$SAUVEGARDES/.echec"; q <<< "UPDATE qerp_jobs.backup_service SET last_full_backup = now(), last_full_error = NULL;"
  else touch "$SAUVEGARDES/.echec"; q -v e="$(tail -3 "$SAUVEGARDES/.journal")" <<< "UPDATE qerp_jobs.backup_service SET last_full_error = :'e';"; fi
}
battre() { q <<< "INSERT INTO qerp_jobs.backup_service DEFAULT VALUES ON CONFLICT (singleton) DO UPDATE SET last_seen = now();"; }

until battre 2>/dev/null; do [ "${1:-}" != --une-fois ] || { echo "Base injoignable ou sans V413." >&2; exit 1; }; sleep 15; done
# Un arrêt en pleine exécution laisse un résultat inconnu : on ne rejoue jamais seul, une personne vérifie.
q <<< "UPDATE qerp_jobs.backup_requests SET status = 'failed', finished_at = now(), message = 'Service interrompu pendant l''exécution : vérifier la société avant toute nouvelle demande.' WHERE status = 'running';"
( while sleep 60; do battre 2>/dev/null; done ) & BATTEMENT=$!; trap 'kill $BATTEMENT 2>/dev/null; rm -rf "${TRAVAIL:-/nulle-part}"' EXIT; trap 'exit 0' TERM INT
while :; do
  while LIGNE="$(q <<< "UPDATE qerp_jobs.backup_requests r SET status = 'running', started_at = now()
       WHERE id = (SELECT id FROM qerp_jobs.backup_requests WHERE status = 'queued' ORDER BY requested_at LIMIT 1 FOR UPDATE SKIP LOCKED)
       RETURNING id, kind, tenant_id, coalesce((SELECT file_name FROM qerp_jobs.backup_archives a WHERE a.id = r.archive_id AND a.tenant_id = r.tenant_id), '-'),
                 coalesce((SELECT sha256 FROM qerp_jobs.backup_archives a WHERE a.id = r.archive_id), '-'), tenant_name;")" && [ -n "$LIGNE" ]; do
    IFS=$'\t' read -r ID GENRE SOC FICHIER EMPREINTE NOM_SOC <<< "$LIGNE"; TRAVAIL="$(mktemp -d)"
    if [ "$GENRE" = dump ]; then dump "$ID" "$SOC"; else load "$ID" "$SOC" "$FICHIER" "$EMPREINTE" "$NOM_SOC"; fi
    rm -rf "$TRAVAIL"
  done
  complete || true
  [ "${1:-}" != --une-fois ] || break
  sleep "${INTERVALLE:-10}" & wait $!
done
