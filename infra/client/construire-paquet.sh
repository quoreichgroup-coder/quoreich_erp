#!/usr/bin/env bash
# Construit le paquet à remettre à un client : programmes, outil et guide, sans code source. Poste avec Docker et Internet, amd64.
#   bash infra/client/construire-paquet.sh <version, ex. 2027.1> [dossier de sortie]
set -euo pipefail
cd "$(dirname "$0")/../.."
VERSION="${1:?version requise, ex. 2027.1}"; SORTIE="$(realpath -m "${2:-.tmp_paquet}")"
[[ "$VERSION" =~ ^[0-9A-Za-z][0-9A-Za-z._-]{0,40}$ ]] || { echo "Version refusée." >&2; exit 1; }
[ -z "$(git status --porcelain --untracked-files=no -- src services/api/src services/api/pom.xml infra scripts public package-lock.json)" ] || [ "${BROUILLON:-}" = oui ] \
  || { echo "REFUS : modifications non enregistrées. Un paquet doit correspondre à un commit." >&2; exit 1; }
construire() { docker build -q --label "org.opencontainers.image.version=$VERSION" --label "org.opencontainers.image.revision=$(git rev-parse HEAD)" "$@"; }
[ "${IMAGES_PRETES:-}" = oui ] || {
  construire -t "qerp-api:$VERSION" services/api
  construire -t "qerp-web:$VERSION" --build-arg "QERP_VERSION=$VERSION" -f infra/client/images/web.Dockerfile .
  construire -t "qerp-outils:$VERSION" -f infra/client/images/outils.Dockerfile .
  construire -t "qerp-pdf:$VERSION" infra/pdf
  docker pull -q postgres:18.6-alpine
}
[ "$(docker run --rm --entrypoint id "qerp-api:$VERSION" -u)" -ne 0 ] || { echo "REFUS : l'API tournerait en root." >&2; exit 1; }
P="$SORTIE/qerp-$VERSION"; rm -rf "$P"; mkdir -p "$P"
cp -r infra/client/{qerp.sh,console.sh,console.yml,compose.yml,reglages.exemple.env,postgres,windows} "$P/"; rm "$P/windows/photo-essai.ps1"; cp docs/guides/installer-qerp-sur-site.md "$P/LISEZ-MOI.md"
# Un poste Windows peut avoir écrit des fins de ligne CRLF, que Linux refuse.
sed -i 's/\r$//' "$P"/*.sh "$P"/postgres/*.sh "$P"/*.env "$P"/*.yml; chmod 755 "$P/qerp.sh" "$P"/postgres/*.sh
echo "$VERSION" > "$P/VERSION"
ls services/api/src/main/resources/db/migration | sed -n 's/^V\([0-9]*\)__.*/\1/p' | sort -n | tail -1 > "$P/SCHEMA"
docker save "qerp-api:$VERSION" "qerp-web:$VERSION" "qerp-outils:$VERSION" "qerp-pdf:$VERSION" postgres:18.6-alpine | gzip -1 > "$P/images.tar.gz"
(cd "$P" && sha256sum images.tar.gz > images.sha256)
tar -cf "$SORTIE/qerp-$VERSION.tar" -C "$SORTIE" "qerp-$VERSION"
(cd "$SORTIE" && sha256sum "qerp-$VERSION.tar" | tee "qerp-$VERSION.tar.sha256"); du -h "$SORTIE/qerp-$VERSION.tar"
