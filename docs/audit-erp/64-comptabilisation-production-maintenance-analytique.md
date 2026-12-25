# 64. Comptabilisation de la production, de la maintenance et de l'analytique : étude des standards

Étude du 25 décembre 2026. Demande du propriétaire : avant de toucher aux comptes de la Maintenance, comprendre comment les ERP de référence et les normes traitent la comptabilité analytique, industrielle, de maintenance et de production.

Cette étude ne modifie rien. Elle se termine par des décisions à prendre.

## 1. Question et méthode

**Question.** Comment un ERP de référence détermine-t-il les comptes et les objets de coût pour la production, la maintenance et l'analytique, et QERP suit-il ce standard ?

**Sources.** Documentation des éditeurs (help.sap.com, learning.sap.com, learn.microsoft.com, odoo.com, online-help.sagex3.com), le schéma et le code de QERP lus sur la pile locale en V477.

**Niveau de preuve.** Chaque affirmation porte une classe :

- `documenté` : écrit dans la documentation de l'éditeur ;
- `observé` : lu dans le schéma ou le code de QERP ;
- `déduit` : conclusion tirée de plusieurs sources, sans citation directe ;
- `non vérifié` : cherché, non trouvé.

## 2. Le modèle commun aux ERP

Tous les ERP étudiés séparent deux questions. C'est le point central de l'étude.

**Question 1 : quel compte général ?** Le compte vient d'une table de détermination. Elle croise la nature de l'opération et une classe portée par l'article ou le tiers. Le module ne garde pas de compte en champ libre.

**Question 2 : pour quel objet de coût ?** L'ordre de fabrication, l'ordre de maintenance, le centre de coût, le projet ne sont pas des comptes. Ils sont portés par la ligne d'écriture, comme une dimension.

| ERP | Question 1 : le compte | Question 2 : l'objet de coût | Preuve |
|---|---|---|---|
| SAP | Clé d'opération (stock, consommation, écart de prix) × classe de valorisation de l'article | Centre de coût, ordre, élément de projet, portés par la ligne du journal universel | documenté |
| Dynamics 365 | Comptes par groupe d'articles ou par article, et profil de comptabilisation de la production | Dimensions financières héritées de l'en-tête, de l'ordre, puis de l'intervenant | documenté |
| Sage X3 | Codes comptables associés aux écritures automatiques | Dimensions analytiques | documenté |
| Odoo | Comptes de la catégorie d'articles, et comptes d'en-cours dans les réglages | Distribution analytique | documenté |
| Sage 300 | Jeux de comptes par article, client, fournisseur | Segments de compte | déduit (étude du 28 nov. 2026, audit 35) |

Détail SAP à retenir : depuis S/4HANA, les natures de coût sont des comptes généraux. Il en existe deux types : coûts primaires, et coûts secondaires. Les coûts secondaires servent aux mouvements internes, par exemple l'imputation d'heures d'un atelier à un ordre (`documenté`).

## 3. Production (comptabilité industrielle)

### 3.1 Ce que font les ERP

| Étape | SAP | Dynamics 365 | Odoo | Sage X3 |
|---|---|---|---|---|
| Sortie de matières vers l'ordre | Consommation, compte selon la classe de l'article | Compte « coût estimé des matières consommées, en-cours » | Compte de coût de production en contrepartie | Écriture automatique de stock |
| Main-d'œuvre et machine | Imputation d'activité : l'ordre est débité, le centre de coût de l'atelier est crédité | Journaux de gamme | Coût horaire du poste de charge | Suivi de production |
| En-cours | Calculé en fin de période, puis réglé ; ou au fil de l'eau en version cloud | Comptes d'en-cours par groupe d'articles | Écriture d'en-cours passée et contre-passée à la demande | Interface comptable des en-cours |
| Écart à la clôture de l'ordre | Calculé quand l'ordre est livré ou clos techniquement, puis réglé sur un compte d'écart | Coût de revient réel à la fin | Non vérifié | Écarts générés par le calcul du coût de production |

Preuve : `documenté` pour SAP, Dynamics 365, Odoo et X3, sauf la case « non vérifié ».

