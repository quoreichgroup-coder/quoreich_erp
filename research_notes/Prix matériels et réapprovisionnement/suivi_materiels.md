# Suivi des matériels : stocks et équipements attribués

## 1. Que distinguent les ERP et que tracent leurs mouvements ?

### Takeaway

Le besoin confirmé le 30 novembre 2026 couvre **les stocks et les équipements attribués**. Il faut distinguer la quantité d'un article, l'identité d'une unité ou d'un lot, sa position physique, sa garde par une personne/service/site et son éventuel traitement comptable. Les documentations ne justifient pas de transformer automatiquement tout article sérialisé ou tout ordinateur confié en immobilisation.

### Cited Findings

Vérification documentaire : **2026-11-30**. Sept documents officiels retenus, et uniquement ceux-ci pour les comparaisons produits :

1. **SAP S/4HANA Cloud, Public Edition — Inventory Management, étiquette indexée 2608.** Les profils de série définissent son usage dans les mouvements. Chaque mouvement sérialisé enregistre notamment division, magasin, lot, type de stock, stock spécial et, selon le contexte, commande client, fournisseur/client et élément d'organigramme de projet. Le contrôle peut empêcher les incohérences du stock individuel ; le comptage physique peut distinguer séries comptabilisées et comptées. — [SAP, Serial Numbers in Inventory Management](https://help.sap.com/docs/SAP_S4HANA_CLOUD/adbae5bcd5994f159bf2847a11397b61/e40eb753128eb44ce10000000a174cb4.html).

2. **SAP S/4HANA on-premise — Logistics General, étiquette indexée 2025 FPS02 (octobre 2026).** Le couple article/série identifie une unité. Sa fiche de série conserve statuts, position en stock, lot et type de stock ; les mouvements actualisent automatiquement ces informations. La documentation distingue cette fiche de l'enrichissement en **fiche équipement**, nécessaire pour certaines données/fonctions de maintenance, localisation et classification. — [SAP, Serial Number Master Record](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/25a41481f62e469ba0e61015a0d39d20/9f0eb753128eb44ce10000000a174cb4.html).

3. **Sage X3, documentation version 12 — Stock.** L'enquête Stock Transactions distingue entrées/sorties réelles et changements internes de statut, emplacement ou unité. Elle présente site, entrepôt, lot/sous-lot, série ou plage de séries, quantité, unité, statut, emplacement, dates de péremption éventuelles, type de mouvement, pièce et pièce d'origine. Des liens ouvrent source, traçabilité et pièce comptable lorsque le mouvement relève d'une interface comptable. Le niveau d'affichage dépend du paramétrage ; ne pas promettre toutes ces colonnes dans chaque écran. — [Sage X3, Stock Transactions, CONSSMV](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/CONSSMV.htm).

4. **Sage X3, version 12 — module Fixed Assets, Physical management.** Un transfert géographique de l'élément physique comprend destination, date et motif, et génère un événement PHYAFFGEO consultable dans le journal. Le traitement distingue expressément élément **rattaché ou non à un actif**. Le changement de site financier d'un élément rattaché attend une validation au niveau de l'actif ; un déplacement au même site peut être immédiat. C'est une articulation entre suivi physique et immobilisations, pas une équivalence entre les deux. — [Sage X3, Mass geographic transfer, PHYTRFM](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/PHYTRFM.htm).

5. **Sage X3, version 12 — Sales, Customer Returns.** Le retour possède date et numéro, peut reprendre les lignes d'une livraison, conserve les identifiants lot/série concernés et autorise le choix de l'emplacement/statut de réception. Un retour partiel sélectionne les séries/lots effectivement revenus. La documentation prévoit des différences de qualité et une répartition par statuts ; l'avoir constitue un traitement distinct. — [Sage X3, Customer Returns, GESSRH](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/GESSRH.htm).

6. **Odoo 19.0 — Inventory.** La série identifie une unité ; le suivi s'active par produit et type d'opération. Les réceptions/livraisons renseignent les séries sur les opérations détaillées, avec emplacement et péremption éventuelle ; les bons peuvent afficher les séries livrées. Les accès Location et Traceability permettent de retrouver stock et opérations d'une série, et les rapports retracent origine, stockage et destinataire. — [Odoo 19, Serial numbers](https://www.odoo.com/documentation/19.0/applications/inventory_and_mrp/inventory/product_management/product_tracking/serial_numbers.html).

