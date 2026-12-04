# Stabilisation Stocks — implémentation et vérification

**But :** achever la revue métier du module existant : quantités par dépôt, valorisation, inventaires et clôtures, droits, portée des données, documents et responsive.

**Spécification :** demandes de poursuite du propriétaire après Grand livre V165 ; `docs/audit-erp/18-campagnes-inventaire.md`, parcours existants et charte `docs/design-system.md`. Garder le guidage dans les écrans actuels et les règles paramétrées de la société.

**Architecture :** corriger les règles serveur par une nouvelle V166 et jumelle ; conserver les migrations appliquées et les wrappers de modules. Réutiliser les composants, hooks et moteurs d'impression existants. Les trois domaines indépendants sont réalisés avec le workflow `superpowers:dispatching-parallel-agents` ; root orchestre les tests lourds et l'intégration.

## Contraintes

- Installation réelle V165, API8093/frontend8081 : aucune migration, relance ni écriture métier dans cette revue.
- Checkout partagé conservé ; modifications ciblées, aucune intégration Git ni déploiement.
- Conserver FIFO/CMP configurés, dates/âges des couches pendant transfert, comptabilisation et droits existants.
- Ne jamais fabriquer une clôture historique à partir d'un stock courant non justifié.
- Snapshot nouveau `{currency,basis,as_of,lines}`, devise société, anciennes lignes compatibles ; anciens snapshots inchangés.
- Caches/lectures tenant-scopés, listes financières exhaustives, erreurs explicites et relance manuelle.
- Documents : devise, unités et références explicites ; pas de total additionnant des unités incompatibles.

## Tâche 1 — Quantités, coûts, vues et clôture (agent backend)

- [x] Régressions d'abord sur V165 : stock du dépôt insuffisant, comptage local, transfert FIFO/âge, coût concurrent, frais/couches, reliquat non affecté, périmètre actif, fin de mois, projection API dépôts.
- [x] Observer le RED sur PostgreSQL jetable puis créer V166 et sa jumelle, sous contrôle de root.
- [x] Corriger les défauts et vérifier absence de régression sur sécurité, import, clôtures et schéma.

Ownership : `InventoryIntegrityIT`, V166/jumelle, `SchemaMigrationIT`, `InventoryController` uniquement.

## Tâche 2 — Portée des données et écrans (root)

- [x] Tester changement de société, exhaustivité au-delà de500/1000, absence de relance automatique et annulation d'export côté API.
- [x] Corriger hooks/cache/lectures, filtres de clôture et annulation sans fichier ni audit succès.
- [x] Aligner les KPI et les listes sur le dépôt choisi, le mois à date et la devise ; distinguer indisponible et zéro.
- [x] Harmoniser les six pages, champs, messages de guidage et erreurs ; intégrer le transfert GL partagé aux paramètres Stocks.
- [x] Contrôler les droits d'export globaux/sélections et les dialogues d'ajustement/transfert.

## Tâche 3 — Documents existants (agent documents + intégration root)

- [x] Tests rouges puis verts pour les unités, devises, références, précision et titres de bons.
- [x] Corriger le détail de clôture et ses exports, conserver une lecture honnête des anciens snapshots.
- [x] Ajouter le dépôt aux feuilles de comptage/recomptage et au classeur.
- [x] Intégrer les builders dans Transactions et contrôler CSV/Excel/PDF.

Ownership agent : nouveaux helpers/tests `inventory-print`, `InventoryCloseDetailDialog`, `InventoryCampaignSheet`, workbook, petits branchements warehouseLabel dans Panel/Recount. Root garde Transactions/Reporting/hooks.

## Tâche 4 — Vérification et livraison

- [x] API/SQL ciblés sur bases jetables ; tests unitaires, typage, lint, build et migrations jumelles.
- [x] Navigateur : quatre largeurs, droits, erreurs/récupération, filtres, annulation, parcours d'inventaire et documents relus.
- [x] Revue indépendante finale, corrections et revalidation des cas affectés.
- [x] Fiche38, README et preuves actualisés ; distinguer prêt techniquement, déploiement et recette client.

## Résultat

Lot préparé et vérifié ; V166 non déployée. Voir `docs/audit-erp/38-stocks-stabilisation.md` pour les preuves, limites CMP/FIFO et la recette client restante.