Deux points SAP sont `contestés` dans les sources lues : la clé exacte du compte d'écart (PRD ou PRF) et le rôle de la clé GBB dans l'en-cours. Ils dépendent du paramétrage de chaque installation et ne changent pas la conclusion.

### 3.2 Ce que dit le SYSCOHADA

Les en-cours de production se portent en classe 3 (33 et 34). Leur contrepartie est un compte de variation des stocks de produits, en classe 7. La production immobilisée a son propre compte de produits. Le coût de production est une somme de charges (`documenté` pour le principe, guide d'application du SYSCOHADA).

La numérotation exacte des comptes 72 et 73 diffère selon les supports consultés (`contesté`). Elle est à confirmer par l'expert-comptable sur le texte officiel du SYSCOHADA révisé.

### 3.3 Ce que fait QERP

| Étape | QERP | Preuve |
|---|---|---|
| Sortie de matières | Mouvement de stock, rôles `INVENTORY` et `STOCK_VARIATION`, selon le jeu de comptes de l'article | observé |
| En-cours | Écriture de fin de période, contre-passée le lendemain : rôles `PRODUCTION_WIP` et `PRODUCTION_WIP_VARIATION`, selon le jeu de comptes de l'article fabriqué | observé |
| Écart | Origine `production_variance` au catalogue de transfert | observé |

**Lecture.** QERP suit le modèle : aucun compte en champ libre, détermination par rôle et par jeu de l'article, en-cours à la clôture comme en SAP classique et comme le veut le SYSCOHADA.

**Écarts de forme.**

- Les deux rôles de production sont rangés sous le module Stocks.
- La Production n'a pas d'onglet « Comptabilisation » dans ses paramètres.
- La valorisation de la main-d'œuvre et des machines (taux d'activité, section de l'atelier créditée) n'a pas été lue en détail dans cette étude (`non vérifié`).

## 4. Maintenance

### 4.1 Ce que font les ERP

**SAP.** L'ordre de maintenance est un collecteur de coûts. Il reçoit :

- les pièces sorties du magasin, au compte de consommation déterminé par l'article ;
- la main-d'œuvre interne, par imputation d'activité depuis le centre de coût de l'atelier ;
- les prestations externes, par une commande imputée à l'ordre.

En fin de période, l'ordre est **réglé** vers un récepteur : le plus souvent le centre de coût de l'équipement, sinon une immobilisation, une immobilisation en cours ou un élément de projet. Après le règlement, le solde de l'ordre est nul (`documenté`).

**Dynamics 365.** L'ordre de travail est relié à un projet. Les consommations passent par trois journaux de projet : heures, articles, dépenses. Les dimensions financières viennent de l'en-tête du journal, puis du projet de l'ordre, puis de l'intervenant (`documenté`). La comptabilisation par catégorie n'a été trouvée que dans une documentation archivée (`non vérifié` pour la version actuelle).

**Odoo.** Aucune documentation officielle ne décrit d'écriture comptable née d'une demande de maintenance. Des modules tiers ajoutent une imputation analytique, ce qui indique qu'elle n'est pas standard (`déduit`, source faible).

**Sage X3 et Sage 300.** Rien trouvé sur la comptabilisation de la maintenance (`non vérifié`).

### 4.2 Ce que fait QERP

| Élément | QERP | Preuve |
|---|---|---|
| Pièces sorties pour un ordre | Mouvement de stock `maintenance_issue`. Le compte débité est `eam_settings.parts_consumption_account_id` s'il est renseigné, sinon la variation de stock. La ligne porte la section analytique de l'ordre. | observé |
| Main-d'œuvre | À la confirmation ou à la clôture financière : débit `labour_expense_account_id`, crédit `labour_absorption_account_id`, heures × taux horaire, section analytique de l'ordre | observé |
| Prestations externes | Commande d'achat ; la clôture financière refuse un ordre qui a des engagements ouverts | observé |
| Objet de coût | La section analytique de l'ordre, héritée de l'équipement (décision D-B du gel Maintenance) | observé |
| Règlement de l'ordre | Aucun : le coût va directement sur la section | observé |

### 4.3 Comparaison

| Point | Standard | QERP | Verdict |
|---|---|---|---|
| Ordre = objet de coût, pas un compte | Oui partout | Oui, par la section analytique | Conforme |
| Compte des pièces | Déterminé par l'article (classe de valorisation, groupe d'articles) | Un seul compte pour toute la société, dans les réglages du module | **Écart** |
| Comptes de main-d'œuvre | Table de détermination de l'ERP | Deux comptes dans les réglages du module | **Écart** |
| Atelier crédité | Le centre de coût de l'atelier est crédité des heures imputées | L'écriture ne porte que la section de l'ordre : aucune section d'atelier n'est créditée | **Écart** |
| Taux horaire | Tarif par type d'activité et par centre de coût, daté | Taux porté par chaque confirmation | Écart mineur |
| Règlement en fin de période | Vers centre de coût, immobilisation, projet | Imputation directe à la section | Simplification acceptable |
| Maintenance immobilisable | Règlement vers une immobilisation ou une immobilisation en cours | Non trouvé | À vérifier |

