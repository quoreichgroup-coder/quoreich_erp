# Session Production jusqu’à 08 h GMT

Reprise le 14 décembre 2026 à 05 h 54 GMT sur demande utilisateur. Périmètre : poursuivre les étapes PP localement, conserver le standard Navbar, Java 25, les bases jetables et la démonstration. `main` et le cloud restent exclus des modifications.

## Références officielles relues

- [SAP — Work Center and Routing](https://learning.sap.com/courses/applying-business-processes-in-production-planning-and-manufacturing-operations/work-center-and-routing_c518340f-3688-4656-b74b-81372ed62925) : opérations ordonnées, affectation de postes et temps techniques.
- [SAP — Production Version](https://learning.sap.com/courses/applying-business-processes-in-production-planning-and-manufacturing-operations/production-version_a243f1ee-fc0d-4bfc-b263-c251276ee9cf) : association explicite nomenclature/gamme, période, plage de lot et contrôles de cohérence.
- [Oracle — Work Definitions](https://docs.oracle.com/en/cloud/saas/supply-chain-and-manufacturing/25d/faumf/overview-of-work-definitions.html) : opérations, matières et ressources ; reprise de sources standard gérées par leur propriétaire.

Adaptation QERP : une gamme est un document Engineering distinct de la nomenclature dont ses valeurs initiales sont héritées. Son approbation vérifie l’article, l’unité, le site et les versions de postes ; elle ne certifie pas une capacité disponible. La version productive devra choisir les deux révisions et vérifier leur période commune. Aucun choix automatique par priorité Oracle ou code SAP n’est introduit.

## Ordre de travail

1. Circuit de soumission, approbation indépendante, rejet motivé, réouverture et révision des gammes, avec contenu gelé après soumission et preuves de concurrence.
2. Association explicite à une version productive et contrôles de cohérence, après qualification du circuit précédent.
3. Qualification SQL/API/UI, intégration dans les onglets standards, mise à jour des preuves et de la démonstration.

La question sur le remplacement automatique des périodes de gammes reste sans réponse. Le circuit initial refuse donc les chevauchements et ne clôt aucune ancienne période implicitement. Cette règle conservative permet la première approbation et des révisions à périodes disjointes ; elle ne prétend pas trancher la décision métier en attente.

## Livraison des versions productives et recette locale

Les migrations V285 à V287 couvrent la validation indépendante des gammes, les versions productives et leur liste paginée. Données de base permet de préparer une version. Transactions permet de la soumettre, de l’approuver, de la rejeter ou de la retirer avec motif. Contrôle présente son historique. Rapports calcule les composants et les minutes pour la quantité et la date demandées. La date de fin est exclue et les bornes de lot sont incluses.

Le 14 décembre, la recette dans le navigateur sur le port 8088 a confirmé le résultat de VER-000001. Pour 100 unités de PP-A au 1er janvier 2027, BOM-000001 et RTG-000002 donnent 400 unités de PP-C et 230 minutes théoriques. Le jeu de démonstration ajoute une gamme distincte du brouillon existant.

Les deux bases jetables passent chacune 190 contrôles PostgreSQL. La qualification couvre aussi 28 scénarios HTTP et les huit tests d’interface propres aux versions. Le contrat OpenAPI compte 518 chemins et le client TypeScript correspond au contrat. La règle de remplacement des périodes de gamme reste ouverte.

## Sélection des versions dans Rapports

Le rapport Besoins par version présente les versions approuvées actives dont les sources sont cohérentes. La date et la quantité facultatives filtrent la liste avant de choisir la version et sont reprises dans le calcul. La fin de validité est exclue. Les bornes de lot sont incluses et les neuf décimales sont conservées. Plusieurs résultats restent sélectionnables individuellement.

La recette navigateur sur le port 8088 a vérifié la disparition de VER-000001 au 1er janvier 2028 et le calcul au 5 mars 2027 pour 100 unités. Le résultat affiche 400 unités de PP-C et 230 minutes. Les onze scénarios de concurrence Engineering réussissent sur la base de qualification, dont la double création, la modification pendant une soumission et deux décisions simultanées sur une version productive.
