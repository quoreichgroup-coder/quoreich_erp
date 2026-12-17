# Base jetable pour les tests Production

Créée et qualifiée le 13 décembre 2026. Le cloud, la branche `main` et les bases existantes ne sont pas modifiés.

Mise à jour du 14 décembre : démonstration sur **8088/8098**, base `qerp_pp_test` préservée ; qualification sur **8089/8099**, base `qerp_pp_qualification`. Toutes deux restent sur le PostgreSQL jetable **55438**. Le constructeur applique 233 migrations (`main` épinglé + PP V271–V284) et 129 contrôles. Voir [la livraison courante](LIVRAISON_VS02_ETAPES1_2.md) pour les écrans et les preuves. `seed-production-engineering-demo.py` ajoute les postes/gammes sans écraser les documents existants ; `--qualification` limite cet ajout à la qualification. Les scripts de concurrence et HTTP ciblent exclusivement la qualification.

## Connexion

| Paramètre | Valeur |
| --- | --- |
| Hôte | `127.0.0.1` |
| Port | `55438` |
| Base | `qerp_pp_test` |
| Utilisateur | `postgres` |
| Mot de passe de test | `pp-test-only` |
| PostgreSQL | `18.6` |
| Conteneur | `qerp-pp-test-postgres-1` |

Ce compte propriétaire sert à construire et qualifier le schéma jetable. Les tests basculent vers le rôle `authenticated` pour les contrôles d'accès. Ne pas employer ce compte comme identité applicative de recette.

Le stockage est en mémoire (`tmpfs`) : arrêter le conteneur efface ses données. Le port est accessible uniquement depuis la machine locale. Aucune donnée du cloud n'est copiée.

## Schéma installé

Le script lit une archive Git de `origin/main` sans changer de branche ni modifier `main`, puis ajoute les cinq migrations Production locales V271–V275. L'exécution initiale utilise le commit `3c2197fbb86141042e9f5cae07f43da2f9b3ef90` : 219 migrations de référence et 5 migrations PP, soit 224 fichiers appliqués dans l'ordre numérique.

Le manifeste avec les empreintes est dans `.tmp_pp_test/manifest.json`. Les journaux sont dans `.tmp_pp_test/migrations.log` et `.tmp_pp_test/qualification.log`. Le script refuse une initialisation sur une base non vide et une qualification si les migrations PP ont changé depuis l'initialisation.

## Commandes

Démarrer la base :

```powershell
docker compose -f infra/compose.pp-test.yml up -d --wait
```

Installer le schéma dans une base vide et lancer la qualification :

```powershell
python scripts/schema/test-production-isolated.py --prepare
```

Relancer seulement la qualification :

```powershell
python scripts/schema/test-production-isolated.py
```

Pour reconstruire après une modification de migration, exécuter successivement :

```powershell
docker compose -f infra/compose.pp-test.yml down
docker compose -f infra/compose.pp-test.yml up -d --wait
python scripts/schema/test-production-isolated.py --prepare
```

Prérequis : Docker Desktop, Python, Git et `psql` accessibles. La base reste démarrée à la livraison. L'aperçu cloud sur 8087 conserve sa configuration ; il n'est pas connecté à cette base.

## Aperçu utilisable pour la recette

Le frontend dédié est accessible sur **http://localhost:8088/production**. Il utilise exclusivement l'API locale **http://127.0.0.1:8098**, l'identité locale et la base jetable sur 55438.

| Compte | Identifiant | Mot de passe de démonstration |
| --- | --- | --- |
| Préparateur, administrateur de la société de test | `preparateur@pp.test` | `DemoPP2026!` |
| Approbateur distinct | `approbateur@pp.test` | `DemoPP2026!` |

La société `DEMO Production - base jetable` dispose d'un site, de quatre articles, de deux nomenclatures enfants approuvées et de la nomenclature parent `BOM-000003` en brouillon. Production et ses dépendances sont activés par les endpoints normaux de l'API.

Parcours conseillé :

1. Se connecter comme préparateur et ouvrir `BOM-000003`.
2. Renseigner la date du besoin `2027-06-01`, la quantité `100`, puis calculer. Résultat attendu : `PP-C : 1400 / 1 unit`.
3. Revenir à la liste, ouvrir « Validation » pour ce brouillon et le soumettre avec une validité du `2027-01-01` au `2028-01-01`.
4. Se déconnecter, se connecter comme approbateur, puis approuver le document soumis. La personne qui prépare le document ne peut pas l'approuver.