7. **Odoo 19.0 — Employees / Maintenance.** L'équipement employé est suivi dans une fiche équipement avec nom/modèle, série éventuelle et demandes de maintenance. L'application Maintenance est requise pour cette fonction. La série n'est pas obligatoire. Le document montre des équipements attribués à des salariés ou départements et leur réaffectation à un autre salarié. Il ne décrit pas ici une procédure complète de remise signée/restitution. — [Odoo 19, Equipment](https://www.odoo.com/documentation/19.0/applications/hr/employees/equipment.html).

**Qualité d'accès.** Les deux pages SAP ouvertes directement ne fournissaient aucune ligne lisible dans l'outil ; les faits ci-dessus viennent du texte officiel indexé et des versions affichées par la recherche. Les pages HTML Odoo ont expiré à l'ouverture ; le contenu a été vérifié dans les fichiers sources officiels de la même documentation, branche 19.0 : [source Equipment](https://raw.githubusercontent.com/odoo/documentation/19.0/content/applications/hr/employees/equipment.rst), [source Serial numbers](https://raw.githubusercontent.com/odoo/documentation/19.0/content/applications/inventory_and_mrp/inventory/product_management/product_tracking/serial_numbers.rst). Il s'agit toujours des mêmes deux documents. Les pages Sage X3 ont été ouvertes et lues. Les étiquettes de version documentaires ne constituent pas un inventaire des licences ou modules du client.

### Inferences

**Modèle de lecture transversal proposé pour QERP — synthèse, pas prescription identique des trois éditeurs :**

| Dimension | Question à laquelle répondre | Exemple |
|---|---|---|
| Article / quantité | Combien possède-t-on de cette référence et dans quelle unité ? | 400 kg de ciment ; 20 souris |
| Lot | Quel groupe d'unités partage une provenance ou des caractéristiques suivies ensemble ? | Livraison fournisseur, lot de fabrication, péremption |
| Unité individuelle | Quel exemplaire précis ? | Identifiant interne EQ-0042 ; série fabricant facultative |
| Stock physique | Où se trouve la quantité/unité et est-elle utilisable ? | Dépôt A, case B-03, contrôle qualité |
| Garde / affectation | Qui détient ou utilise l'exemplaire, depuis quand et jusqu'à quand ? | Salarié, service informatique, chantier |
| Comptabilité | Ce bien est-il suivi en immobilisation, avec quelle valeur et quel amortissement ? | Lien éventuel vers une fiche d'immobilisation |
| Maintenance | Quelles interventions ou échéances concernent ce matériel ? | Réparation et retour à disponibilité |

Les documentations SAP distinguent fiche de série et équipement, Sage distingue élément physique et actif rattaché, et Odoo décrit un équipement d'employé sans imposer une série. Cela appuie une conception **avec des liens explicites entre domaines**, sans déduire une immobilisation du seul caractère individuel du bien. — [SAP, fiche de série](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/25a41481f62e469ba0e61015a0d39d20/9f0eb753128eb44ce10000000a174cb4.html), [Sage, élément physique](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/PHYTRFM.htm), [Odoo, Equipment](https://www.odoo.com/documentation/19.0/applications/hr/employees/equipment.html).

**Ce que les événements devraient enregistrer dans QERP : recommandation fonctionnelle.**

| Événement | Preuve physique minimale recommandée | Relation à conserver |
|---|---|---|
| Réception d'achat | Article, quantité/unité, date, dépôt/emplacement d'arrivée ; identifiants si le suivi les exige | Réception, ligne de commande, fournisseur |
| Transfert interne | Même quantité/unité, origine et destination, date, auteur ; mêmes exemplaires/séries | Deux jambes reliées par un identifiant de transfert |
| Sortie / consommation | Quantité/unité retirée, origine, date, motif, personne/service/projet consommateur | Demande ou bon de sortie ; consommation irréversible au sens métier |
| Livraison de vente | Quantités réellement expédiées, dépôt de départ, destinataire ; séries/lots réellement remis | Bon de livraison, commande |
| Retour client/fournisseur | Sens du retour, quantité et identifiants réellement revenus/renvoyés, date, emplacement, état constaté | Document d'origine et quantités déjà retournées |
| Remise d'équipement | Exemplaire, bénéficiaire, service/site, date, état et accessoires, auteur/preuve de remise | Affectation ouverte |
| Réaffectation / restitution | Fin de garde précédente, destination suivante, date, état, réserves et accessoires manquants | Affectation antérieure et journal de garde |

