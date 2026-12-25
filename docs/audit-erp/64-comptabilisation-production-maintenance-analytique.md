# 64. Comptabilisation de la production, de la maintenance et de l'analytique : étude des standards

Étude du 25 décembre 2026. Demande du propriétaire : avant de toucher aux comptes de la Maintenance, comprendre comment les ERP de référence et les normes traitent la comptabilité analytique, industrielle, de maintenance et de production.

Cette étude ne modifie rien. Elle se termine par des décisions à prendre.

## 1. Question et méthode

**Question.** Comment un ERP de référence détermine-t-il les comptes et les objets de coût pour la production, la maintenance et l'analytique, et QERP suit-il ce standard ?

**Sources.** Pages des éditeurs (SAP, Microsoft, Odoo, Sage), le schéma et le code de QERP lus sur la pile locale en V477, l'historique du dépôt.

**Niveau de preuve.** Chaque affirmation porte une classe :

| Classe | Sens | Peut fonder une décision |
|---|---|---|
| `documenté` | Lu sur la page de l'éditeur | Oui |
| `observé` | Lu dans le schéma, le code ou l'historique de QERP | Oui |
| `résumé` | Vu dans un résumé de recherche, page non relue | Non |
| `déduit` | Conclusion sans citation directe | Non |
| `non vérifié` | Cherché, non trouvé | Non |

Les ERP n'ont pas été manipulés. Beaucoup de points restent `résumé` ou `déduit` : la section 8 les liste.

## 2. Le modèle commun aux ERP

Les ERP étudiés séparent deux questions.

**Question 1 : quel compte général ?** Le compte vient d'un paramétrage de l'ERP, pas d'un champ libre saisi à chaque opération.

**Question 2 : pour quel objet de coût ?** L'ordre, le centre de coût, le projet ne sont pas des comptes. Ils accompagnent la ligne d'écriture.

| ERP | Question 1 : le compte | Question 2 : l'objet de coût | Preuve |
|---|---|---|---|
| SAP | Détermination des comptes de la gestion des articles | Centre de coût, ordre, projet portés par la ligne du journal universel | Q1 `résumé`, Q2 `résumé` |
| Dynamics 365 | Comptes de production sur le profil de comptabilisation des stocks, ou sur le groupe de production. Un paramètre choisit le principe : « article et ressource », « article et catégorie » ou « groupes de production ». | Dimensions financières : en-tête du journal, puis projet de l'ordre, puis site, puis article ou ressource | `documenté` |
| Odoo | Compte d'en-cours et compte de frais généraux d'en-cours, dans les réglages de la comptabilité | Distribution analytique | `résumé` |
| Sage X3 | Codes comptables associés aux écritures automatiques | Dimensions analytiques | Q1 `résumé`, Q2 `déduit` |
| Sage 300 | Jeux de comptes par article, client, fournisseur | Segments de compte | `déduit` |

À retenir de Dynamics 365 : le compte peut être porté par l'**article**, par la **ressource** ou par la **catégorie**. Ce n'est donc pas toujours une table centrale : c'est parfois la fiche de référence qui porte le compte.

SAP, point `résumé` : depuis S/4HANA, les natures de coût sont des comptes généraux, de type « coûts primaires » ou « coûts secondaires ».

## 3. Production (comptabilité industrielle)

### 3.1 Ce que font les ERP

| Étape | Ce qui est établi | Preuve |
|---|---|---|
| En-cours, SAP | Calculé en fin de période sur les ordres non livrés, puis réglé | `résumé` |
| Écart, SAP | Calculé quand l'ordre est livré ou clos techniquement, puis réglé | `résumé` |
| En-cours, Dynamics 365 | Comptes d'en-cours définis sur le profil de comptabilisation ou le groupe de production | `documenté` |
| En-cours, Odoo | Écriture d'en-cours passée à la main, au coût constaté à cet instant | `résumé` |
| En-cours, Sage X3 | Une interface comptable des en-cours passe les suivis de production et les écarts | `résumé` |

La clé SAP du compte d'écart diffère selon les sources lues. Elle dépend de chaque installation et ne change pas la conclusion.

