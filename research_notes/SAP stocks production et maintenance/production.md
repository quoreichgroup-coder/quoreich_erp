# SAP S/4HANA — production, stocks et achats

Recherche du **30 novembre 2026**. Périmètre : préparer l’extension future de QERP sans introduire de production dans le MVP Stocks. Sept références primaires SAP sont retenues. Les constats QERP sont des lectures statiques ; aucun service, test, appel de base, migration ou déploiement n’est exécuté ici.

## Comment la production s’articule-t-elle aux stocks et aux achats ?

### Takeaway

La demande, la réservation et la consommation sont trois événements distincts. Le futur module Production doit s’appuyer sur un catalogue et un journal de stock communs ; le MVP n’a pas à fournir un moteur MRP industriel.

### Cited Findings

- Référence datée : SAP S/4HANA Cloud Public Edition **2608**, Feature Scope Description, document 4.0 du **5 novembre 2026**. Gammes/postes de travail concernent le discret ; recettes/ressources concernent les procédés. La version de production relie nomenclature et gamme/recette. La documentation distingue aussi la valorisation des produits inachevés et le WIP événementiel, comptabilisé aux sorties/confirmations puis apuré aux entrées. — [SAP, FSD 2608, pp. 69–70 et 132–133](https://help.sap.com/doc/7c9e0bbbd1664c2581b2038a1c7ae4b3/2608.500/en-US/FSD_CE2608.pdf)
- Le cours SAP S/4HANA décrit fiche article, nomenclature avec quantités, gamme avec séquence d’opérations, postes avec capacités/coûts, réservations pour composants stockés et DA pour composants non stockés ; les opérations externes peuvent également initier une DA. Les données sont présentées dans le contexte des sites de production. Ce cours n’affiche pas de millésime logiciel : ne pas l’étiqueter 2608. — [SAP Learning, Managing Master Data and Product Cost Calculation](https://learning.sap.com/courses/exploring-end-to-end-business-processes-in-sap/managing-master-data-and-product-cost-calculation_bd3f3034-0653-40dd-95e8-54770a312636)
- Le MRP considère commandes clients, besoins indépendants, réservations et besoins dépendants issus des nomenclatures. Il compare stocks, réceptions et besoins, propose DA pour approvisionnement externe ou ordres planifiés pour fabrication. Le mode d’approvisionnement distingue E (interne), F (externe), X (les deux). Les dates tiennent compte des délais et niveaux de nomenclature, en remontant depuis le besoin final. Les propositions restent modifiables ; leur conversion crée les pièces d’exécution. — [SAP Learning, Analyzing MRP](https://learning.sap.com/courses/exploring-end-to-end-business-processes-in-sap/analyzing-material-requirements-planning-mrp-_cf433b5f-83cf-4c45-a9f8-54c0e6ca0aa5)
- Le cycle de référence est création/conversion, libération, sortie composants, confirmation, entrée du produit fini. La libération autorise l’exécution ; un contrôle de disponibilité peut être automatique. L’ordre porte dates prévues/réelles, quantités, composants et coûts. La sortie impute la consommation à l’ordre ; la confirmation impute temps machine/main-d’œuvre et peut déclencher le backflush et/ou l’entrée automatique. L’entrée augmente le stock du lieu de stockage et actualise les quantités/statuts de l’ordre. — [SAP Learning, Processing Production Orders](https://learning.sap.com/courses/exploring-end-to-end-business-processes-in-sap/production-order-processing_b61dc067-bab8-461e-aa8a-2331d7d04bf4)
- Une confirmation distingue bonnes quantités, rebut, reprise, dates réelles et temps consommés ; PCNF/CNF expriment un avancement partiel/final. — [SAP Learning, Confirming Production Orders](https://learning.sap.com/courses/exploring-business-processes-in-sap-s4-hana-discrete-shopfloor-control/confirming-production-orders_d5811bf4-fb07-411d-8bdb-0f9cec11e4db)
- L’annulation d’une sortie planifiée peut référencer le document ou la réservation ; un document d’annulation est créé, la quantité prélevée diminue et la réservation est mise à jour. Référence SAP S/4HANA on-premise **2025 FPS01 (février 2026)**. — [SAP Help, Reversing a Planned Goods Issue](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/91b21005dded4984bcccf4a69ae1300c/9564bd534f22b44ce10000000a174cb4.html)
- Le rebut planifié de nomenclature majore le besoin prévisionnel ; il se distingue du rebut réel déclaré. Dans les procédés, une recette peut générer plusieurs produits simultanément, copro-duits et sous-produits. Cette distinction ne signifie pas que QERP doit gérer les recettes maintenant. — [SAP Learning, Defining the Quantity Structure](https://learning.sap.com/courses/product-cost-planning-in-sap-s-4hana/defining-the-quantity-structure)

### Inferences

- Pour QERP, permettre plusieurs origines futures de demande sans construire maintenant une abstraction de planification complète. Les champs indispensables sont article, société, dépôt/destination, quantité, unité de base, date et référence de la pièce/ligne source.
- Une réservation réduit le disponible, pas le physique. Une sortie réelle diminue le physique et le reliquat réservé ; une annulation liée doit rétablir les effets appropriés une seule fois.
- La fabrication discrète de vélos du cours est un exemple pédagogique, pas le secteur retenu pour QERP. Les recettes, phases et bilans de procédés ne sont pas cadrés.
- Exemple **original et illustratif**, pas un test QERP : pour 10 assemblages utilisant chacun 2 composants, le besoin initial vaut 20. L’ordre réserve 20 ; une sortie réelle de 12 laisse 8 à servir. Une restitution de 2 doit être reliée à la sortie et traitée selon la décision métier de maintenir ou solder le besoin. Recevoir 6 assemblages ne justifie ni de déclarer 10 produits finis ni de consommer implicitement tous les composants restants. Le backflush est une option choisie : ne pas additionner une consommation manuelle et une consommation automatique pour les mêmes quantités.

### Gaps

- Secteur, fabrication sur stock/commande, assemblage simple ou procédés, rendements, sous-produits, valorisation des encours et niveau de suivi des opérations restent à décider.
- Les cours Learning sont consultés au 30 novembre 2026 mais ne déclarent pas ici leur release ; les comportements particuliers ne sont donc pas généralisés entre éditions. La page Help sur l’annulation était lisible dans l’index officiel du moteur, mais son ouverture directe ne renvoyait pas de texte exploitable.

## Quelles fondations existent réellement dans QERP ?

### Takeaway

Les fondations de stock et réapprovisionnement existent, mais elles ne démontrent pas un module Production ni une réservation générique.

### Cited Findings

- Le rapport antérieur conserve un MVP par seuil/min-max et identifie les incohérences de projection dépôt/global, la couverture des approbations et la protection concurrente à vérifier. — [Rapport QERP](../../reports/Prix%20matériels%20et%20réapprovisionnement.md)
- Le schéma porte article/unité, quantités, CMP et mouvements avec société, dépôt, date, référence et lien comptable. — [V5, items et stock_movements](../../services/api/src/main/resources/db/migration/V5__public_tables.sql#L1134)
- `item_type` distingue `stock`, `non_stock`, `service` et protège les écritures physiques selon ce traitement. Ce champ ne décrit pas un choix acheté/fabriqué/mixte. — [V140, types et gardes](../../services/api/src/main/resources/db/migration/V140__articles_non_stockes_et_services.sql#L16)
- V54 porte règles par article/dépôt et propositions avec quantité, date nécessaire et lien vers DA. La projection utilise des agrégats achats et ventes ; la vue V140 maintient des réservations dérivées des commandes clients. — [V54](../../services/api/src/main/resources/db/migration/V54__reapprovisionnement.sql#L89), [V140](../../services/api/src/main/resources/db/migration/V140__articles_non_stockes_et_services.sql#L137)
- V166 verrouille les articles concernés, contrôle le disponible du dépôt et crée des mouvements de transfert appariés avec référence commune et index d’unicité. Cela fournit des protections réutilisables, sans démontrer l’idempotence de toutes les futures opérations de fabrication. — [V166, écritures et transferts](../../services/api/src/main/resources/db/migration/V166__inventory_integrity.sql#L24)
- La conception protège unité/type d’un article utilisé, distingue prix et CMP et exige la correction traçable des mouvements. Conversions, lots et sérialisation logistique complète restent des extensions. — [Conception Stocks](../../docs/superpowers/specs/2026-11-30-stocks-catalogue-parcours-design.md#L19), [Audit 39](../../docs/audit-erp/39-stocks-catalogue-parcours-et-references.md#L82)

### Inferences

- Un statut commercial nommé `in_production`, affiché « En préparation », ne suffit pas à démontrer une exécution industrielle. Les recherches bornées n’identifient pas d’ordres de fabrication, nomenclatures, gammes, postes de travail ou confirmations métier dans les migrations/API inspectées. Le statut est observable dans [SalesTransactions](../../src/pages/SalesTransactions.tsx#L101), tandis que les réservations de la projection sont explicitement tirées de `so_lines`/`sales_orders` dans V140.
- Il faut conserver l’article commun : un même article stocké peut demain être acheté, fabriqué, consommé comme composant ou utilisé comme rechange. Le traitement physique/comptable, le mode d’approvisionnement et le rôle dans une opération sont des dimensions distinctes ; créer trois catalogues Production/Stocks/Maintenance provoquerait des rapprochements inutiles.

### Gaps

- La présence d’un schéma dans Git ne prouve pas son déploiement ni son comportement en production. Cette recherche ne vérifie pas les bases ni les parcours dynamiques.
- Les recherches couvrent migrations Java, contrôleurs métiers, navigation et pages Stocks/Ventes utiles ; elles n’établissent pas une absence absolue dans toute branche ou tout système externe. Les mentions comptables « production stockée » ne prouvent pas davantage un atelier fonctionnel.

## Que préparer maintenant et que réserver au cadrage Production ?

### Takeaway

Stabiliser le contrat des quantités et des mouvements maintenant ; définir le fonctionnement industriel ensuite.

### Cited Findings

- L’audit et la conception demandent déjà catalogue commun, unité stable, conservation de `item_id` jusqu’à la livraison, détail des mouvements et références historiques. — [Audit 39](../../docs/audit-erp/39-stocks-catalogue-parcours-et-references.md#L74), [Conception](../../docs/superpowers/specs/2026-11-30-stocks-catalogue-parcours-design.md#L29)

### Inferences

Le minimum utile est un contrat de stock fiable, pas une nouvelle plateforme de planification. Recommandations de conception pour le lot Stocks et ses interfaces futures :

| Invariant à préserver maintenant | Raison pour l’extension future |
|---|---|
| Catalogue et identité d’article communs, type stock/non stock/service conservé. | Approvisionnement et rôle composant/produit/rechange pourront être définis ensuite sans recopier les articles. |
| Quantités exprimées dans l’unité de base ; unité et quantité de pièce explicites. | Si une autre unité est autorisée, conversion configurée et figée sur la pièce ; aucun « carton = pièce » supposé ni conversion déduite d’un multiple de commande. Les conversions complètes restent hors MVP actuel. |
| Origine, document et **ligne source** conservés sur besoin, engagement et mouvement. | Expliquer quel ordre, achat, vente ou intervention a motivé le flux ; éviter le double comptage lors d’une conversion de proposition en pièce ferme. |
| Société, dépôt/destination et date nécessaire structurés. | Un entrant tardif ou destiné à un autre dépôt ne couvre pas automatiquement le besoin. Une destination inconnue doit rester explicitement non affectée. |
| Physique, réservé, disponible immédiat et prévisionnel daté séparés. | Autoriser une demande de production ou maintenance plus tard, sans traiter la réservation comme une sortie réelle. Les reliquats diminuent selon les événements effectifs, pas selon le seul changement d’étiquette du document. |
| Écriture atomique, référence unique de l’action, contrôle de concurrence et du rejeu. | Une confirmation réessayée ne doit pas doubler consommation/entrée ; une annulation référence l’écriture initiale et sa quantité encore réversible, avec droits et période ouverts. |
| Coût de mouvement, prix d’achat/vente et coûts d’opération séparés. | Ne pas faire du CMP un prix de revient industriel : main-d’œuvre, machines, frais et encours exigent des règles ultérieures. |
| Identité d’équipement et éventuelles dimensions lot/série extensibles. | Ne pas perdre l’identité des matériels confiés déjà demandée. Définir les politiques logistiques de lot/série/péremption au cadrage ; ne pas les déclarer disponibles aujourd’hui. |

Conserver un parcours simple et contrôlable maintenant : proposition explicable → DA brouillon → approbation → commande → réception. La future fabrication ajoutera son propre parcours sur le même journal : besoin → ordre → réservation → sortie réelle → confirmation → entrée des produits. Les deux parcours doivent pouvoir se référencer sans que la consommation d’un composant soit simulée par une livraison client ou par un ajustement libre.

Réserver au cadrage Production les nomenclatures/gammes et versions, ordres et opérations, contrôle de disponibilité industriel, confirmations, rebuts/sous-produits, éventuel MRP, capacités, coûts d’ordre et encours. Une première production simple peut être envisagée ultérieurement avec sorties et entrées explicites ; ce choix n’est pas encore validé. Les retours de composants, annulations de consommations et produits secondaires doivent être des événements identifiés, jamais une correction brute des quantités historiques.

### Gaps

- Décisions nécessaires avant la production : que fabrique-t-on, pour stock ou commande, avec quels composants/unités et quels dépôts ; faut-il une étape unique ou plusieurs opérations ; quelles consommations réelles ou automatiques ; quels rendements, rebuts et produits secondaires ; quelles règles de valorisation/encours ; quelles obligations de lots/séries/qualité ? Les questions de capacité et MRP ne doivent suivre que si les besoins du pilote les justifient.
- La portée exacte du futur mode d’approvisionnement par société/site dans QERP reste à définir. Les sources retenues montrent des données SAP autour de l’article et du site, mais ne suffisent pas à transposer champ pour champ son modèle organisationnel. Ne pas remplacer le dépôt actuel par un « plant » SAP sans cadrage.
