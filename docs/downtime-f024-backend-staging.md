# Downtime F024 — socle backend local

> Mise à jour du 21/12/2026 : cette migration est devenue V430 (jumeau `20261230100000`). Le fuseau est contrôlé une fois par lot,
> la ligne fautive est nommée, la limite du lot reçu est de 8 Mio. Les essais décrits plus bas portaient sur V352.
> V200 garde son empreinte de `main` : la réécriture de son commentaire n'a pas été reprise.

Le développement local a été autorisé par le porteur pour le module Downtime et F024, sans déploiement ni activation. Cette tranche crée un stockage de **tentatives d'import synthétiques en attente de revue**. Elle ne crée pas encore de fait Downtime accepté.

## Contenu

- Migration Flyway `V430__downtime_lots_import.sql` et miroir Supabase `20261230100000_downtime_lots_import.sql`.
- Tables `downtime_import_batches` et `downtime_import_rows`, avec `tenant_id`, auteur, horodatage et contenu source. RLS est activée et les accès directs des rôles applicatifs sont révoqués.
- Entrée `Downtime` ajoutée au catalogue de modules à partir de son état courant ; permission `downtime.import` attribuée au rôle système administrateur. `public.downtime_import('stage_synthetic_batch', ...)` exige le tenant de la session, un module Downtime actif, la permission et une empreinte SHA-256 déclarée. Le serveur ne recalcule pas encore cette empreinte à partir du fichier brut. Une requête de 1 à 1 000 lignes et de 1 Mio maximum est atomique : une ligne mal formée annule tout le lot.
- Contrôleur Spring `/api/v1/downtime/imports/stage_synthetic_batch`, qui relaie uniquement cette action vers la fonction SQL.

La fonction ne reconnaît que `SYNTHETIC_SOURCE` et des identifiants `SYN-*`. Elle vérifie aussi côté serveur les références synthétiques, les champs requis, les états autorisés, la version du motif, l'horodatage UTC et la cohérence des heures locales, du fuseau et des décalages UTC, y compris l'ordre début/fin. Un décalage incohérent avec `timezone_iana` est rejeté. Les lignes sont toutes `PENDING_REVIEW`. Les répétitions entre lots restent des tentatives distinctes ; l'idempotence des **faits métier** et les conflits de révision doivent être traités au commit ultérieur.

## Garde d'activation

La migration enregistre `Downtime` dans `company_module_catalog`, sans ajouter de ligne active dans `tenant_modules`. Le catalogue partagé frontend/backend et `module-access.json` portent le même code, la route API et le préfixe de permission. V353 relie désormais les paramètres à `/downtime/settings`. La fonction appelle `require_company_module('Downtime')` : elle reste refusée pour tout tenant tant qu'une activation distincte n'a pas lieu. Aucune activation de tenant n'est effectuée par cette migration.

L'aperçu CSV est raccordé à l'action explicite de mise en attente : l'interface calcule l'empreinte du fichier, transmet le tenant courant et les numéros de ligne, puis vérifie la réponse. Le bouton est verrouillé si le module est inactif ou si le droit manque. La validation serveur actuelle protège la **mise en attente synthétique** ; elle ne résout pas les références dans les référentiels QERP, ne recalcule pas l'empreinte à partir du fichier brut et n'applique pas encore les règles de rapprochement, de confidentialité et d'acceptation des faits métier. Aucune prévalidation navigateur ne suffit pour accepter un fait.

## Limites de vérification

`git diff --check` passe. La compilation `-DskipTests compile` passe avec le JDK Temurin 25.0.5 installé sous `C:\Users\Abdouramane\tools\jdk-25.0.5+8`, Maven 3.10.0 local et `MAVEN_OPTS=-Xmx2g`. Le `JAVA_HOME` global pointe vers Java 21 ; il faut donc sélectionner explicitement le JDK 25 pour cette commande. Le wrapper `mvnw.cmd` échoue dans son script PowerShell (`NullArray`), mais la distribution Maven locale fonctionne.