### 3.2 Ce que fait QERP

| Étape | QERP | Preuve |
|---|---|---|
| Sortie de matières | Mouvement de stock : rôles `INVENTORY` et `STOCK_VARIATION`, selon le jeu de comptes de l'article | `observé` |
| Main-d'œuvre | Taux horaire porté par l'opération de l'ordre (`production_order_operations.hourly_rate`) ; réglage `require_activity_rate` | `observé` |
| En-cours | Écriture de fin de période, contre-passée le lendemain : rôles `PRODUCTION_WIP` et `PRODUCTION_WIP_VARIATION`, selon le jeu de comptes de l'article fabriqué | `observé` |
| Écart | À la clôture de l'ordre : l'écart entre coût réel et coût entré en stock corrige le coût moyen et passe une écriture stock / variation de stock, origine `production_variance` | `observé` |
| Comptes par défaut | SYSCOHADA : 341 et 734. Plan français : 331 et 7133. | `observé` |

**Lecture.** QERP n'a aucun compte en champ libre en production. L'en-cours à la clôture et l'écart à la fin de l'ordre correspondent à ce que les sources décrivent pour SAP.

**Points de forme.**

- Les deux rôles de production sont rangés sous le module Stocks.
- La Production n'a pas d'onglet « Comptabilisation » dans ses paramètres.
- La main-d'œuvre de production ne donne pas d'écriture propre : elle entre dans le coût de l'ordre. À confirmer par un audit dédié.

Les comptes 341 et 734 par défaut sont à confirmer par l'expert-comptable sur le texte du SYSCOHADA révisé.

## 4. Maintenance

### 4.1 Ce que font les ERP

**SAP** (`documenté`, pages de formation S/4HANA) :

- l'ordre de maintenance collecte les coûts ; il est débité des coûts réels ;
- les coûts viennent des confirmations de temps, des sorties de pièces en stock, des réceptions de pièces hors stock et des prestations acceptées ;
- les prestations externes passent par des commandes d'achat imputées à l'ordre ;
- l'ordre est **réglé** vers un récepteur, le plus souvent le centre de coût de l'objet maintenu ; il peut aussi être réglé vers un élément de projet ou une immobilisation ;
- le règlement tourne en général automatiquement, à intervalles réguliers.

Deux points SAP ne sont **pas** écrits dans les pages lues :

- comment le compte des pièces est déterminé ;
- quel objet est crédité quand les heures internes sont imputées à l'ordre.

Ils restent `déduit`. Je ne peux donc pas affirmer, sur preuve, que SAP crédite le centre de coût de l'atelier ni que le compte des pièces vient de l'article.

**Dynamics 365** (`documenté`) : les consommations d'un ordre de travail passent par trois journaux de projet distincts : heures, articles, dépenses. La page ne dit pas comment les comptes sont déterminés.

**Odoo** : aucune page officielle trouvée sur une écriture née d'une demande de maintenance (`non vérifié`).

**Sage X3 et Sage 300** : rien trouvé (`non vérifié`). La page d'aide Sage 300 sur le suivi des coûts par projet a refusé la lecture.

### 4.2 Ce que fait QERP

| Élément | QERP | Preuve |
|---|---|---|
| Pièces sorties pour un ordre | Mouvement de stock. Compte débité : `eam_settings.parts_consumption_account_id` s'il est renseigné, sinon la variation de stock. La ligne porte la section analytique de l'ordre. | `observé` |
| Main-d'œuvre | Débit `labour_expense_account_id`, crédit `labour_absorption_account_id`, heures × taux horaire de la confirmation, section analytique de l'ordre | `observé` |
| Prestations externes | Commande d'achat ; la clôture financière refuse un ordre qui a des engagements ouverts | `observé` |
| Objet de coût | La section analytique de l'ordre, héritée de l'équipement | `observé` |
| Règlement de l'ordre | Aucun : le coût va directement sur la section | `observé` |
| Compte remplacé | Les trois comptes suivent un compte remplacé (V351) | `observé` |