Vérifié dans un navigateur réel : connexion du préparateur, chargement des trois nomenclatures, ouverture du parent et affichage du total 1400. Le circuit de création, soumission et approbation des enfants a été vérifié par l'API. Le parent reste en brouillon pour la recette utilisateur.

Pour recréer les données après une remise à zéro :

```powershell
python scripts/schema/seed-production-demo.py
```

L'API doit être démarrée au préalable. Son rôle `qerp_api` est non propriétaire, sans BYPASSRLS ; son mot de passe local de test est `pp-api-test-only`. Après reconstruction complète de la base, rétablir son accès :

```sql
ALTER ROLE qerp_api LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS INHERIT PASSWORD 'pp-api-test-only';
```

Lancement de l'API (Java 25) :

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/schema/start-production-test-api.ps1
```

Le script attend les classes compilées dans `services/api/target/classes` et le classpath Maven dans `.tmp_pp_test/api-classpath.txt`. Pour les préparer depuis `services/api` avec le JDK 25 et Maven :

```powershell
mvn -DskipTests compile dependency:build-classpath -Dmdep.outputFile=../../.tmp_pp_test/api-classpath.txt
```

Flyway est désactivé uniquement dans ce lanceur de test : le schéma a été construit par le script isolé à partir du manifeste du snapshot. L'identité signe ses jetons avec une clé dédiée dans `.tmp_pp_test/identity/`. Les fichiers téléversés ne font pas partie de cette recette.

Lancement du frontend depuis la racine :

```powershell
$env:VITE_QERP_API_URL='http://127.0.0.1:8098'
npm.cmd run dev:cloud -- --config .tmp-preview-vite.config.mjs --host 127.0.0.1 --port 8088 --strictPort
```

Le nom du mode Vite reste `cloud`, mais la variable `VITE_QERP_API_URL` remplace bien le fournisseur d'identité et la source des appels PP par l'API locale. Les contrôles de l'URL servie et de la connexion réelle l'ont confirmé.

## Résultat

Les 224 migrations s'appliquent et les 18 contrôles de `production-bom-qualification.sql` passent. Toutes les données des scénarios sont synthétiques et annulées par rollback.

La première exécution a révélé que les divisions numériques de réduction des fractions conservaient une échelle décimale croissante. Les migrations PP locales V273 et V275 et leurs jumelles Supabase utilisent désormais `div` pour ces divisions entières exactes. La reconstruction complète et les 18 contrôles passent après cette correction. Les migrations concernées ne sont pas déployées au cloud.

Cette qualification SQL ne vaut pas recette de l'API Java, du navigateur ou de la concurrence, et n'active pas Production dans le cloud.

## Mise a jour de la session du 14 decembre

Le point d’entree /production est desormais le tableau de bord standard. La preparation se trouve dans /production/master-data ; la validation dans /production/transactions ; le calcul dans /production/reporting ; l’historique dans /production/control. Les onglets se conservent dans le parametre tab de l’URL. Les comptes de demonstration restent les memes. Voir LIVRAISON_VS01_ETAPE4.md pour les verifications les plus recentes.


## Mise a jour du 16 decembre 2026 - VS-03

Les migrations PP jumelees atteignent V308 : 199 paires sont controlees. Les bases `qerp_pp_test` et `qerp_pp_qualification`, exclusivement sur `127.0.0.1:55438`, passent chacune 234 controles PostgreSQL. Onze scenarios de concurrence et 32 appels HTTP Java passent egalement; le test HTTP exerce simulation et publication prevision seule lorsque Sales est desactive.

L'API de demo sur **8098** et le frontend sur **8088** restent demarres. L'API de qualification sur **8099** est arretee. Apercu : `http://localhost:8088/production/reporting?tab=demand-plans`. Apres connexion locale avec `preparateur@pp.test` / `DemoPP2026!`, aller d'abord dans `?tab=forecast-preview`, ouvrir la prevision demo, lancer la simulation sans cocher de commandes et enregistrer le bucket. Le resultat attendu pour le 1er mars 2027 est 100 unites de PP-A, zero vente selectionnee et 100 unites residuelles. Dans `?tab=demand-plans`, choisir cette version de prevision et creer l'instantane MPS; la couverture attendue est 1/1. L'instantane regroupe les buckets publies, conserve leurs references et ne lance aucun MRP ni ordre.

Verification complementaire : `tsc --noEmit` et ESLint cible passent. `npm run build` reste bloque avant Vite par SWC natif : les caches disponibles ne satisfont pas le controle ACL du poste (profil SWC proprietaire different et ancetres du cache de workspace modifiables par un autre SID). Le binaire est present dans `node_modules` depuis le cache npm local; aucun fichier de dependances versionne n’a ete change pour ce diagnostic.
