#!/bin/sh
# Rôle de connexion de l'API, créé une seule fois avec la base. V1 le crée sans mot de passe : l'ouvrir est un geste d'installation.
# NOBYPASSRLS rend l'isolation entre sociétés effective ; l'API refuse de démarrer sans lui.
# Sous-shell : l'image « source » un script qui n'est pas exécutable.
(
  set -eu
  psql -v ON_ERROR_STOP=1 -v mdp="$QERP_DB_PASSWORD" --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE ROLE qerp_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS INHERIT PASSWORD :'mdp';
SQL
)
