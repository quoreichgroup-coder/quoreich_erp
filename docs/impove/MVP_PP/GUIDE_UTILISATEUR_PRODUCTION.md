# Guide utilisateur — Production (PP)

Ce guide décrit le parcours disponible de bout en bout dans QERP Production : activation, droits, référentiels, préparation et validation des données industrielles, prévisions, contrôles et dépannage. Il vise un administrateur de société, un préparateur et un approbateur.

## 1. Périmètre livré

Production couvre aujourd’hui les sites, les nomenclatures, les postes Maintenance rattachés, les gammes, les versions productives, les prévisions importées et leurs instantanés du programme directeur (MPS). Les états de traitement et les historiques sont consultables selon les droits.

Les ordres de fabrication, leurs mouvements de stock et leur coût réel sont décrits dans le [guide des ordres de fabrication](../../guides/guide-utilisateur-ordres-de-fabrication.md). Le module ne crée pas encore de proposition d’approvisionnement, de réservation de capacité ni d’exécution MES. Le MPS est un instantané consultatif. La disponibilité des postes reste inconnue (`UNKNOWN`) : les heures et calendriers hérités ne constituent pas une preuve de capacité libre.

Le standard ERP de référence, ses choix retenus et leurs adaptations QERP sont documentés dans [ERP_REFERENCE_VS01.md](ERP_REFERENCE_VS01.md), [VS_02_PREPARATION.md](VS_02_PREPARATION.md) et [VS_03_PREVISIONS.md](VS_03_PREVISIONS.md). QERP reprend notamment l’effet des dates de validité, la séparation préparation/approbation et la traçabilité des sources; il n’essaie pas de reproduire les objets de changement SAP ni son moteur MRP.

## 2. Avant de commencer

1. Sélectionner la bonne société dans QERP. Les listes et droits Production sont isolés par société.
2. Demander à l’administrateur d’activer **Production** dans **Administration → Modules**. **Stocks (Inventory)** est une dépendance requise. L’activation du module et l’autorisation personnelle d’y accéder sont deux contrôles distincts.
3. Vérifier qu’un utilisateur a le droit de consultation, de préparation ou d’approbation nécessaire (voir §3).
4. Ajouter dans Stocks les produits fabriqués ou mixtes, stockés, actifs et munis d’une unité active. Réutiliser les articles existants : Production n’en crée pas de copie.
5. Pour utiliser les ressources, activer aussi **Maintenance**, créer les postes dans Maintenance et les rattacher à un site de Production.

Le menu Production suit la navigation standard QERP à six entrées : **Tableau de bord**, **Transactions**, **Données de base**, **Rapports**, **Contrôle** et **Paramètres**. Sur téléphone, les sous-onglets se présentent sur plusieurs lignes. L’URL conserve le sous-onglet choisi.

## 3. Rôles et autorisations

Les autorisations sont attribuées aux rôles dans **Paramètres → Rôles**, puis héritées par leurs membres. L’écran **Production → Paramètres → Autorisations** affiche les droits effectifs du compte courant dans la société; il est informatif et ne modifie pas les rôles. Un refus serveur reste prioritaire même si un bouton apparaît à l’écran.

| Permission | Ce qu’elle autorise | Utilisateurs habituels |
| --- | --- | --- |
| `production.read` | Consulter les données et rapports Production | Planificateur en lecture, auditeur |
| `production.manage` | Préparer et enregistrer les brouillons; simuler et publier les documents accessibles au préparateur | Méthodes, préparateur Production |
| `production.approve` | Approuver ou rejeter les documents soumis, selon les règles et états du document | Approbateur Production distinct du préparateur |
| `core.sites_manage` | Créer et administrer les sites partagés Core/SIS | Administrateur de référentiel |
| `production.resources_manage` | Rattacher ou désactiver des postes Maintenance sur les sites Production | Responsable des ressources |

Appliquer le moindre privilège : ne pas donner `production.approve` à tous les préparateurs. Les contrôles Production interdisent à l’auteur d’approuver son propre document. L’administration des sites est un droit Core partagé et ne se confond pas avec la gestion des nomenclatures. La gestion des postes ne confère pas le droit de modifier leur définition dans Maintenance. Le rôle système `admin` reçoit les permissions prévues par les migrations; pour les autres rôles, attribuer explicitement les seules permissions nécessaires.

L’activation d’un module ne donne pas ces permissions à chaque membre. Inversement, un rôle avec `production.read` ne contourne pas un module Production inactif ni sa dépendance Stocks.

## 4. Configurer les sites et les ressources

### Sites

