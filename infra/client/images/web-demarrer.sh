#!/bin/sh
# Pose l'adresse du client dans le site et dans la configuration du serveur, puis démarre nginx.
set -eu
case "${QERP_ADRESSE:-}" in ''|*[!a-z0-9.-]*) echo "QERP_ADRESSE invalide : un nom comme erp.societe.com" >&2; exit 1;; esac
cp -r /opt/qerp/site/. /usr/share/nginx/html/
grep -rlF qerp-adresse.invalid /usr/share/nginx/html | xargs sed -i "s/qerp-adresse\.invalid/$QERP_ADRESSE/g"
sed "s/erp\.exemple\.com/$QERP_ADRESSE/g" /opt/qerp/nginx.conf > /etc/nginx/conf.d/default.conf
nginx -t
exec nginx -g 'daemon off;'
