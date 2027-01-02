# Sauvegarde, restauration et contrôle d'une installation. Contexte : racine du dépôt.
FROM postgres:18.6-alpine
COPY --from=node:26.13.0-alpine /usr/local/bin/node /usr/local/bin/node
COPY --from=node:26.13.0-alpine /usr/lib/libatomic.so.1 /usr/lib/
COPY scripts/sauvegarde /scripts/sauvegarde
COPY scripts/security/verifier-mise-en-ligne.mjs /scripts/
COPY infra/client/outils/restaurer.sh /scripts/
# Les rôles ne sont pas dans une sauvegarde : un serveur neuf les reçoit d'ici avant la restauration.
COPY services/api/src/main/resources/db/migration/V1__bootstrap_roles.sql /scripts/roles.sql
ENTRYPOINT []
CMD ["bash", "/scripts/sauvegarde/service.sh"]
