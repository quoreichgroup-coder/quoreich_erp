# 39 — Stocks : catalogue, parcours et comparaison aux références

Audit complémentaire du **30 novembre 2026**, à la suite de la recette du propriétaire. Périmètre : codification des articles, catégories, unités, prix, imports, CRUD, consultation des ajustements, actions groupées, responsive et liens avec Achats/Ventes.

## 1. Livraison V167–V172 et V180 et niveau de preuve

Le lot du **3 décembre 2026** traite les écarts du catalogue et des parcours constatés le 30 novembre. Les sections suivantes gardent la comparaison, les observations et le plan de cette revue initiale. L’intégrité physique, le CMP, le FIFO et les clôtures par historique de mouvement restent décrits dans la [fiche V166](38-stocks-stabilisation.md).

| Périmètre livré | Utilisation |
| --- | --- |
| Catalogue Stocks par société | Définir unités, catégories et séries dans les paramètres Stocks. Prévisualiser les valeurs héritées avant de les appliquer. Le type stocké, non stocké ou service, le mode d’approvisionnement et les usages se renseignent séparément. La fiche en lecture donne accès à la modification explicite. L’archivage reste soumis aux soldes et engagements ouverts. |
| Import catalogue | Mapper le CSV dans Stocks, choisir le format numérique et contrôler la devise, puis prévisualiser les erreurs et valeurs avant application. Chaque lot de 500 lignes maximum est atomique. Le même identifiant permet de reprendre une application incertaine. Passer par une pièce de stock pour la reprise des quantités. |
| Achats, Ventes et factures | Sélectionner l’article dans la pièce du module activé. Les propositions de prix proviennent du tarif fournisseur applicable ou du prix de vente de base. La quantité, le tarif accepté et ses références sont conservés lors de l’enregistrement du brouillon et de la reprise de la pièce. Un prix manquant exige une décision explicite. |
| Réapprovisionnement | Consulter les projections par dépôt et les réservations. Les propositions d’achat distinguent besoin, échéance, destination et disponibilité du tarif. La conversion produit des demandes brouillon, avec la source fournisseur et le dépôt lorsqu’ils sont déterminés. |
| Équipements | Consulter le registre et le journal de garde. Enregistrer une remise, une restitution, un changement de détenteur ou une inspection selon le droit et l’état du matériel. Les unités issues du stock sont liées au parc et aux transferts traçables. Une immobilisation existante peut être reliée. |
| Lectures Sales et CRM | Les lectures commerciales suivent la société et le module actifs. Les vues dédiées au CRM et aux acomptes clients exposent les données nécessaires à leur parcours. |

### Mise à niveau et droits