**Lecture.** Le principe est bon : l'ordre est un objet de coût et non un compte. Mais les trois comptes de la Maintenance sont le seul endroit de QERP où un module garde des comptes dans ses propres réglages. Tous les ERP étudiés passent par leur table de détermination.

Conséquences concrètes de cet écart :

- les trois comptes n'apparaissent pas dans l'écran central de comptabilisation ni dans la liste de contrôle du grand livre ;
- un article ne peut pas avoir son propre compte de consommation en maintenance ;
- le contrôle « compte attendu dans telle classe » ne s'applique pas à eux.

Un point est déjà traité : ces comptes suivent un compte remplacé (`observé`, déclencheur `trg_eam_follow_replaced_account`).

## 5. Comptabilité analytique

**Standard.** L'analytique est une couche de dimensions sur les écritures, pas un second plan de comptes. SAP porte centre de coût, ordre et projet sur la ligne. Dynamics 365 utilise des dimensions financières. Odoo utilise une distribution analytique, en pourcentages, sur un ou plusieurs comptes analytiques (`documenté`).

**QERP.** Axes analytiques séparés du compte, valeurs hiérarchiques et datées, règles obligatoire ou interdit par préfixe de compte, une valeur par axe et par ligne d'écriture (`observé`, V19). Un projet est une valeur d'axe (V111). L'ordre de maintenance porte une section.

**Lecture.** Conforme au standard. Deux différences :

- QERP n'a pas de **répartition en pourcentages** sur plusieurs sections pour une même ligne ;
- QERP n'a pas d'**imputation interne** entre sections, c'est-à-dire l'équivalent des coûts secondaires de SAP. C'est ce manque qui explique l'écart « atelier non crédité » de la Maintenance.

## 6. Conclusion

| Domaine | Verdict |
|---|---|
| Détermination des comptes (rôles + jeux de comptes) | Conforme au modèle SAP et Sage 300 |
| Production | Conforme ; rangement des rôles à revoir |
| Analytique | Conforme ; pas de répartition en pourcentages ni d'imputation interne |
| Maintenance | Principe conforme ; **trois comptes hors du modèle**, atelier non crédité |

La proposition « passer les trois comptes de la Maintenance en rôles » va donc dans le sens du standard. Elle ne suffit pas à elle seule : le standard détermine aussi le compte des pièces par l'article, et crédite l'atelier.

## 7. Décisions à prendre

| N° | Décision | Option conforme au standard |
|---|---|---|
| D1 | Les trois comptes de la Maintenance deviennent-ils des rôles comptables ? | Oui : trois rôles dans un module Maintenance du catalogue, comptes actuels repris sans changement d'écriture |
| D2 | Le compte des pièces de maintenance peut-il dépendre de l'article ? | Oui : le jeu de comptes de l'article prime, sinon le rôle de la société |
| D3 | L'atelier est-il crédité des heures imputées aux ordres ? | Oui : une section « atelier » portée par la ligne de crédit |
| D4 | Le taux horaire devient-il un tarif daté par type d'activité ? | Oui en SAP ; à juger selon le besoin réel |
| D5 | Les rôles de production passent-ils dans un module Production du catalogue, avec un onglet « Comptabilisation » ? | Oui, changement de rangement seulement |
| D6 | Faut-il une répartition analytique en pourcentages ? | Présente dans Odoo ; hors du besoin exprimé à ce jour |
| D7 | Faut-il traiter la maintenance immobilisable (règlement vers une immobilisation) ? | Oui en SAP ; à vérifier d'abord dans l'existant |