La première table formalise les notions ; la seconde propose un contrat de traçabilité à décider pour QERP à partir des journaux produits observés. Elle n'affirme pas que chaque champ existe dans chacun des trois ERP. Les distinctions entre statut/emplacement et quantité sont particulièrement visibles dans [Sage Stock Transactions](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/CONSSMV.htm) ; les retours partiels d'exemplaires et l'état de réception dans [Sage Customer Returns](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/GESSRH.htm).

**Cas d'un ordinateur portable.** Le remettre à un salarié est d'abord un événement de garde d'un exemplaire identifiable. Un déplacement du dépôt vers un autre lieu peut ajouter un mouvement physique lié. Si l'entreprise le comptabilise en immobilisation, la fiche physique doit référencer l'actif existant ; sa création et sa mise en service relèvent du processus comptable retenu. Une réaffectation entre salariés ne doit pas recréer l'acquisition ni l'amortissement. La pièce de remise complète les mouvements logistiques ; elle ne se réduit pas à changer un libellé de dépôt. Cette proposition s'appuie sur les séparations de domaines documentées, sans extrapoler une automatisation native entre tous les modules. — [SAP](https://help.sap.com/docs/SAP_S4HANA_ON-PREMISE/25a41481f62e469ba0e61015a0d39d20/9f0eb753128eb44ce10000000a174cb4.html), [Sage X3](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/PHYTRFM.htm), [Odoo](https://www.odoo.com/documentation/19.0/applications/hr/employees/equipment.html).

### Gaps

- Les sept documents ne suffisent pas à attester une remise/restitution signée native et identique dans SAP, Sage X3 et Odoo. Cette capacité doit être évaluée par édition, modules et paramétrage ; ne pas la présenter comme acquise.
- Le périmètre Sage ici est **Sage X3 version 12**, notamment son module Fixed Assets pour les éléments physiques. Aucune conclusion n'est étendue à Sage 50, 100, 200 ou au produit distinct Sage Fixed Assets.
- Aucune politique d'immobilisation, seuil, régime de propriété, durée d'amortissement ou obligation sectorielle n'a été examinée : les choix doivent venir de la politique de l'entreprise et du cadre applicable.
- Aucune promesse d'intégration automatique acquisition → stock → équipement → actif n'est établie par ces seules sources.

## 2. Qu'est-ce qui existe réellement dans QERP ?

### Takeaway

QERP possède un stock quantitatif par dépôt, des mouvements rattachés aux documents et un registre comptable d'immobilisations **déjà identifié par id et asset_code**. La localisation et le détenteur existent partiellement sur l'actif ; une traçabilité individuelle des articles, une gestion complète des cases et un journal de garde des équipements ne sont pas démontrés dans les structures inspectées.

### Cited Findings

Inspection **en lecture seule** des sources au 30 novembre 2026 ; aucun service lancé, aucune migration exécutée, aucune base interrogée ou modifiée. Les liens ci-dessous pointent vers la copie locale ; les numéros désignent les lignes examinées, pas l'état d'une base déployée.

| Capacité | État observé | Preuve locale précise |
|---|---|---|
| Quantités d'articles et mouvements | **Présent.** stock_movements contient article, type, quantité, date, auteur, référence, dépôt, coût et pièce comptable | [V5 tables](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V5__public_tables.sql:1160>) ; [lecture du journal](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/src/hooks/use-inventory-data.ts:132>) |
| Stock par dépôt | **Présent.** item_locations porte article, dépôt et quantité ; l'application actualise la ligne article/dépôt | [V5 item_locations](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V5__public_tables.sql:1292>) ; [V166 actualisation](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V166__inventory_integrity.sql:67>) |
| Cases multiples dans un dépôt | **Partiel.** bin_location TEXT existe, mais la clé unique porte uniquement sur article/dépôt ; le mécanisme courant agrège à ce niveau | [champ bin_location](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V5__public_tables.sql:1297>) ; [contrainte V6](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V6__public_constraints.sql:587>) ; [upsert V166](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V166__inventory_integrity.sql:68>) |
| Transfert de dépôt | **Présent.** L'interface transmet article, dépôt départ/arrivée et quantité. V166 crée transfer_out/transfer_in avec même reference_id, puis une contrainte d'unicité par jambe | [hook transfert](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/src/hooks/use-inventory-data.ts:184>) ; [V166 paire](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V166__inventory_integrity.sql:115>) ; [contrainte](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V166__inventory_integrity.sql:127>) |
| Réception fournisseur | **Présent dans les fonctions source.** Le mouvement receipt reprend article, quantité, date, réception et dépôt | [V132 insertion réception](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V132__processus_import_sans_excel.sql:372>) |
| Livraison commerciale | **Présent.** V166 enregistre la sortie delivery, le bon et le dépôt résolu ; aucun identifiant d'exemplaire dans cette insertion | [V166 livraison](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V166__inventory_integrity.sql:721>) |
| Retours commerciaux | **Présent.** Les fonctions sources lient retour client à ligne livrée et limitent la quantité ; V166 crée une sortie supplier_return liée au retour fournisseur | [V50 retour client](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V50__retours_clients.sql:151>) ; [V166 retour fournisseur](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V166__inventory_integrity.sql:825>) |
| Sortie dédiée à la consommation d'un service/projet | **Non démontrée dans le parcours inspecté.** L'ajustement signé et motivé existe ; son contrat n'a pas de bénéficiaire ou équipement | [hook ajustement](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/src/hooks/use-inventory-data.ts:166>) |
| Identification d'immobilisation | **Présent.** assets.id et asset_code identifient la fiche ; asset_code est unique par société | [V5 assets](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V5__public_tables.sql:485>) ; [V75 unicité](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V75__immobilisations_amortissements_cessions.sql:157>) |
| Localisation / détenteur d'un actif | **Partiel.** location TEXT et assigned_to TEXT existent, sans relation structurée vers salarié/service/site dans cette table. Le registre expose assigned_to et la fiche /assets le lit | [V5 champs](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V5__public_tables.sql:499>) ; [registre hook](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/src/hooks/use-fixed-assets-data.ts:47>) ; [fiche actuelle](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/src/pages/FixedAssets.tsx:555>) |
| Affectation dans le parcours de création | **Partiel.** L'API accepte assigned_to, mais l'allowlist et le formulaire de création AssetsMasterData exposent location sans assigned_to | [allowlist API](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/java/com/quoreich/qerp/modules/assets/AssetsController.java:35>) ; [allowlist écran](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/src/pages/AssetsMasterData.tsx:38>) ; [champ localisation](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/src/pages/AssetsMasterData.tsx:204>) |
| Séries fabricant, lots et exemplaires de stock | **Non retrouvés dans le périmètre inspecté.** Aucun serial_number, stock_serial, stock_lots, lot_number ou lien d'unité dans les tables/mutations stock et actif examinées | [colonnes de mouvement](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V5__public_tables.sql:1160>) ; [contrats API inventaire](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/java/com/quoreich/qerp/modules/inventory/InventoryController.java:34>) ; [contrat API actifs](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/java/com/quoreich/qerp/modules/assets/AssetsController.java:34>) |
| Remise, restitution, prêt et garde historisée | **Non retrouvés dans le périmètre inspecté.** Ni custodian ni asset_movements ni journal métier d'affectation ; l'API d'actifs autorise amortissement, contre-passation, cession et rôle, pas une opération de remise | [actions AssetsController](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/java/com/quoreich/qerp/modules/assets/AssetsController.java:34>) ; [champs actifs](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V5__public_tables.sql:485>) |
| Disponibilité/état physique d'un équipement | **Non structuré comme tel.** Le statut assets est limité à active/fully_depreciated/disposed ; il décrit surtout son cycle comptable | [contrainte V75](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V75__immobilisations_amortissements_cessions.sql:155>) |
| Maintenance | **Partiel : dates et alertes.** Garantie et prochaine maintenance sont lues et génèrent des alertes ; aucune gestion complète d'intervention ne doit être déduite de ces champs | [alertes AssetsControl](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/src/pages/AssetsControl.tsx:36>) ; [commentaire de périmètre AssetsSettings](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/src/pages/AssetsSettings.tsx:22>) |

Les termes négatifs ci-dessus résultent d'une recherche des variantes serial, serial_number, custodian, asset_movements, equipment/asset assignment, lending, handover, stock_lots, stock_serial et lot_number dans **src, services/api/src/main et supabase/migrations**, puis de la lecture des contrats/tables cités. Les occurrences batch_number retrouvées concernent des lots comptables/paie ; elles ne prouvent pas des lots physiques. — [exemple journal_batches V38](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V38__journaux_et_lots_comptables.sql:66>).

Les pages inspectées restent routées : /assets utilise FixedAssets, /assets/master-data utilise AssetsMasterData, et /assets/transactions utilise AssetsTransactions. Il ne faut donc pas écarter FixedAssets comme une simple ancienne maquette sur la seule base de son nom. — [routes src/App.tsx](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/src/App.tsx:199>).

### Inferences

- **Ne pas confondre trois statuts.** Un mouvement posted est une écriture de mouvement validée, une immobilisation fully_depreciated est totalement amortie, et un équipement disponible est utilisable/non confié. Les deux premiers existent dans les structures citées ; le troisième demande un modèle métier supplémentaire. — [mouvement status](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V5__public_tables.sql:1175>), [statut actif](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V75__immobilisations_amortissements_cessions.sql:155>).
- Le filtre under_maintenance présent dans FixedAssets ne démontre pas une maintenance opérationnelle, puisque V75 limite le statut stocké et AssetsSettings annonce le périmètre réel. Cela mérite de clarifier les libellés lors d'un futur travail, sans modification dans cette recherche. — [filtre](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/src/pages/FixedAssets.tsx:270>), [contrainte](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V75__immobilisations_amortissements_cessions.sql:155>).
- assets constitue une base réutilisable pour les **immobilisations existantes**, mais ses coût/durée/méthode/VNC et son cycle comptable en font un mauvais unique réceptacle imposé à tous les matériels confiés. Un lien de suivi physique est préférable à une acquisition comptable fictive. — [structure assets](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V5__public_tables.sql:491>).

### Gaps

- Cette inspection atteste les sources locales, pas l'application effective des migrations ni les données disponibles sur une instance. Aucune certification du déploiement ou du parcours complet en exécution n'est fournie.
- L'absence est limitée aux fichiers et variantes recherchés. Aucun audit historique seul n'a été utilisé comme preuve de fonction présente/absente.
- Les conditions comptables d'une consommation interne ou d'une conversion stock → immobilisation restent à valider avec le propriétaire du processus.

## 3. Quel minimum faut-il ajouter pour le besoin confirmé ?

### Takeaway

Le minimum doit désormais comprendre un **registre individuel de matériels confiables et un journal de garde**, en complément du stock quantitatif existant. La lotification complète, les péremptions et la maintenance planifiée restent des extensions conditionnelles ; l'identité des équipements remis et leur restitution ne peuvent plus rester hors du périmètre.

### Cited Findings

- La proposition de catalogue du 30 novembre est encore marquée « proposition à valider » et place lots/séries/péremption hors périmètre. Sa « série d'article » est une numérotation du **code de catalogue**, pas un numéro de chaque ordinateur. — [état de la proposition](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/docs/superpowers/specs/2026-11-30-stocks-catalogue-parcours-design.md:3>), [série d'article](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/docs/superpowers/specs/2026-11-30-stocks-catalogue-parcours-design.md:22>), [limites](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/docs/superpowers/specs/2026-11-30-stocks-catalogue-parcours-design.md:66>).
- La documentation Odoo autorise un équipement sans série fabricant ; la structure QERP possède déjà asset_code unique par société pour les immobilisations. Cela permet de proposer une identité interne obligatoire sans imposer une série absente sur certains matériels. — [Odoo Equipment](https://www.odoo.com/documentation/19.0/applications/hr/employees/equipment.html), [QERP asset_code](<C:/Users/Abdouramane/Documents/Laravel/Nouveau dossier/QERP/services/api/src/main/resources/db/migration/V75__immobilisations_amortissements_cessions.sql:157>).

### Inferences

**MVP recommandé, à faire confirmer dans la prochaine conception ; aucun de ces ajouts n'a été implémenté ici.**

1. **Conserver le stock quantitatif pour les références interchangeables.** Article, unité, dépôt, quantité et mouvements documentés restent le socle. Définir un choix de gestion simple : quantité seule ou unités individuellement suivies ; ne pas activer indistinctement des séries pour chaque consommable.
2. **Référencer chaque équipement confié.** Identifiant interne obligatoire par société ; référence article/modèle éventuelle ; série fabricant facultative, marque, désignation, date de réception/acquisition utile et pièce source. Pour une immobilisation existante, réutiliser son id/asset_code et afficher son lien plutôt que recréer une deuxième identité non reliée.
3. **Séparer détenteur et lieu.** Affectation structurée à une personne ou un service, avec site/lieu distinct. Le service responsable peut coexister avec un salarié utilisateur. Une localisation texte seule ne répond pas à « qui doit le rendre ? ».
4. **Journaliser les événements de garde.** Remise, réaffectation, restitution ; dates effectives, ancien/nouveau détenteur, auteur, motif, état départ/retour et accessoires. Pour les prêts temporaires, date attendue de retour et retard. Conserver une seule affectation principale ouverte par exemplaire et interdire la double remise. Une correction doit conserver l'événement corrigé et son auteur.
5. **Afficher disponibilité et état physique séparément.** Disponibilité proposée : disponible, attribué/prêté, indisponible, sorti. État proposé : bon, à réparer, endommagé, perdu, rebuté selon les décisions métier. Il faut définir les transitions plutôt que mélanger ces valeurs avec active/fully_depreciated/disposed.
6. **Conserver une preuve de remise/restitution proportionnée.** Bon imprimable/exportable avec équipement, bénéficiaire, date, état/accessoires et réserves ; préciser le mode d'accusé de réception attendu. Une signature électronique qualifiée n'est pas une exigence déduite de cette recherche.
7. **Relier garde et stock sans double comptage.** Lorsque le matériel quitte un dépôt, relier l'événement de remise au mouvement correspondant. Décider si le parc en service reste dans un emplacement interne opérationnel ou sort d'un stock de matériel neuf ; le tableau de bord doit distinguer quantité en magasin, équipements confiés et parc total. Ne pas gonfler ce total en additionnant une fiche équipement et la même unité de stock.
8. **Lien comptable optionnel et contrôlé.** Le matériel peut être suivi physiquement sans être créé en immobilisation. Pour le matériel immobilisé, lier à assets et conserver la comptabilité existante ; remise/restitution/réaffectation ne doivent pas déclencher automatiquement une acquisition, une cession ou une nouvelle dotation.
9. **Traçabilité et contrôles serveur.** Droits distincts de consultation du parc, remise/restitution et administration ; société accessible vérifiée pour équipement/bénéficiaire/site ; transactions atomiques, unicité et protection du rejeu. Le stock disponible et l'affectation doivent être revérifiés à l'exécution.

Ces recommandations sont des choix de conception proposés à partir des écarts constatés. Elles n'affirment pas une obligation d'adopter les structures SAP, Sage ou Odoo.

**Extensions à déclencher par le secteur et le pilote :**

- **Lots, sous-lots et péremption** : si rappel de produits, qualité par lot, alimentation/pharmacie ou produits périssables ; prévoir traçabilité ascendante/descendante, quarantaine/libération et choix des lots aux sorties.
- **Sérialisation logistique complète** : si l'on doit retrouver les exemplaires reçus et vendus, leurs retours, garanties et réparations ; l'identification du seul parc confié ne couvre pas nécessairement tout ce circuit.
- **Gestion d'emplacements détaillée** : si un article doit être réparti dans plusieurs cases du même dépôt ; l'actuel bin_location doit alors évoluer au-delà de l'unique ligne article/dépôt.
- **Maintenance** : demandes/interventions, techniciens, coûts, pièces consommées, périodicité/compteurs et indisponibilités ; les dates d'alerte actuelles ne suffisent pas à promettre cette gestion.
- **Parcs spécialisés** : véhicules, compteurs, inspections, étalonnage, EPI, contrats de prêt/location ou matériels détenus chez des tiers.

### Gaps

Décisions encore ouvertes, à ne pas transformer en exigences prétendument déjà validées :

- Où commence le parc : dès réception, après acceptation, ou lors de la première mise à disposition ?
- Quel périmètre doit porter la sérialisation complète : uniquement matériel confié, également matériel destiné à la vente, ou certains articles par catégorie ?
- Le détenteur doit-il toujours être une personne, ou une affectation principale au service/site suffit-elle selon les catégories ?
- Quelles preuves/validations de remise et restitution sont exigées, et qui peut corriger une remise erronée ?
- Comment traite-t-on un matériel endommagé, perdu, prêté à un tiers ou revenant en quarantaine ?
- Quel événement traduit une consommation interne ou un passage du magasin au parc, et quelle politique comptable l'accompagne ?
- La maintenance complète et les lots/expirations sont-ils nécessaires au pilote, ou seulement réservés au modèle futur ?