Appliquer les migrations V167 à V172 puis V180, en respectant l’ordre global (dont V176 Trésorerie) avant d’utiliser le front de cette livraison. La [liste Flyway et Supabase](../../services/api/src/main/resources/db/migration/README.md#v167v172--catalogue-flux-documentaires-et-garde-du-matériel) indique les jumelles. Sur site, fournir l’API Java 25 correspondante. En nuage, préparer le schéma avec le registre habituel des migrations Supabase. Activer les modules nécessaires par société et accorder leurs droits dédiés. Les parcours Stocks et Achats s’utilisent avec Production désactivée.

**Reprise CRM V172.** Les liens de conversion antérieurs à V172 ne peuvent pas être authentifiés à partir de leur historique. Ils sont conservés en attente. Un administrateur de la société active doit vérifier le couple opportunité et devis dans les pièces, puis **Confirmer le lien vérifié** ou **Retirer le lien erroné** depuis l’onglet **Conversion**. Le retrait garde le devis et ses commandes, et permet une conversion normale ultérieure. Les liens en attente restent exclus des résultats réservés aux conversions vérifiées.

### Recette et limites

- Des tests Java sur PostgreSQL 18.6 jetable contrôlent la reconstruction V172, la lecture des montants exacts, les droits par société, l’atomicité des brouillons, la garde, les invariants de stock V166 et le transfert au Grand livre V162. Le contrat OpenAPI est issu du contexte Spring et comparé au client TypeScript généré.
- PostgREST 14.18 sur réseau privé contrôle les casts texte des mouvements et pièces et les fonctions dans leur contexte authentifié. La saisie d’une nouvelle échéance sur une facture fournisseur historique sans lignes conserve exactement son HT et son total de contrôle.
- Chromium vérifie l’interface avec des réponses simulées et des données fictives. La recette couvre l’article, l’import, les achats, les ventes, les ajustements, le réapprovisionnement, les équipements, la validation CRM et les impressions. Le catalogue a été vérifié aux largeurs 320/390/768/1440, en thèmes clair et sombre. Deux scénarios ciblés vérifient la sélection d’un article, l’acceptation explicite du tarif et la reprise du brouillon dans une commande fournisseur et un devis. La commande confirme aussi que le prix reste vide tant qu’aucun tarif ne s’applique. Ces vérifications de l’interface complètent la preuve serveur sur une base jetable.
- Le lot apporte les fondations catalogue, stock et garde. Production complète, maintenance préventive et ordres de maintenance, MRP, nomenclatures, gammes, capacités, suivi logistique sérialisé et coûts industriels restent à livrer. Une recette métier et une validation de mise à niveau sur l’environnement cible précèdent une mise en service.

## 2. Ce que montrent les références

La comparaison porte sur des fonctions documentées, pas sur une certification de conformité ni sur l'obligation de reproduire toutes les fonctions de ces ERP.

| Besoin | Référence officielle et constat | Conséquence proposée pour QERP |
|---|---|---|
| Code automatique | SAP distingue numérotation interne, attribuée par le système, et numérotation externe selon le paramétrage du type de produit. [SAP — Product Numbers](https://help.sap.com/docs/SAP_S4HANA_CLOUD/f86dc2eb1f8b48c880a7607213104b27/977cbd534f22b44ce10000000a174cb4.html). | Série configurée par société, attribution atomique côté serveur ; pas de code à inventer dans le formulaire. |
| Catégories qui réduisent la saisie | Sage X3 fait reprendre des valeurs de la catégorie lors de la création du produit ; la catégorie peut aussi porter la séquence du code. Une modification de la catégorie ne réécrit pas automatiquement les produits existants. [Sage X3 — Product categories](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/GESITG.htm). | Catégories sélectionnables avec valeurs par défaut, appliquées à la création et visibles avant enregistrement. |
| Unités gérées | Odoo distingue l'unité de stock et les unités d'achat compatibles, avec conversion configurée. [Odoo 19 — Units of measure](https://www.odoo.com/documentation/19.0/applications/inventory_and_mrp/inventory/product_management/configure/uom.html). | Commencer par un référentiel d'unités sélectionnables et protéger les unités des articles déjà utilisés. Une conversion carton/unité exige une règle explicite ; elle ne doit pas être supposée. |
| Prix réutilisables | La fiche produit Sage X3 sépare unités, ventes, achats et fournisseurs. Odoo permet des règles tarifaires qui prennent le relais du prix de vente de base. [Sage X3 — Products](https://online-help.sagex3.com/erp/12/en-us/Content/FCT/GESITM.htm), [Odoo 19 — Pricelists](https://www.odoo.com/documentation/19.0/applications/sales/sales/products_prices/prices/pricing.html). | Appliquer le périmètre choisi : catalogue fournisseur existant et prix de vente de base. Conserver le prix retenu sur la pièce. |
| Import maîtrisé | Odoo documente le mapping, le test avant import et les identifiants externes permettant de réimporter des mises à jour sans créer de doublons. [Odoo 19 — Export and import data](https://www.odoo.com/documentation/19.0/applications/general/export_import_data.html). | Aperçu métier, validation avant écriture, mode création/mise à jour explicite et identifiant stable. |

Le choix d'un panneau latéral vient du standard **Finance déjà présent dans QERP**, `src/components/DocumentDrawer.tsx`, utilisé dans AP et AR. Il ne découle pas d'une obligation imposée par SAP ou Sage.

## 3. Registre des écarts

Priorités : **P0** = risque de données ou de divergence métier à lever avant pilote ; **P1** = parcours demandé indispensable à la stabilisation ; **P2** = qualité et standardisation à inclure dans la recette. « Lecture » signifie observé dans le code, sans scénario d'écriture exécuté sur une base.

| ID | Priorité | Constat et conséquence | Preuve et correction attendue |
|---|---|---|---|
| ST-01 | P0 | L'import supprime la virgule des nombres. `12,50` devient `1250` ; une valeur invalide devient `0`. Le helper est partagé avec d'autres entités financières. | **Sonde exécutée** sur `supabase/functions/import-data/lib.ts:43` ; même suppression dans `DataImportController.java:55`, vérifiée par lecture. Déclarer le format numérique, produire des valeurs canoniques et refuser les montants invalides au lieu de les remplacer silencieusement. |
| ST-02 | P0 | L'éditeur commercial ne propose pas l'article et `toSalesLines` ne transmet pas `item_id`. Le serveur ne crée le mouvement de livraison que pour une ligne liée à un article. Le parcours depuis le formulaire peut donc rester une ligne libre sans effet de stock. | **Sonde exécutée** : `toSalesLines` retire même un `item_id` fourni en entrée. `CommercialLinesEditor.tsx:15,97` ; `use-sales-data.ts:370,394` ; `V166__inventory_integrity.sql:709–726`. Conserver le lien article du devis à la livraison et distinguer explicitement les lignes libres/services. Parcours complet à tester après correction. |
| ST-03 | P0 | La fiche permet d'inactiver un article avec du stock ; les vues courantes V166 filtrent les actifs tandis que la clôture parcourt tous les articles stockés. Une inactivation peut soustraire une valeur encore détenue des états courants. | **Lecture**, pas de mutation exécutée : `InventoryMasterData.tsx:112–118`, gardes V53/V105/V140, `V166:297,304,308,326,353–354`. Bloquer l'archivage avec stock non nul et conserver toute valeur résiduelle dans les états. Les gardes sur engagements ouverts font partie de la cible, pas d'une preuve exécutée. |
| ST-04 | P1 | Le code article reste obligatoire et manuel. Le réglage de numérotation existant concerne les campagnes d'inventaire, pas les articles. | `InventoryMasterData.tsx:58,89` ; `use-inventory-data.ts:55` ; `InventoryController.java:79` ; `import-templates.ts:69` ; lecture des réglages. Mettre en place une série article commune au formulaire, à l'import et aux API. |
| ST-05 | P1 | Catégorie et unité sont du texte libre ; les choix de filtre proviennent des articles déjà saisis. Pas de CRUD de référentiels à sélectionner. | `InventoryMasterData.tsx:91–92,214` ; schéma `items.category`, `items.unit`. Créer les référentiels par société, reprendre les anciennes valeurs sans les perdre, prévenir les doublons et conserver les références utilisées. |
| ST-06 | P1 | Les prix existent sur l'article et dans `supplier_items`, mais le choix de l'article en achat ne préremplit que l'identifiant et le libellé. L'utilisateur ressaisit le prix ; en vente il saisit une désignation sans pouvoir associer l'article dans cet éditeur. | `DocumentLinesEditor.tsx:17,40,49` ; `CommercialLinesEditor.tsx` ; `use-replenishment.ts:21`. Réutiliser le catalogue fournisseur et le prix de vente par défaut, sans toucher au CMP. |
| ST-07 | P1 | L'import catalogue est accessible dans Administration, pas directement dans Stocks. Son modèle propose `unit`, `status` et un stock initial, tandis que les allowlists déclarent `unit_of_measure`, absent du schéma `items` qui utilise `unit`. Java filtre aussi les colonnes existantes ; l'Edge peut soumettre une colonne inconnue. V53 interdit justement le stock direct non nul. | **Sonde exécutée** : `unit`, `status`, `item_type` sont retirés de la ligne normalisée ; aucune insertion n'a été exécutée. `import-templates.ts:65–84` ; `lib.ts:29–32,49` ; `DataImportController.java:40,61` ; V53. Aligner un contrat unique et séparer catalogue et reprise de stock par pièce d'ouverture. La protection V53 doit rester active. |
| ST-08 | P1 | L'import valide surtout la présence des champs ; pas de prévalidation métier complète, de résolution contrôlée des référentiels, ni de mode explicite de mise à jour idempotente. | `lib.ts:79` ; `DataImportController.java:97–114` ; fonction Edge d'import. Prévisualiser les valeurs réellement enregistrables, les erreurs par ligne/colonne, les doublons et les références inconnues avant validation. |
| ST-09 | P1 | Cliquer une ligne article ou dépôt ouvre directement sa modification pour le profil habilité. Le lecteur ne dispose pas d'un vrai détail. | `InventoryMasterData.tsx:292–294,324–326`. Ouvrir une consultation en panneau latéral ; réserver la modification à une action explicite. |
| ST-10 | P1 | Les mouvements et ajustements n'ont pas de panneau de détail. Le motif est tronqué ; la pièce comptable reste du texte. | `InventoryTransactions.tsx:110–124`. Réutiliser `DocumentDrawer` avec provenance, quantité/unité, coûts/devise, motif complet, pièce source et écriture selon les droits. |
| ST-11 | P1 | Les actions groupées couvrent déjà l'impression et l'export des mouvements sélectionnés, mais pas la gestion du catalogue. L'export global des mouvements utilise l'onglet, sans reprendre la recherche et les filtres internes de la table. | `InventoryTransactions.tsx:77–96,333–342` ; `BulkSelection.tsx`. Séparer export du résultat filtré et export de la sélection ; ajouter des opérations groupées de catalogue soumises aux mêmes gardes que les opérations unitaires. |
| ST-12 | P2 | La sélection est construite avant filtrage : des éléments devenus invisibles peuvent rester sélectionnés. La sélection partielle n'est pas indiquée dans la case d'en-tête. | `InventoryTransactions.tsx:77–85` ; `BulkSelection.tsx:25–37`. Afficher la portée exacte ou réduire explicitement la sélection ; aucun archivage silencieux de lignes hors périmètre annoncé. |
| ST-13 | P1 | Les formulaires de données de base gardent un instantané d'édition sans remise à zéro explicite au changement de société ; le catalogue parallèle des ventes a une clé de cache non rattachée à la société et une lecture non paginée. | `InventoryMasterData.tsx:190–202` ; `SalesMasterData.tsx:26`. Risque de formulaire/liste obsolète, **pas preuve d'une écriture intersociété**. Fermer/réinitialiser les états et réutiliser le catalogue paginé par société. |
| ST-14 | P2 | Les tables Articles/Dépôts n'utilisent pas les colonnes mobiles du design system ; leurs champs sont en petits contrôles. | `InventoryMasterData.tsx:277,316` et classes de formulaires. Prévoir cartes mobiles et champs tactiles. Le débordement de page n'est pas allégué ici sans nouveau test navigateur. |
| ST-15 | P1 | Le cycle de vie du catalogue est incomplet : activation/inactivation via édition, pas de parcours clair d'archivage ; les droits de gestion sont regroupés sous `inventory.move`. Le droit de suppression existe sans parcours adapté. | `InventoryMasterData.tsx:196` ; `use-inventory-data.ts` ; `InventoryController` ; `inventory-roles.ts`. Définir les actions et droits du catalogue. Ne pas traiter un mouvement validé comme une ligne de référentiel supprimable. |
| ST-16 | P1 | Articles peut afficher « Aucun article » pendant un chargement ou avec une erreur ; Dépôts n'expose pas clairement chargement/échec et peut afficher une liste vide en cas d'échec. Les compteurs calculés sur `data ?? []` peuvent afficher zéro avant une lecture réussie. | `InventoryMasterData.tsx:266–290,314–333`. Séparer chargement, échec avec reprise et vide confirmé ; rendre les compteurs indisponibles avant succès. |

### Ce qui est déjà présent et doit être conservé

- Interdiction de modifier directement quantité/CMP (V53), distinction stocké/non stocké/service et gardes de type (V140), protections physiques et clôtures V166.
- Catalogue fournisseur `supplier_items` : article, référence fournisseur, prix, devise, délai, minimum et validité. Il faut l'utiliser plutôt que créer un second catalogue concurrent.
- Lecture principale des articles par société avec épuisement des pages ; moteur commun de tables, exports, sélection et `DocumentDrawer` réutilisables.
- Lien `items.default_warehouse_id` protégé contre une référence vers une autre société par les triggers génériques V55/V74 et le refus `QG017`. **Ce point a été vérifié et retiré des écarts.**
- Limite V166 inchangée : les sorties comptables restent au **CMP** ; les couches FIFO servent aux états et aux clôtures. Cet audit ne transforme pas cette limite en comptabilité FIFO.

## 4. Parcours cible recommandé

```mermaid
flowchart LR
  A[Configurer séries, catégories, unités et prix] --> B[Créer ou importer les articles]
  B --> C[Consulter le détail en panneau latéral]
  C --> D[Modifier explicitement selon les droits]
  C --> E[Sélectionner dans Achats et Ventes]
  E --> F[Réceptionner, transférer, livrer ou ajuster]
  F --> G[Consulter la pièce, le stock et les écritures]
```

Le même catalogue doit alimenter Stocks, Achats et Ventes. Un changement isolé de formulaire ne résout pas la rupture de lien dans les ventes ni les différences de contrat de l'import. L'implémentation cohérente passe par des règles serveur communes et leurs deux accès actuels, API Java sur site et Supabase.

### 4.1 Paramétrer une fois, sélectionner ensuite

Dans **Stocks → Paramètres**, rendre accessibles les séries d'articles, catégories et unités ; dans la fiche article, exposer les prix et le catalogue fournisseur existant avec les droits correspondants.

- **Séries** : préfixe, longueur du compteur et prochain numéro, par société. Une catégorie peut sélectionner sa série ; une série générale sert de défaut. L'attribution se fait au moment de l'enregistrement, sous verrou/contrainte unique, pour le formulaire et l'import. L'aperçu ne réserve pas de numéro. Ne pas utiliser `max(code)+1` ni renuméroter le catalogue existant. Le mode automatique est le parcours normal ; la conservation d'une référence de reprise reste explicite et contrôlée.
- **Catégories** : code, libellé, état actif et valeurs par défaut utiles (type, unité, dépôt, jeu de comptes, série). Les valeurs compatibles sont proposées à la création. Une mise à jour de catégorie ne modifie pas en masse les articles déjà utilisés sans une action distincte et contrôlée. La création rapide depuis une liste est réservée au profil autorisé.
- **Unités** : code, libellé, précision d'affichage/saisie, état actif ; sélection par recherche. Cette précision n'ajoute pas une contrainte de quantification et n'arrondit pas les données existantes ; les détails/exports doivent pouvoir restituer les reliquats exacts. Protéger le changement d'unité d'un article déjà mouvementé pour conserver le sens de son historique. Les conversions entre conditionnements restent un chantier identifié, pas une déduction du seul libellé « carton ».
- **Reprise** : consolider les anciennes catégories/unités textuelles, prévisualiser les homonymes et ne supprimer aucune valeur historique. Une référence devenue inactive reste affichable sur une pièce ancienne.

La fiche de création demande surtout le nom et la catégorie ; code et valeurs héritées sont montrés clairement. Les autres champs restent modifiables seulement lorsque c'est utile et autorisé. La création d'article ne saisit pas directement le stock initial.

### 4.2 Réutiliser les prix choisis pour le MVP

- **Achat** : chercher un prix valide dans `supplier_items` pour le fournisseur et l'article sélectionnés, en tenant compte de la devise, de la validité et des conditions déjà disponibles. Montrer la source du prix. En l'absence d'une correspondance fiable, signaler le prix manquant ; ne pas appliquer un autre tarif ou une conversion implicite.
- **Vente** : reprendre `selling_price` comme prix de vente par défaut ; autoriser une correction de ligne selon les droits. **Choix de conception proposé** : enregistrer explicitement la devise de ce prix, initialisée depuis la société, car le champ actuel n'a pas de devise dédiée. Si la pièce utilise une autre devise, demander un prix dans cette devise plutôt que reprendre le même nombre ou effectuer une conversion implicite.
- **Pièce** : enregistrer le prix retenu et les références article/unité avec la ligne, y compris après modification ou conversion d'une pièce. Un nouveau prix catalogue ne recalcule pas un ancien document validé.
- **Stock** : `unit_cost` de référence, prix fournisseur, prix de vente et `average_cost` de valorisation sont distincts. Modifier un prix ne remplace pas le CMP et ne génère pas de mouvement.

Les tarifs par client, promotions et grilles quantitatives commerciales multiples sont hors du périmètre choisi. Cela ne retire pas les conditions déjà présentes dans le catalogue fournisseur.

### 4.3 CRUD et détail standard

| Objet | Consultation | Modification et fin de vie |
|---|---|---|
| Article | Clic ligne ou bouton de référence → panneau de détail : identité, catégorie, unité, prix, seuils, dépôts et liens métier accessibles. Un lecteur peut consulter sans droit de modification. | Action **Modifier** explicite ; code stable après utilisation ; archivage refusé si stock non nul, quantités restant à recevoir/livrer sur commandes actives ou campagne d'inventaire ouverte impliquant l'article. Suppression physique éventuelle seulement pour un article jamais utilisé, avec garde serveur et droit dédié. |
| Catégorie, unité, dépôt | Liste avec recherche, détail et état actif/inactif. | Créer/modifier avec droits ; ne pas casser les références historiques. Les contraintes d'archivage d'un dépôt tiennent compte de son stock et des opérations ouvertes. |
| Ajustement/mouvement | Panneau en lecture : date, type, article, quantité signée et unité, dépôt, coût/valeur/devise, motif complet, statut, auteur, provenance et écriture si autorisée. | Un mouvement validé conserve sa trace ; correction par opération métier autorisée et traçable, pas par modification/suppression brute de la ligne. |

Réutiliser `DocumentDrawer` et les composants du design system. Fournir un titre et une description Stocks ; son libellé par défaut parle actuellement de facture. Conserver un véritable bouton d'ouverture au clavier, restaurer son focus à la fermeture, empêcher les cases de sélection et boutons d'action de déclencher le clic de ligne. Garder filtres, tri et pagination lors de la consultation.

Chaque chargement de détail doit être limité à la société active, exposer clairement chargement/erreur/accès refusé et réinitialiser ses états lors du changement de société. L'accès à la fiche ne donne pas automatiquement droit à l'export, à l'écriture comptable ou à la modification.

Les pièces source conservent leurs pièces jointes existantes. Ajouter des pièces jointes propres à un article ou à un ajustement nécessiterait un type documentaire reconnu par le serveur : le contrat actuel ne les prévoit pas. Ne pas afficher un bouton de téléversement sans ce support.

### 4.4 Import en masse fiable

Réutiliser l'assistant existant et proposer son accès depuis Articles, avec le contexte Stocks déjà sélectionné.

1. Modèle généré d'après le contrat réel : code fourni facultatif avec génération serveur selon la série lorsqu'il est absent, référence externe stable, nom, références catégorie/unité, type et prix. CSV et XLSX doivent suivre les mêmes règles.
2. Choix explicite **Créer** ou **Mettre à jour**, mapping des colonnes et format numérique déclaré. Les erreurs de format, nombres non finis/négatifs interdits et références inconnues ne deviennent pas silencieusement des valeurs par défaut.
3. **Vérifier** avant écriture : aperçu des valeurs normalisées, doublons dans le fichier et le catalogue, correspondances des référentiels, droits et compatibilité des modifications.
4. Afficher les résultats par ligne et colonne, avec un fichier de rejets. Définir clairement la transaction ou les lots traités ; la relance d'un lot ne doit pas doubler les articles.
5. Appliquer les mêmes règles qu'en saisie unitaire, dans les deux modes d'hébergement. Les écritures massives ne doivent pas contourner les droits ni les gardes de stock.

La **reprise du stock initial** est un parcours distinct, par pièce d'ouverture/ajustement contrôlée, avec dépôt, quantité, coût et date. Le modèle ne doit plus promettre qu'un `quantity_on_hand=100` sera accepté par une insertion directe d'article.

### 4.5 Actions groupées et responsive

**Catalogue** : sélection de page ou de tout le résultat filtré avec nombre explicite ; export ; affectation de catégorie et mise à jour de champs autorisés sur aperçu ; activation/archivage soumis aux gardes unitaires. Une modification de type/unité d'articles utilisés ne devient pas admissible parce qu'elle est groupée. Prix, dépôt et seuils exigent un aperçu des valeurs et une validation explicite. Pas de suppression groupée de mouvements validés.

**Mouvements** : conserver les bons et exports existants ; ajouter le détail unitaire. L'export du résultat filtré porte sur toutes les pages de ce résultat, tandis que l'export de sélection porte seulement sur les lignes sélectionnées annoncées. Aucun résultat financier ne doit être tronqué par une limite de page du serveur.

**Sélection** : état partiel de la case d'en-tête, portée annoncée après filtrage, résultat par objet pour les traitements partiels, remise à zéro au changement de société. Pour une mutation, aucun objet masqué ne doit être traité sans être compris dans la portée confirmée.

**Mobile** : cartes des tables Articles/Dépôts selon le composant commun ; ouverture du détail sur toute la largeur du téléphone ; contenu défilant et actions accessibles ; champs de 44 px et police de 16 px sur mobile selon les conventions du projet ; titres et motifs longs lisibles. Vérifier 320, 390, 768 et 1440 px, clavier et zoom 200 %. Les cases de sélection et actions groupées restent accessibles sur les cartes.

## 5. Ordre de stabilisation proposé

| Étape | Livraison cohérente | Condition de passage |
|---|---|---|
| A | Contrat d'import/nombres, lien article des ventes, gardes d'archivage et états de valorisation. | Les cas P0 ci-dessous sont reproduits puis corrigés dans les deux modes d'accès. |
| B | Séries article, référentiels catégories/unités et reprise contrôlée de l'existant ; prix fournisseur et prix de vente par défaut branchés aux pièces. | Création sans code manuel, sélections réutilisables et parcours article → pièce → stock prouvé. |
| C | Détails articles/dépôts/mouvements, CRUD explicite, droits, actions groupées, export conforme aux filtres et mobile. | Recette fonctionnelle, isolation de société, clavier/focus et quatre largeurs verts. |
| D | Packaging, vérification des migrations jumelles, installation de recette et validation métier du propriétaire. | Dossier de preuve du nouveau lot et décision de déploiement sur son périmètre exact. |

Ne pas réserver un numéro de migration dans ce seul audit : plusieurs sessions partagent l'arbre. Vérifier les migrations présentes et appliquées avant de créer le prochain lot. Aucune ancienne migration appliquée ne doit être modifiée.

## 6. Recette requise avant déclaration de stabilité

Les cases suivantes sont **à exécuter après implémentation** ; elles ne sont pas annoncées comme vertes par cet audit.

- [ ] Deux créations concurrentes et un import sans code utilisent la série configurée de la bonne société, sans collision. Un changement de société ne réutilise ni compteur ni formulaire précédent. Les codes existants restent conservés.
- [ ] Créer catégorie et unité, puis créer un article en les sélectionnant : les valeurs par défaut compatibles apparaissent ; un lecteur ne peut pas créer un référentiel par un autre point d'entrée.
- [ ] Importer `12,50`, `1 234,50`, zéro et un montant invalide selon le format déclaré : valeurs exactes ou rejet explicite. Même résultat Java/Supabase ; aucun montant invalide converti silencieusement en zéro.
- [ ] Prévisualiser puis importer des créations et des mises à jour ; rejouer le même lot sans doublon ; gérer les références inconnues et les erreurs de ligne. Le modèle et les deux serveurs ont les mêmes champs.
- [ ] Reprendre du stock par pièce contrôlée, et vérifier que l'import catalogue ne contourne jamais le garde quantité/CMP.
- [ ] Créer un devis depuis l'interface en sélectionnant un article stocké, reprendre son prix, convertir en commande puis livrer depuis un dépôt : `item_id` reste identique et la quantité/écriture évoluent une seule fois. Refaire en modification et avec un service/non stocké, sans mouvement indu.
- [ ] Sélectionner un article dans un achat avec prix fournisseur valide : prix/unité cohérents et source visible. Modifier ensuite le catalogue : le document validé et le CMP restent inchangés.
- [ ] Tenter d'archiver un article avec stock ou engagement : refus explicite ; aucune valeur détenue ne disparaît du rapport courant. Vérifier un ancien article déjà inactif avec reliquat.
- [ ] Cliquer les lignes article, dépôt et ajustement : détail en lecture sans écriture réseau. Modifier seulement par l'action habilitée. Vérifier références source/écriture, accès refusé et pièce absente.
- [ ] Ouvrir/fermer les panneaux au clavier, retrouver le focus du bouton initial et la même page filtrée ; cliquer une case ou un bouton ne doit pas ouvrir le détail.
- [ ] Filtrer, trier, changer de page et sélectionner : export du résultat filtré complet ou de la sélection explicite. Vérifier une liste dépassant une page serveur et les sélections devenues invisibles.
- [ ] Traiter un lot avec objets autorisés et refusés : mêmes gardes qu'en unitaire, résultat compréhensible, pas de doublon à la relance et pas de mutation silencieuse hors sélection annoncée.
- [ ] Changer de société pendant un détail, une édition et une sélection ; vérifier cache, annulabilité des formulaires et refus serveur des références non accessibles. Refaire avec lecteur, gestionnaire catalogue, magasinier et utilisateur Ventes seul.
- [ ] Vérifier tables, formulaires, panneaux et barre groupée à 320/390/768/1440 px, zoom 200 %, chargement/erreur/reprise et libellés longs. Vérifier les documents exportés/imprimés concernés après les modifications.

L'acceptation finale doit porter sur ces parcours utilisateur complets, en complément des tests techniques et financiers de V166.

## Complément de recherche — 30 novembre 2026

La [recherche sur les prix, les matériels et le réapprovisionnement](<../../reports/Prix matériels et réapprovisionnement.md>) complète cet audit après confirmation du besoin : **articles en stock et équipements attribués aux personnes/services**. La cible reste une proposition avant implémentation. La [conception associée](../superpowers/specs/2026-11-30-stocks-catalogue-parcours-design.md) doit maintenant inclure identité interne d'équipement, série fabricant facultative, remise/réaffectation/restitution et disponibilité sans double comptage ; le lien à une immobilisation existante reste optionnel et contrôlé. Le prix fournisseur et le prix de vente par défaut restent le périmètre choisi, avec conditions et prix manquants explicites. Le réapprovisionnement doit aussi corriger les périmètres dépôt/global et l'omission de `pending_approval`, puis vérifier la concurrence de génération/conversion. Ces dernières observations sont statiques ; aucun nouveau test, migration ou déploiement n'est annoncé ici.

## Fondations SAP — 30 novembre 2026

Le [rapport SAP stocks, production et maintenance](<../../reports/SAP stocks production et maintenance.md>) recommande de stabiliser le catalogue et le journal communs avant les extensions. Préserver société, document/ligne source, dépôt, date et reliquats ; distinguer réservation, sortie physique, statut documentaire et transfert GL. Les futures origines doivent réutiliser les règles de mouvement, coût, annulation et clôture, avec extension contrôlée des types reconnus, sans écriture directe quantité/CMP ; conserver V166/V162.

L’exclusion large des conversions/séries doit laisser les bons points d’extension : unité de base stable et conversion explicite figée si une unité alternative est autorisée ; identité individuelle obligatoire du matériel confié, série fabricant facultative. Garde, état technique et disponibilité restent distincts : confié signifie indisponible pour redistribution, sans interdire son usage en production. La [conception](../superpowers/specs/2026-11-30-stocks-catalogue-parcours-design.md) reste non approuvée ; prix simples maintenus, production/maintenance complètes différées. Ce complément documentaire ne livre aucun module ni nouvelle preuve de recette.

## Recette d'intégration — 3 décembre 2026

Lot Codex (V167–V172 + V180) intégré sur `module/stocks` et revu. État vérifié :

- Java : 100 tests ciblés verts (CompanySetupIT, IsolationSocietesIT, SchemaMigrationIT, DocumentItemPricesIT, InventoryCatalog*IT…). V180 ajoute les politiques de module des six nouvelles tables, ferme `qerp_module_internal` et marque les douze RPC contrôlées.
- E2E simulés : 452 réussis, 18 ignorés (connectés). Les deux échecs restants sont corrigés et repassés seuls : `catalogue-operations` (16/16 avec les quatre spécifications de Codex et `stock-assets-responsive`).
- Corrections de cette recette : les simulations PostgREST de `stock-assets-responsive` et `supply-responsive` paginent comme le serveur et calculent les projections `::text` ; la prévision par règle lit `replenishment_rule_scope_view` ; le délai fournisseur refuse une décimale (plus d'arrondi silencieux) ; les prix et quantités exacts du réapprovisionnement s'affichent à la française sans flottant (`exactFr`) ; la barre de sélection des mouvements n'a plus deux boutons « Exporter » (« Exporter les lignes »).
- Vitest : 186 fichiers verts ; quatre fichiers lourds (`InventoryMasterData.catalog-edit`, `InventoryTransactions.access`, `Login.appearance`, `ProcurementRequisitionQuantity`) dépassent 5 s sous charge locale et passent seuls.
- Restent : parcours connectés `70-stocks` (nuage et sur site, base `qerp` à mettre à niveau avec la session RH), déploiement nuage (accord du propriétaire).