D1, D2 et D5 sont des alignements de forme, sans changement d'écriture. D3, D4, D6 et D7 changent le comportement et demandent un audit propre avant tout code.

La Maintenance et la Production appartiennent à d'autres sessions. Toute réalisation passe par le fichier de coordination.

## 8. Limites de l'étude

- Les ERP n'ont pas été manipulés : seule leur documentation publique a été lue.
- Sage 300 : aucun module natif de production ou de maintenance n'a été confirmé ni infirmé.
- Sage X3 : la comptabilisation de la maintenance n'a pas été trouvée.
- Dynamics 365 : la comptabilisation des journaux de l'ordre de travail vient d'une documentation archivée.
- QERP : la valorisation de la main-d'œuvre de production et la maintenance immobilisable n'ont pas été lues en détail.
- La numérotation SYSCOHADA des comptes de variation et de production immobilisée est à confirmer par l'expert-comptable.

## 9. Sources

- SAP, règlement des ordres de maintenance : https://learning.sap.com/courses/customizing-in-sap-s-4hana-asset-management/settlement
- SAP, récepteurs de règlement et exemple : https://help.sap.com/saphelp_470/helpdata/en/5b/ae39a94b8611d182ba0000e829fbfe/content.htm
- SAP, clôture de période des ordres de maintenance : https://learning.sap.com/courses/implementing-sap-s-4hana-cloud-public-edition-asset-management/explaining-period-end-closing-maintenance-orders-bf7-_ffb678d5-4ed4-49fe-aac1-2fd5ac6fc4c5
- SAP, clôture de période d'un ordre de fabrication : https://learning.sap.com/courses/cost-object-controlling-in-sap-s-4hana/period-end-closing-for-production-order-in-mto-scenario
- SAP, règlement d'un ordre de fabrication livré : https://learning.sap.com/courses/detailing-production-accounting-by-order/analyzing-the-settlement-of-a-finally-delivered-production-order-1
- SAP, journal universel : https://learning.sap.com/courses/outlining-cost-management-and-profitability-analysis/discussing-the-concept-of-the-universal-journal_f62cf151-5562-44f5-8ff6-df16fb232e94
- SAP PRESS, coûts primaires et secondaires : https://blog.sap-press.com/primary-and-secondary-costs-in-sap-s4hana
- Microsoft, écritures de production : https://learn.microsoft.com/en-us/dynamics365/finance/general-ledger/production-posting
- Microsoft, écritures d'un flux de production : https://learn.microsoft.com/en-us/training/modules/configure-subcontracting-flow-dyn365-supply-chain-mgmt/17-ledger-prod-flow
- Microsoft, consommations d'un ordre de travail : https://learn.microsoft.com/en-us/dynamics365/supply-chain/asset-management/consumption/register-consumption
- Odoo, coûts des en-cours : https://www.odoo.com/documentation/19.0/applications/inventory_and_mrp/manufacturing/basic_setup/work_in_progress.html
- Odoo, valorisation des stocks : https://www.odoo.com/documentation/19.0/applications/finance/accounting/get_started/inventory_valuation.html
- Odoo, comptabilité analytique : https://www.odoo.com/documentation/17.0/applications/finance/accounting/reporting/analytic_accounting.html
- Sage X3, interface comptable des en-cours : https://online-help.sagex3.com/erp/12/en-us/Content/FCT/FUNWIPACC.htm
- Sage X3, codes comptables : https://online-help.sagex3.com/erp/12/en-us/Content/FCT/GESCAC.htm
- OHADA, guide d'application du SYSCOHADA : https://www.ohada.com/uploads/actualite/3504/Guide-d-application-du-SYSCOHADA.pdf
