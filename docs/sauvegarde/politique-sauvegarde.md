# Politique de sauvegarde et de reprise (modèle Sage 300)

Validée par le propriétaire le 20 décembre 2026.

## Principes

1. **Données système et données société séparées.** Le schéma (migrations Flyway) et les comptes
   d'identité forment le système ; chaque société est un périmètre de données distinct.
2. **Contrôle d'intégrité avant toute sauvegarde** (`scripts/sauvegarde/controle.sql`, lecture
   seule) : écritures déséquilibrées, lignes orphelines, chaîne de la piste d'audit. Une anomalie
   refuse la sauvegarde (code 2), sauf `FORCER=oui`, et le manifeste la consigne.
3. **Sauvegarde obligatoire avant** chaque migration, déploiement, clôture d'exercice et script de
   données (`MOTIF=<raison>` → dossier `ponctuel/`, jamais purgé automatiquement).
4. **Rotation** : 7 quotidiennes, 4 hebdomadaires (dimanche), 12 mensuelles (le 1er), plus une
   copie permanente à chaque clôture d'exercice.
5. **Nuage** : sauvegardes Supabase, plus notre propre dump hebdomadaire, plus un test de
   restauration mensuel.
6. **Imports par objet sur modèle** : simulation d'abord, puis validation tout-ou-rien par une
   seconde personne (déjà en place pour le plan comptable, le budget et les correspondances).
7. **Base de test `qerp-main` remise à zéro** avant chaque campagne Playwright.

Les fichiers de sauvegarde restent **hors du dépôt** (`QERP-backups/`) : ils contiennent des
données personnelles. `sauvegarder.sh` refuse un dossier situé dans le dépôt.

## Outils

| Script | Rôle |
|---|---|
| `scripts/sauvegarde/controle.sql` | contrôle d'intégrité, sortie `VERSION|…`, `CONTROLE|…`, `COMPTE|…` |
| `scripts/sauvegarde/sauvegarder.sh` | contrôle, `pg_dump -Fc`, manifeste (SHA-256, taille, contrôle), rotation |
| `scripts/sauvegarde/reinitialiser-qerp-main.sh` | remise à zéro de `qerp-main` pour les parcours sur site |

### Sauvegarder

```bash
CONTENEUR=qerp-main-postgres BASE=qerp DOSSIER=/c/Users/Abdouramane/QERP-backups/qerp-main \
  bash scripts/sauvegarde/sauvegarder.sh
# avant une opération : ajouter MOTIF=avant-migration-V410
```

### Remettre qerp-main à zéro

```bash
SOURCE_DB_URL="$(tr -d '\r\n' < /c/Users/Abdouramane/QERP-backups/supabase-db-url.txt)" \
  bash scripts/sauvegarde/reinitialiser-qerp-main.sh                 # simulation
... CONFIRMER=oui [CREER_REFERENCE=oui | REFERENCE=<dump vide>] bash scripts/sauvegarde/reinitialiser-qerp-main.sh
```

Étapes : sauvegarde ponctuelle, base recréée vide, schéma (dump de référence vide ou Flyway au
redémarrage de l'API), reprise des deux comptes `@quoreich-e2e.invalid` avec leur identifiant et
leur empreinte, société « E2E QUOREICH (sur site) » et second membre. Le script refuse toute autre
cible que `qerp-main-postgres` et ne touche jamais `qerp_reel`. Les identifiants des comptes sont
lus dans `auth.users` du nuage, jamais écrits dans le dépôt.

Le script redémarre l'API (`docker restart`), ce qui garde l'image du conteneur. Après une
reconstruction de l'image, recréer d'abord le conteneur (`docker compose -p qerp-main … up -d
--no-deps --no-build api`). Première remise à zéro le 20/12/2026 : V410, référence
`QERP-backups/qerp-main/reference/qerp-vide-V410.dump`.

## Reste à faire

- Dump / Load par société (lot suivant), puis imports sur modèle par objet.
- Planification nocturne (accord du propriétaire requis).
- Script de test de restauration mensuel.