1. Ouvrir **Production → Données de base → Sites de production**.
2. Créer un site avec un nom et un fuseau IANA (par exemple `Africa/Abidjan`). Le code est attribué par le serveur. Le fuseau du site sert aux dates locales proposées; si le fuseau est invalide, saisir explicitement la date demandée.
3. Réutiliser le site commun si le référentiel Core/SIS le fournit déjà. Un site est une identité de lieu et **n’est pas un entrepôt**. Les flux d’inventaire et la relation site-entrepôt ne sont pas encore paramétrés par ce parcours PP.

### Postes Maintenance

1. Activer Maintenance et vérifier qu’un poste de travail existe dans **Maintenance → Données de base → Postes**.
2. Dans **Production → Données de base → Postes de production**, choisir le poste et le site. Contrôler les heures/jour, l’effectif et le calendrier affichés comme valeurs héritées, puis confirmer le rattachement.
3. Le rattachement enregistre une photographie versionnée de la source. Si le poste ou son calendrier change, examiner la nouvelle version, revalider le rattachement et l’accepter explicitement dans la gamme concernée.
4. Consulter les événements dans **Production → Contrôle → Historique des postes**. Désactiver un rattachement le rend indisponible aux nouvelles préparations; l’historique reste consultable.

Les champs de disponibilité demeurent `UNKNOWN`; aucun calcul de charge ou de réservation n’est effectué.

## 5. Préparer, vérifier et approuver une nomenclature

1. Ouvrir **Production → Données de base → Nomenclatures → Nouvelle nomenclature**.
2. Sélectionner un site actif et un produit Stock actif de type fabriqué ou mixte, avec une unité active. La quantité de base est positive; le point et la virgule décimale sont acceptés (jusqu’à 18 chiffres entiers et 9 décimales).
3. Ajouter les composants du catalogue. Une ligne peut rester terminale ou référencer une révision enfant approuvée compatible avec le même site et le même article. Les composants liés sont validés et affichés avec leur provenance; les identifiants ne sont pas ressaisis.
4. Enregistrer le brouillon. Le code et la révision sont attribués par le serveur. Une révision issue d’un document existant conserve l’historique et les références de sa source.
5. Ouvrir la structure, saisir une date de besoin et une quantité, puis **Calculer les composants**. Les quantités exactes sont agrégées par article/unité; **Afficher le détail des chemins** permet de retracer la contribution de chaque branche. Aucune disponibilité de stock n’est affirmée.
6. Soumettre la nomenclature. Un utilisateur doté de `production.approve`, distinct de son auteur, l’examine dans **Transactions → Validations** puis approuve ou rejette avec motif selon le cas.
7. Pour remplacer une nomenclature approuvée, créer sa révision et la soumettre. L’approbation de la remplaçante clôt la période de l’ancienne à la date d’effet; ses données et événements restent dans l’historique. Les périodes sont de la forme `[début, fin[` : la date de fin est exclue. Les périodes qui se chevauchent ou les dépendances parentes incompatibles sont refusées.

Une nomenclature approuvée est figée. Pour corriger son contenu, créer une nouvelle révision plutôt que modifier l’ancienne.

## 6. Préparer les gammes et les versions productives

### Gamme

1. Dans **Production → Données de base → Gammes en brouillon**, créer une gamme depuis une nomenclature approuvée compatible. L’article, le site, l’unité, la base et la source sont hérités; le serveur attribue le code et les numéros d’opération (10, 20, 30…).
2. Donner un nom, décrire les opérations, choisir un rattachement de poste actif du même site et saisir les minutes de préparation et d’exécution.
3. Enregistrer, soumettre et faire approuver par une personne distincte si l’action est proposée. Les changements de poste source nécessitent une revalidation explicite.
4. Dans **Rapports → Temps des gammes**, choisir une gamme, une date et une quantité pour calculer les temps. La préparation est comptée une fois par opération et lot; l’exécution varie avec la quantité/base. Le résultat est une estimation théorique, pas une réservation de capacité.

### Version productive

1. Dans **Données de base → Versions**, associer une nomenclature et une gamme approuvées pour le même article, site et unité.
2. Vérifier les périodes proposées à partir des documents sources. La période doit être couverte par les deux sources; saisir au besoin des quantités minimales et maximales de lot.
3. Enregistrer le brouillon, le soumettre et le faire approuver avec le droit distinct `production.approve`.
4. Utiliser **Rapports → Besoins par version** pour sélectionner une date et une quantité. Le serveur ne propose qu’une version cohérente, approuvée, active et valide pour cette demande; sinon, corriger le référentiel ou la période.
5. Consulter **Transactions → Validations** et **Contrôle → Historique des versions** pour les décisions et révisions.

## 7. Importer et publier les prévisions