**Origine du choix.** L'en-tête de la migration V350 écrit : « Décision du propriétaire (19/12/2026) : le compte est sélectionnable lors du paramétrage. Vide = variation de stock (comportement antérieur), sans compte imposé. » Le compte des pièces dans les réglages de la Maintenance est donc une décision prise, pas un oubli (`observé`).

### 4.3 Comparaison

| Point | Standard | QERP | Verdict |
|---|---|---|---|
| Ordre = objet de coût, pas un compte | SAP : oui (`documenté`) | Oui, par la section analytique | Conforme |
| Prestations externes par commande imputée | SAP : oui (`documenté`) | Oui | Conforme |
| Règlement en fin de période vers un récepteur | SAP : oui (`documenté`) | Imputation directe à la section | Simplification |
| Règlement vers une immobilisation | SAP : possible (`documenté`) | Non trouvé | Manque à confirmer |
| Compte des pièces | Non établi par les pages lues | Un compte pour la société, dans les réglages du module | Non tranché |
| Comptes de main-d'œuvre | Dynamics : compte porté par l'article, la ressource ou la catégorie, selon le principe choisi | Deux comptes dans les réglages du module | Différent |
| Atelier crédité des heures | Non établi par les pages lues | Aucune section d'atelier | Non tranché |

**Lecture.** Sur ce que les sources établissent, QERP suit le principe SAP : l'ordre est un collecteur de coûts, pas un compte. Les différences établies sont l'absence de règlement en fin de période et de règlement vers une immobilisation.

Ma proposition précédente, « passer les trois comptes en rôles », n'est **pas démontrée** comme étant le standard. Deux formes existent dans les ERP lus et dans QERP :

- **le rôle comptable** de la société, comme pour les ventes ou les achats ;
- **le compte porté par une fiche de référence**, comme Dynamics le fait pour la ressource ou la catégorie, et comme QERP le fait déjà pour les catégories d'immobilisations, les catégories de notes de frais, les codes de taxe et les comptes de trésorerie.

Conséquences observées de la forme actuelle, quelle que soit la forme retenue :

- les trois comptes n'apparaissent pas dans l'écran central de comptabilisation ni dans la liste de contrôle du grand livre ;
- le contrôle « compte attendu dans telle classe » ne s'applique pas à eux.

## 5. Comptabilité analytique

**Standard.** Dynamics 365 porte des dimensions financières sur les lignes, héritées en couches (`documenté`). Odoo distribue un coût sur un ou plusieurs comptes analytiques (`résumé`). SAP porte les objets de contrôle de gestion sur la ligne du journal universel (`résumé`).

**QERP.** Axes analytiques séparés du compte, valeurs hiérarchiques et datées, règles obligatoire ou interdit par préfixe de compte, une valeur par axe et par ligne d'écriture. Un projet est une valeur d'axe. L'ordre de maintenance porte une section (`observé`).

**Lecture.** QERP suit le même principe : l'analytique est une couche sur les écritures. Deux fonctions vues ailleurs n'existent pas dans QERP :

- la répartition d'une ligne en pourcentages sur plusieurs sections ;
- l'imputation interne d'une section à une autre.

## 6. Conclusion

| Domaine | Verdict |
|---|---|
| Détermination des comptes par rôles et jeux de comptes | Cohérente avec les ERP lus |
| Production | Conforme sur l'en-cours et l'écart ; rangement des rôles à revoir |
| Analytique | Même principe ; pas de répartition en pourcentages ni d'imputation interne |
| Maintenance | Principe conforme à SAP ; pas de règlement de fin de période ; forme des trois comptes non tranchée par les sources |

## 7. Décisions à prendre