La migration V352 a été exécutée sur une instance PostgreSQL 18.3 isolée avec les dépendances QERP simulées. Un lot synthétique valide a produit une ligne `PENDING_REVIEW` ; les cas de décalage UTC incohérent, date de consignation invalide, permission absente et module inactif ont été rejetés. La transaction de vérification a été annulée. Ce test valide la syntaxe SQL et ces comportements ciblés, sans remplacer un appel API authentifié ou une recette de tenant. Aucun déploiement distant ni activation n'a eu lieu.

Après l'ajout au catalogue et à la règle d'accès, le contrôle TypeScript de l'application et la compilation Java principale sous JDK 25 passent. La compilation Java a dû être relancée seule après un échec de ressources lorsqu'elle tournait en parallèle de TypeScript.

Après le raccordement de l'écran, les 13 tests F024 ciblés et le contrôle TypeScript complet passent. L'action de mise en attente n'a pas encore été appelée avec une session authentifiée contre la base QERP existante.

Le manifeste exact de `SchemaMigrationIT` inclut maintenant V352, les deux tables et la fonction `downtime_import`. Une tentative de `test-compile` sous JDK 25 échoue après `Fatal Error: Cannot close compiler resources` : le compilateur des tests ne retrouve plus plusieurs classes pourtant présentes dans les sources (`TenantContextHolder`, `PublicErrorDetails`, entre autres). Ce résultat ne valide pas le test de migration ; la chaîne de compilation des tests doit être réparée avant toute fusion.

La version Flyway V352 a été choisie au-delà de V350/V351 visibles sur `main` GitHub. Elle devra être recontrôlée avant fusion, car la branche locale s'arrête à V328 avant cette nouvelle migration.

## Essai sur la base QERP locale existante — 21 décembre 2026

Le premier démarrage Compose a révélé un écart d'empreinte Flyway en V200. L'audit des 190 migrations déjà appliquées n'a trouvé que cet écart : le commentaire initial du fichier avait été renommé `V206` alors que le SQL exécutable était identique à la version appliquée. Le commentaire a été restauré à `V200`, sans `flyway repair`. L'empreinte calculée correspond à celle de la base. La base a été sauvegardée avant migration dans `output/qerp-before-dt-20261221.dump` (archive PostgreSQL vérifiée, ignorée par Git).

Sur ce volume `qerp-dev` existant, Flyway a ensuite appliqué V352 ; l'API répond `200` sur `/health`. Au moment de cette vérification initiale, `downtime_import_batches` contenait zéro lot et aucun tenant n'avait Downtime actif. Le porteur a ensuite activé Downtime pour une société locale ; l'activation a été constatée en base, sans import F024 effectué par l'assistant. `npm run db:check-twins` confirme 247 paires de migrations synchronisées. Aucun KPI Downtime n'a été exécuté.

Le conteneur web Vite et le serveur Vite Windows se sont bloqués pendant le traitement de l'application complète ; une page Vite minimale répondait normalement. Un bundle de diagnostic a été construit dans `output/dt-build` avec `VITE_QERP_API_URL=http://localhost:8090` et la route F024 incluse, puis servi localement sur `127.0.0.1:8081` : la route `/downtime/import-preview` répond `200`. Ce bundle ignoré par Git sert à la recette locale immédiate ; il doit être reconstruit après toute modification du front. Le rendu après connexion et le clic d'import restent à vérifier par l'utilisateur avec une société locale de test.

Après le signalement que Downtime actif n'apparaissait pas dans le menu, Downtime est devenu un module de navigation QERP. L'écran F024 est à `/downtime/import`, protégé par l'activation de la société ; son action reste soumise à `downtime.import`. L'ancienne URL `/downtime/import-preview` y redirige. `/downtime` présente le tableau de bord provisoire du pilote événementiel V353. L'import reste limité aux données synthétiques et en attente de revue.
