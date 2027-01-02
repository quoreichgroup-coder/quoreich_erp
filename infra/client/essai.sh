#!/usr/bin/env bash
# Essai complet d'un paquet avant de le remettre : installer, créer un compte, sauvegarder, tout perdre, réinstaller, restaurer.
# Sur une machine SANS QERP installé (ports 80 et 443 libres) ; n'efface que ce qu'il a créé.
#   sudo bash infra/client/essai.sh <dossier du paquet décompressé>
set -euo pipefail
ICI="$(dirname "$(readlink -f "$0")")"; PAQUET="$(readlink -f "${1:?dossier du paquet requis}")"; A=erp.essai-qerp.test; T="$(mktemp -d)"
! docker volume inspect qerp_base > /dev/null 2>&1 || { echo "REFUS : QERP est déjà installé sur cette machine." >&2; exit 1; }
effacer() { (cd "$T/$1" 2>/dev/null && { ./qerp.sh console --arreter; ./qerp.sh arreter; }) > /dev/null 2>&1 || true; docker volume rm -f qerp_base qerp_donnees > /dev/null 2>&1 || true; }
trap 'effacer un; effacer deux; rm -rf "$T"' EXIT
ok() { echo "  ok  $*"; }; non() { echo "  ÉCHEC  $*" >&2; exit 1; }
api() { curl -sS --noproxy '*' --resolve "$A:443:127.0.0.1" --cacert "$T/qerp.crt" -H 'content-type: application/json' "https://$A$1" "${@:2}"; }
sql() { docker exec qerp-postgres-1 psql -U postgres -d qerp -At -c "$1"; }
COMPTE='{"email":"essai@essai-qerp.test","password":"Baobab-rouge-2027-sahel","data":{"full_name":"Essai"}}'

cp -a "$PAQUET" "$T/un"; (cd "$T/un" && ./qerp.sh console) > "$T/journal" 2>&1 || { tail -20 "$T/journal"; non console; }
CODE="$(grep -oE '[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}' "$T/journal")"
docker run --rm --network host -v "$ICI/essai-console.mjs:/essai.mjs:ro" "qerp-outils:$(cat "$T/un/VERSION")" node /essai.mjs "$CODE" "$A" || { tail -20 "$T/un/console/agent.log" 2>/dev/null; non "installation par la console"; }
! command -v systemctl > /dev/null || [ ! -d /run/systemd/system ] || systemctl is-enabled --quiet qerp-console.service || non "la console ne reviendrait pas après un redémarrage"
cp "$T/un/certificats/qerp.crt" "$T/qerp.crt"; ok "installation depuis la console du navigateur"
[ -z "$(docker port qerp-postgres-1)$(docker port qerp-api-1)$(docker port qerp-gotenberg-1)" ] || non "un service interne est publié"; ok "seul le site est joignable"
api /auth/v1/signup -d "$COMPTE" | grep -q access_token || non "premier compte"; ok "premier compte"
[ "$(api /auth/v1/signup -o /dev/null -w '%{http_code}' -d "${COMPTE/essai@/autre@}")" -ge 400 ] || non "un deuxième compte s'est créé sans invitation"; ok "inscription fermée ensuite"
(cd "$T/un" && ./qerp.sh controler > "$T/journal" 2>&1) || true
[ "$(grep -c 'À FAIRE' "$T/journal")" = "$(grep -cE 'À FAIRE.*QERP_SMTP' "$T/journal")" ] && grep -q '  ok  ' "$T/journal" || { cat "$T/journal"; non "protections du site"; }; ok "protections du site (messagerie non réglée)"
docker exec qerp-api-1 sh -c 'mkdir -p /app/data/files/essai && echo piece > /app/data/files/essai/piece'
(cd "$T/un" && ./qerp.sh sauvegarder essai > "$T/journal" 2>&1) || { cat "$T/journal"; non sauvegarde; }
docker exec qerp-api-1 sh -c 'echo suite > /app/data/files/essai/suite' || non "pièces jointes fermées à l'API après une sauvegarde"; ok sauvegarde
CLES="$(docker exec qerp-api-1 sh -c 'cat /app/data/identity/*' | sha256sum)"; ID="$(sql "SELECT id FROM auth.users")"

effacer un
cp -a "$PAQUET" "$T/deux"; mkdir -p "$T/deux/certificats"; cp "$T/un/certificats/"* "$T/deux/certificats/"
(cd "$T/deux" && ./qerp.sh installer --adresse "$A") > "$T/journal" 2>&1 || { tail -20 "$T/journal"; non réinstallation; }
cp -a "$T/un/sauvegardes/." "$T/deux/sauvegardes/"; cd "$T/deux"; B="$(cd sauvegardes && ls ponctuel/*.dump)"
head -c 1000 "sauvegardes/$B" > sauvegardes/ponctuel/abimee.dump; cp "sauvegardes/${B%.dump}.txt" sauvegardes/ponctuel/abimee.txt
! ./qerp.sh restaurer ponctuel/abimee.dump --oui > "$T/journal" 2>&1 || non "une sauvegarde abîmée a été acceptée"; ok "sauvegarde abîmée refusée"
./qerp.sh restaurer "$B" --oui > "$T/journal" 2>&1 || { tail -20 "$T/journal"; non restauration; }
[ "$(sql "SELECT id FROM auth.users")" = "$ID" ] || non "compte non revenu"
[ "$(docker exec qerp-api-1 cat /app/data/files/essai/piece)" = piece ] || non "pièce jointe non revenue"
[ "$(docker exec qerp-api-1 sh -c 'cat /app/data/identity/*' | sha256sum)" = "$CLES" ] || non "clés non revenues"
api '/auth/v1/token?grant_type=password' -d "$COMPTE" | grep -q access_token || non "connexion après restauration"; ok "serveur perdu puis restauré : compte, pièce, clés, connexion"
echo "Paquet $(cat VERSION) : essai réussi."