| N° | Décision | Ce que disent les sources |
|---|---|---|
| D1 | Où ranger les trois comptes de la Maintenance : rôles de la société, ou fiche de référence (type d'activité, catégorie de pièce) ? | Les deux formes existent ; aucune n'est démontrée comme la seule conforme |
| D2 | Les trois comptes doivent-ils apparaître dans l'écran central et dans les contrôles du grand livre ? | Sans source externe : c'est une exigence de cohérence interne |
| D3 | Faut-il un règlement de l'ordre de maintenance en fin de période ? | SAP : oui |
| D4 | Faut-il traiter la maintenance immobilisable ? | SAP : règlement possible vers une immobilisation |
| D5 | Les rôles de production passent-ils dans un module Production, avec un onglet « Comptabilisation » ? | Rangement seulement |
| D6 | Faut-il créditer une section d'atelier des heures imputées ? | Non établi : à étudier avant de décider |
| D7 | Faut-il une répartition analytique en pourcentages ? | Vue dans Odoo ; hors du besoin exprimé |

D2 et D5 sont des changements de présentation. D1, D3, D4, D6 et D7 changent le modèle : chacun demande son propre audit avant tout code.

D1 revient sur une décision du propriétaire du 19 décembre 2026. La Maintenance et la Production appartiennent à d'autres sessions : toute réalisation passe par le fichier de coordination.

## 8. Limites de l'étude

- Les ERP n'ont pas été manipulés.
- SAP : la détermination du compte des pièces et le crédit de l'atelier ne sont pas écrits dans les pages lues.
- SAP, production : les faits viennent de résumés de recherche, non de pages relues.
- Odoo : la page des en-cours n'a été lue qu'en partie.
- Sage 300 : aucune page lue ; l'existence d'un collecteur de coûts natif n'est ni confirmée ni infirmée.
- Sage X3 : la comptabilisation de la maintenance n'a pas été trouvée.
- Dynamics 365 : la page des ordres de travail ne décrit pas la détermination des comptes.
- QERP : la main-d'œuvre de production et la maintenance immobilisable n'ont pas été lues en détail.

Ce qui lèverait ces limites : un accès à une instance de démonstration SAP ou Sage, ou l'avis de l'expert-comptable sur la pratique locale en comptabilité de gestion.

## 9. Sources

Pages lues :

- SAP, coûts de l'ordre de maintenance : https://learning.sap.com/courses/customizing-in-sap-s-4hana-asset-management/costing_ed434b34-23eb-442e-85ed-e3e100f8d1bc
- SAP, règlement de l'ordre de maintenance : https://learning.sap.com/courses/customizing-in-sap-s-4hana-asset-management/settlement_c40717b8-4eb7-4b1d-a659-e1512361b1ca
- SAP, clôture de période des ordres de maintenance : https://learning.sap.com/courses/implementing-sap-s-4hana-cloud-public-edition-asset-management/explaining-period-end-closing-maintenance-orders-bf7-_ffb678d5-4ed4-49fe-aac1-2fd5ac6fc4c5
- Microsoft, consommations d'un ordre de travail : https://learn.microsoft.com/en-us/dynamics365/supply-chain/asset-management/consumption/register-consumption
- Microsoft, écritures de production : https://learn.microsoft.com/en-us/dynamics365/finance/general-ledger/production-posting
- Odoo, coûts des en-cours (lue en partie) : https://www.odoo.com/documentation/19.0/applications/inventory_and_mrp/manufacturing/basic_setup/work_in_progress.html

Pages vues en résumé de recherche seulement :

- SAP, clôture de période d'un ordre de fabrication : https://learning.sap.com/courses/cost-object-controlling-in-sap-s-4hana/period-end-closing-for-production-order-in-mto-scenario
- SAP, journal universel : https://learning.sap.com/courses/outlining-cost-management-and-profitability-analysis/discussing-the-concept-of-the-universal-journal_f62cf151-5562-44f5-8ff6-df16fb232e94
- SAP PRESS, coûts primaires et secondaires : https://blog.sap-press.com/primary-and-secondary-costs-in-sap-s4hana
- Odoo, comptabilité analytique : https://www.odoo.com/documentation/17.0/applications/finance/accounting/reporting/analytic_accounting.html
- Sage X3, interface comptable des en-cours : https://online-help.sagex3.com/erp/12/en-us/Content/FCT/FUNWIPACC.htm
- Sage X3, codes comptables : https://online-help.sagex3.com/erp/12/en-us/Content/FCT/GESCAC.htm
- OHADA, guide d'application du SYSCOHADA : https://www.ohada.com/uploads/actualite/3504/Guide-d-application-du-SYSCOHADA.pdf

Dépôt : migrations V105, V350, V351, V382 ; schéma lu sur la pile locale en V477.