1. Ouvrir **Production → Rapports → Prévisions de production** et télécharger le modèle CSV dans l’écran.
2. Fournir un CSV UTF-8 de 5 000 lignes au plus, avec les cinq en-têtes exacts `source_ref,site_code,item_code,need_date,quantity`. Le séparateur peut être virgule, point-virgule ou tabulation. La référence de chaque ligne doit être non vide et unique; la date est `AAAA-MM-JJ`; le produit et le site doivent être actifs dans la société. La quantité doit être positive dans l’unité du produit.
3. Charger le fichier, examiner toutes les erreurs et les totaux groupés par date, site et produit. Une erreur invalide l’aperçu entier; corriger le fichier et recommencer.
4. Enregistrer une version. Le serveur attribue le numéro et conserve le fichier d’origine, l’auteur, la date, les références et les quantités; ouvrir l’historique pour relire les sources.
5. Pour simuler les ventes, sélectionner explicitement les lignes de commande disponibles pour chaque besoin. Le solde est recontrôlé par le serveur. Si aucune commande n’est sélectionnée, la prévision entière demeure le besoin et le module Ventes n’est pas requis.
6. Publier le résultat dans **Rapports → Programme directeur** avec `production.manage`. La publication produit un instantané MPS traçable aux références de prévision et, le cas échéant, aux commandes sélectionnées. La couverture partielle est signalée; un nouvel envoi identique est idempotent. Aucun MRP, ordre ni mouvement n’est déclenché.
7. Convertir les besoins en ordres dans **Production → Transactions → Programme directeur à convertir** avec `production.order` (SAP CO40 / CO41). L’écran montre le dernier besoin publié par article, site et date, la quantité déjà convertie, le reste et les ordres créés. Choisir la date de début et les dépôts de sortie et d’entrée, puis, par besoin, la version de fabrication (proposée si elle est la seule valide) et la quantité (le reste brut, réductible). « Convertir » crée un ordre ; « Convertir la sélection » convertit chaque besoin coché et regroupe les refus. Plusieurs ordres peuvent couvrir un besoin, jamais plus que sa quantité ; un ordre annulé rend sa quantité ; les ordres d’une version antérieure du besoin comptent sur la nouvelle. Le stock et les ordres ouverts ne sont pas déduits (pas de MRP). Les ordres créés suivent ensuite le cycle habituel.

## 8. Réglages, navigation et lecture des états

- **Paramètres → Règles** explique la validité, l’héritage et la séparation des validations.
- **Lancement et disponibilité** : un ordre lancé réserve ses composants non consommés dans son dépôt de sortie. Le contrôle au lancement suit le réglage des Stocks (**Stocks → Paramètres**, contrôle de disponibilité : arrêté, avertir, bloquer). En « avertir », l’alerte apparaît dans les réservations de Stocks avec l’ordre de fabrication. La réservation tombe quand l’ordre est terminé, clôturé ou annulé.
- **Lots** : pour un composant suivi par lot, la ligne de sortie propose les lots en stock du dépôt de sortie ; laissé sur « Lot automatique », Stocks choisit le lot qui périme le premier. Un retour sans lot rentre dans les lots sortis pour l’ordre. À l’entrée d’un produit suivi par lot, saisissez un numéro de lot ou laissez vide pour un numéro automatique. Un produit suivi par numéro de série ne se fabrique pas encore.
- **Rapports → Traçabilité des lots** : recherchez un lot, puis lisez ses composants à tous les niveaux ou les lots où il a servi (rappel de produit).
- **Paramètres → Autorisations** affiche les permissions effectives. Les boutons **Gérer les rôles** et **Gérer les activations** n’apparaissent que si le compte peut ouvrir les pages d’administration correspondantes.
- **Tableau de bord** présente les nombres de nomenclatures par état pour la société courante, toutes révisions comprises.
- **Transactions** sert aux validations soumises; **Contrôle** expose les historiques en lecture seule; **Rapports** présente les calculs et prévisions.
- Les listes paginées proposent un chargement supplémentaire. Les filtres de nomenclature (site, produit et état) sont mémorisés par société, compte et vue.
- Les données dépendantes sont rechargées après changement de société ou de compte. Les erreurs réseau affichent une action de reprise explicite; elles ne valent pas validation ou sauvegarde.

## 9. Parcours de contrôle avant recette

Utiliser uniquement une société de test et deux comptes distincts pour préparer et approuver. La recette minimale est :

