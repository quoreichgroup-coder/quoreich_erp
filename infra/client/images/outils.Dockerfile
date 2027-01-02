# Sauvegarde, restauration et contrôle d'une installation. Contexte : racine du dépôt.
FROM node:26.13.0-alpine AS dessin
RUN npm install --prefix /q --ignore-scripts --no-audit --no-fund qrcode@1.5.4

FROM postgres:18.6-alpine
COPY --from=node:26.13.0-alpine /usr/local/bin/node /usr/local/bin/node
COPY --from=node:26.13.0-alpine /usr/lib/libatomic.so.1 /usr/lib/
COPY scripts/sauvegarde /scripts/sauvegarde
COPY scripts/security/verifier-mise-en-ligne.mjs /scripts/
COPY infra/client/outils /scripts
COPY --from=dessin /q/node_modules /scripts/console/node_modules
COPY public/fonts/montserrat-5.woff2 public/fonts/playfair-display-4.woff2 public/branding/qerp-logo-v1.png public/branding/qerp-favicon.svg /scripts/console/public/
# Les rôles ne sont pas dans une sauvegarde : un serveur neuf les reçoit d'ici avant la restauration.
COPY services/api/src/main/resources/db/migration/V1__bootstrap_roles.sql /scripts/roles.sql
ENTRYPOINT []
CMD ["bash", "/scripts/sauvegarde/service.sh"]
