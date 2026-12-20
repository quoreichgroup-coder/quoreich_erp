# VS-02 — préparation de la prochaine tranche Engineering

14 décembre 2026. Cadrage de VS-02. **Mise à jour de session :** l’utilisateur a choisi les postes Maintenance rattachés explicitement aux sites. Le socle de rattachement et les gammes discrètes en brouillon sont maintenant disponibles localement ; voir [la livraison des étapes 1 et 2](LIVRAISON_VS02_ETAPES1_2.md). Les recettes et versions productives restent hors de cet incrément.

## Références officielles consultées

- [SAP Learning — Master Data as the Foundation](https://learning.sap.com/courses/applying-business-processes-in-production-planning-and-manufacturing-operations/master-data-as-the-foundation_f99f1ecc-3b91-44a2-9533-4ebd882f029e) : les articles et nomenclatures précèdent les gammes ; les postes doivent être résolus avant leur affectation aux opérations. La version productive associe une nomenclature et une gamme.
- [SAP Learning — Work Center and Routing](https://learning.sap.com/courses/applying-business-processes-in-production-planning-and-manufacturing-operations/work-center-and-routing_c518340f-3688-4656-b74b-81372ed62925) : la gamme décrit les opérations, leur ordre, les temps et leurs postes. Ces données servent ensuite à la planification, aux capacités et aux coûts.
- [Oracle Manufacturing — Work definitions](https://docs.oracle.com/en/cloud/saas/supply-chain-and-manufacturing/25d/faumf/overview-of-work-definitions.html) : les définitions regroupent opérations, matières et ressources. Les opérations standard référencées permettent de reprendre les valeurs validées plutôt que de ressaisir leurs ressources.

Adaptation QERP proposée : réutiliser les identités article, unité, site, nomenclature et révision déjà validées ; créer seulement les objets Engineering propres à Production. Le choix d'une version doit reprendre ses sources avec leurs identifiants et versions. Les séquences d'opérations et références sont attribuées ou reprises côté serveur. Les catégories de contrôle SAP, ses transactions et ses codes de statut ne sont pas copiés.

## Réutilisation établie et frontière à résoudre

VS-01 fournit les sites, nomenclatures versionnées, calculs exacts, permissions, audit, reprise de requêtes et le circuit d'approbation indépendant. Le dépôt de référence contient aussi des gammes, postes et calendriers Maintenance. Ces objets décrivent le domaine Maintenance : leur présence ne prouve pas l'existence du contrat canonique de ressources SIS utilisable en production.

Ne pas copier les gammes Maintenance sous un nouveau nom, assimiler un équipement à un poste productif, créer un faux registre SIS ou considérer une disponibilité inconnue comme libre. Les références MASTER/STR originales et les contrats SIS signalés manquants dans le dossier initial restent à rapprocher.

## Ordre candidat de réalisation

1. Résoudre le propriétaire et le contrat des ressources : identifiants stables, entreprise/site, unités de capacité, calendriers, versions et politique `UNKNOWN`.
2. Définir les gammes/recettes Production en brouillon, avec opérations ordonnées, références aux ressources résolues et temps exacts ; préciser temps fixes, temps proportionnels et quantité de base.
3. Réutiliser les opérations standard validées, montrer les valeurs héritées et conserver la provenance ; exiger une nouvelle révision pour modifier une source libérée.
4. Associer explicitement une révision approuvée de nomenclature et une révision de gamme/recette à une version productive. Vérifier entreprise, site, article, unité, période et éventuelle plage de lot sans choix implicite ambigu.
5. Qualifier soumission, approbation indépendante, idempotence, concurrence et historique avant de rendre la version sélectionnable par Planning.

## Points de décision avant données productives

- Unités de temps, règles de conversion, distinction cadence/temps, quantités indivisibles et arrondi final.
- Frontière entre gamme discrète et recette de procédé ; ne pas supprimer les exigences continues/mining du programme.
- Politique de remplacement coordonné lorsque des parents approuvés référencent une ancienne version enfant : VS-01 refuse leur invalidation et ne les relie jamais silencieusement à une nouvelle révision.
- Contrat de workflow transverse Core : l'actuel circuit PP est transactionnel, mais ne fournit pas les tâches/routages/escalades d'un moteur transversal.
- Critères de disponibilité SIS/EAM ; aucun calcul de capacité fiable sans ces sources.

## Placement dans la navigation standard

Les prochaines capacités s'intègrent dans les six entrées existantes. Les gammes/recettes et versions productives deviendraient des onglets de Données de base seulement une fois leurs parcours réellement disponibles. Les décisions iraient dans Transactions, les contrôles et historiques dans Contrôle, et les calculs dans Rapports. Aucun onglet vide n'est ajouté à l'aperçu actuel.

Le propriétaire des identités et calendriers utilisés par cet incrément est désormais Maintenance, selon la décision utilisateur. La disponibilité SIS reste inconnue ; aucun calcul de capacité n’en est déduit. La prochaine étape métier est le circuit d’approbation des gammes, puis l’association contrôlée à une version productive. La règle de remplacement des périodes des gammes a fait l’objet d’une question métier distincte le 14 décembre. Les exigences originales manquantes restent à rapprocher ; les exemples SAP/Oracle ne les remplacent pas et cette préparation ne vaut pas acceptation complète de VS-02.

## Reprise d’une opération approuvée

QERP reprend le mode de copie décrit dans [Oracle Manufacturing, How You Use Standard Operations](https://docs.oracle.com/en/cloud/saas/supply-chain-and-manufacturing/25c/faumf/how-you-use-standard-operations.html). Le préparateur choisit une opération dans une révision approuvée de gamme. Le brouillon reçoit son libellé, son poste validé et ses temps fixes et proportionnels. La position est attribuée à la suite des opérations déjà enregistrées.

Le choix d’implémentation limite la copie aux gammes de même site, unité et quantité de base afin de conserver la signification des minutes proportionnelles. La révision source, la position d’origine, les temps copiés et la position attribuée sont consignés dans l’événement de sauvegarde. Le préparateur peut ensuite adapter la copie dans le brouillon.

## Création d’une gamme discrète depuis un modèle approuvé

Dans Données de base → Gammes, ouvrir une révision approuvée et choisir « Utiliser comme modèle ». Le serveur attribue un nouveau numéro, initialise un brouillon en révision 1 et copie le nom, les opérations ordonnées, leurs postes et leurs temps. La nomenclature sélectionnée détermine le produit du nouveau brouillon. L’événement de création conserve le modèle et les identifiants des opérations sources.

Oracle Manufacturing permet de créer une définition discrète depuis une définition existante et de choisir le produit cible. Dans QERP, la cible est une nomenclature approuvée du même site avec la même unité et la même base. La période et l’approbation suivent ensuite le circuit propre à la nouvelle gamme. [Référence Oracle Manufacturing](https://docs.oracle.com/en/cloud/saas/supply-chain-and-manufacturing/26d/faumf/how-you-create-work-definitions.html)

## Périmètre présenté à l’approbateur

Transactions → Validation des versions présente le produit et le site, les deux révisions, la période de validité avec sa fin exclue et les bornes de lot avant toute décision. Le détail montre la base et la période enregistrées de chaque source, ainsi que les postes et temps des opérations de la gamme à cet instant. Si la période ou le numéro de version technique d’une source a changé, sa période actuelle apparaît à côté des valeurs enregistrées. Contrôle → Historique des versions donne accès au même détail.

La fiche reprend les critères de sélection de la version de production décrits par SAP. QERP applique ces critères à ses propres révisions et affiche séparément la vérification de cohérence effectuée par le serveur. [SAP Learning, Production Version](https://learning.sap.com/courses/applying-business-processes-in-production-planning-and-manufacturing-operations/production-version_a243f1ee-fc0d-4bfc-b263-c251276ee9cf)

## Temps par opération dans le rapport de version

Rapports → Besoins par version permet de déplier les temps après le calcul. Chaque ligne indique le poste enregistré, le temps de préparation, le temps pour la quantité de base et le résultat de l’opération pour la quantité demandée. Les fractions exactes du serveur sont conservées. Une réponse dont les besoins matières ou les minutes concernent une autre société, une autre source ou une autre quantité est écartée avant affichage.

SAP rattache les opérations et leurs temps aux postes de la gamme. QERP utilise la révision enregistrée dans la version productive et ses résultats pour expliquer le temps théorique du lot. [Référence SAP Learning sur les postes et les gammes](https://learning.sap.com/courses/applying-business-processes-in-production-planning-and-manufacturing-operations/work-center-and-routing_c518340f-3688-4656-b74b-81372ed62925)

## Origine des besoins matières par version

Dans Rapports → Besoins par version, chaque composant peut être déplié pour afficher les chemins de nomenclature qui contribuent à son total. Chaque chemin conserve l’ordre des articles et sa quantité exacte dans l’unité du composant. Les codes sont résolus par le serveur dans la société du calcul, uniquement pour les articles de ces chemins.

QERP utilise la même date de besoin pour les révisions de toute la structure. Les contributions et le total proviennent de la même explosion multiniveau. [SAP Help, BOM Explosion](https://help.sap.com/docs/SAP_ERP_SPV/bfece09273bd474d82fdd97bae070c25/cd01b753128eb44ce10000000a174cb4.html)

## Choix d’une version pour un produit sur un site

Dans Rapports → Besoins par version, les filtres site et produit utilisent les versions que le serveur juge sélectionnables pour la société. Le choix d’un site limite les produits proposés. La date du besoin et la quantité affinent ensuite la liste. Chaque résultat indique les révisions de nomenclature et de gamme, la période de validité et les bornes de lot dans l’unité du produit. Le préparateur choisit explicitement sa version et retrouve ses filtres en revenant à la liste.

SAP décrit le choix d’une version en fonction de l’article, du site, de la date et de la taille de lot. QERP applique ces critères à son rapport de simulation en réutilisant les références des versions approuvées. [SAP Learning, Production Version](https://learning.sap.com/courses/applying-business-processes-in-production-planning-and-manufacturing-operations/production-version_a243f1ee-fc0d-4bfc-b263-c251276ee9cf)