1. Activer Stocks et Production; vérifier qu’un utilisateur sans `production.read`/`production.manage` ne peut pas consulter le module.
2. Créer un site avec fuseau valide; vérifier qu’un membre sans `core.sites_manage` ne peut pas le créer.
3. Créer et calculer une nomenclature; contrôler le total et un chemin; soumettre, puis vérifier que l’auteur ne peut pas s’auto-approuver.
4. Approuver avec le second compte; créer une remplaçante et contrôler la fermeture de période et l’historique.
5. Créer et calculer une gamme depuis le poste lié; modifier la source Maintenance puis vérifier que l’ancienne photographie est marquée et que son acceptation est explicite.
6. Créer/approuver une version, vérifier la sélection pour une date/quantité valide et son refus hors période/lot.
7. Charger un CSV valide et un CSV comportant un en-tête, une référence, un article, un site, une date ou une quantité invalides; vérifier l’absence de publication après erreur.
8. Simuler avec puis sans commandes; publier le MPS, rouvrir les détails des sources et rejouer la même demande pour vérifier l’idempotence.
9. Refaire les formulaires, listes, filtres, onglets, messages longs et tableaux à 320, 390, 768 et 1280 px en français et en anglais. Vérifier qu’aucun contrôle ni libellé ne sort de sa carte; tester le clavier, les champs invalides et les régions de tableaux défilantes.
10. Lancer les suites de composants Production, les tests PostgreSQL/Java d’intégration sur base jetable, le vérificateur de migrations jumelles, le contrôle i18n, le build et le parcours navigateur complet. Ne jamais faire cette qualification sur la base principale.

Les identifiants et étapes de la base jetable sont dans [BASE_JETABLE_TESTS.md](BASE_JETABLE_TESTS.md). Le lancement des services de recette et les résultats doivent être consignés dans le journal de session et reliés au commit testé. Les étapes 1 à 10 constituent la remise à l’utilisateur; ne déclarer la recette complète qu’après leur exécution.

## 10. Dépannage rapide

| Symptôme | Vérifier | Reprise |
| --- | --- | --- |
| Production n’apparaît pas | Activation de Production, dépendance Stocks, société courante, `production.read` ou `production.manage` | Administrateur : activer Stocks puis Production; attribuer le rôle minimal |
| Création de site refusée | `core.sites_manage` | Demander le droit Core au responsable des rôles |
| Aucun article éligible | Article Stock actif, mode fabriqué/mixte, unité active | Corriger le catalogue Stocks puis recharger |
| Aucun poste proposé | Maintenance active, poste actif, rattachement au même site | Créer/réactiver dans Maintenance puis rattacher dans Production |
| Source de gamme devenue obsolète | Version du poste, calendrier, site ou gamme source modifiés | Recharger, examiner les valeurs héritées et accepter explicitement la nouvelle version |
| Version impossible à approuver | Droit d’approbation, auteur du document, dates, source approuvée et dépendances | Faire intervenir un approbateur distinct puis corriger les périodes ou sources |
| Aperçu CSV vide/invalide | En-têtes, format UTF-8, séparateur, référence unique, codes catalogue, date et quantité | Corriger le fichier; l’aperçu refuse l’ensemble du lot si une ligne est invalide |
| Échec réseau pendant l’enregistrement | État réseau et message de l’écran | Utiliser la reprise proposée; vérifier l’historique avant de resoumettre une nouvelle version |


## Réduction des saisies — comparaison ERP (17 décembre 2026)

Références officielles consultées : [SAP — valeurs par défaut des nomenclatures](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/18ee18df146f46e9a7738186eebceaa7/4906c453f57eb44ce10000000a174cb4.html), [SAP — gammes](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/5e23dc8fe9be4fd496f8ab556667ea05/bf94d7531a4d414de10000000a174cb4.html), [Odoo — nomenclatures](https://www.odoo.com/documentation/19.0/applications/inventory_and_mrp/manufacturing/basic_setup/bill_configuration.html).

SAP prévoit des valeurs par défaut configurées et exploite les opérations et postes pour calculer les activités. Odoo réutilise les composants et opérations définis dans les nomenclatures. QERP adapte ce principe en conservant les références et versions des sources validées.

À la création d'une version de production, sélectionner une nomenclature propose désormais automatiquement la gamme lorsqu'une seule correspond au produit, au site et à l'unité. Les dates reprennent l'intersection des périodes des deux sources. Les champs restent visibles et modifiables. Avec plusieurs gammes, le choix reste explicite ; aucune priorité arbitraire n'est introduite. Les versions observées sont conservées pour détecter une source modifiée avant enregistrement. Une intersection de dates vide bloque l'enregistrement.

La suite du paramétrage reste à réaliser : valeurs par défaut de quantité de base par article/catégorie, préférences de site par entreprise et modèles d'opérations. Ces paramètres devront être persistés côté serveur, limités à l'entreprise et gérés par les droits appropriés. Les quantités techniques d'une recette restent à renseigner ou à reprendre d'une révision validée ; elles ne doivent pas être inventées par un défaut global.
