# Stocks catalogue and shared foundations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Livrer un catalogue paramétrable et des parcours Stocks fiables, simples, accessibles et réutilisables par les futurs modules Production/Maintenance.

**Architecture:** Catalogue commun et règles transactionnelles PostgreSQL exposées par RPC et API Java. Les validations physiques, documents métier et passage GL restent séparés. Les interfaces utilisent les composants QERP existants ; les modules industriels complets ne font pas partie de ce lot.

**Tech Stack:** PostgreSQL 18, Supabase, Java 25/Spring Boot, React 19/TypeScript, shadcn/Radix, Vitest, Playwright, Maven/Testcontainers.

**Spec:** `docs/superpowers/specs/2026-11-30-stocks-catalogue-parcours-design.md`, complétée par `docs/audit-erp/39-stocks-catalogue-parcours-et-references.md` et les deux rapports du 30 novembre. Le propriétaire a demandé le 30 novembre de conclure puis d'implémenter.

## Global Constraints

- Source autoritaire initiale : l'arbre courant avec ses modifications non commitées ; ne perdre, remplacer ni commiter les travaux des autres sessions.
- Implémentation dans `output/stocks-catalogue-implementation/workspace` : copie isolée de cet arbre ; réintégration finale limitée aux fichiers modifiés et contrôlée par empreintes de base.
- Aucun démarrage de l'API réelle, aucune migration sur base réelle, aucun commit/push ni déploiement dans ce lot. Tests uniquement sur bases jetables et services de recette séparés.
- Respecter AGENTS.md ; ne pas toucher CFO. Toutes lectures/mutations sont limitées à la société, aux droits et modules activés ; aucune élévation implicite.
- Migrations additives jumelles, sans modifier V166 ou ses prédécesseurs. Vérifier la disponibilité des numéros V167–V171 avant création.
- Articles stockés/non stockés/services, approvisionnement acheté/fabriqué/mixte et usages sont des dimensions distinctes. Stocks/Achats ne nécessitent pas l'activation de Production.
- Pas d'écriture directe de quantité/CMP. Préserver les protections V53/V140/V166 et la séparation du GL pending V162.
- Prix fournisseur + prix de vente par défaut ; devise/unité/date explicites, prix accepté conservé sur la pièce ; aucun tarif absent transformé en zéro XOF.
- Conversions complètes, MRP, nomenclatures/gammes/capacités, coûts industriels, ordres/préventif de maintenance restent des extensions. Préparer identité, unité de base, origine/ligne, dates et destinations sans prétendre les implémenter.
- Boutons et panneaux du design system ; détails en lecture, modification explicite, focus rendu au bouton initiateur ; contrôles mobiles et barres groupées accessibles.

## Review Focus

- Deux créations/imports concurrents doivent recevoir des codes distincts dans leur société ; un aperçu ne réserve aucun numéro.
- Une ligne à virgule décimale, une unité inconnue ou un montant invalide ne doivent jamais devenir un montant multiplié, une unité perdue ou zéro silencieux.
- Changer de société pendant un détail, un formulaire, une sélection ou un import invalide l'état antérieur et ne réutilise pas son cache.
- Un article inactif avec valeur résiduelle reste visible dans les valeurs détenues ; archiver ou modifier l'unité d'un article utilisé est protégé côté serveur.
- Approbation, achat partiel, garde d'équipement et réservation ne doivent ni doubler les quantités physiques ni masquer un besoin par dépôt.

---

### Task 1: Catalogue serveur, numérotation et garde d'archivage

**Files:** V167__inventory_catalog.sql et jumelle `20261130010000_inventory_catalog.sql`; `InventoryController.java`; nouveau `InventoryCatalogIT.java`.

**Interfaces:** RPC `inventory_catalog(_action text, _data jsonb DEFAULT '{}') RETURNS jsonb`, ajouté à `InventoryController.ACTIONS`. Actions `read`, `save_unit`, `save_category`, `save_series`, `save_item`, `bulk_items`. `read` retourne `{units,categories,series,permissions}` sans données d'une autre société ; `permissions` est une map par code complet de droit. Tables `inventory_units`, `inventory_categories`, `inventory_item_series`. Les objets ont `id`, `tenant_id`, `code`, `name`, `active`; séries : `prefix,width,next_number,is_default`; catégories : `default_unit_id,default_item_type,default_warehouse_id,account_set_id,series_id`. Articles ajoutent `category_id,unit_id,series_id,external_id,sales_price_currency,procurement_mode,usage_tags` en conservant les anciens champs textuels ; `procurement_mode` vaut `purchased`, `manufactured` ou `mixed`. `save_*` reçoit un objet plat avec `id` optionnel et renvoie la ligne complète. `bulk_items` reçoit `{ids,changes}`, transaction tout ou rien, retourne `{applied,results:[{id,ok,error?}]}`. Les devises historiques non établies restent NULL jusqu'à confirmation.

- [x] Écrire puis exécuter les tests en échec : création sans code, deux créations concurrentes, collision d'anciens codes, refus de références intersociétés, lecteur, module désactivé, archivage avec stock/commandes/campagne et changement d'unité après utilisation.
- [x] Implémenter référentiels par société, reprise contrôlée des anciennes valeurs, compteur atomique et synchronisation compatible des champs `category`/`unit`. Préfixe général initial `ART-`, largeur 6 ; configuration par série/catégorie. Ne renuméroter aucun article existant.
- [x] Ajouter droits explicites `inventory.manage_catalog`, `inventory.manage_prices`, `inventory.import`, `inventory.assign_equipment` aux rôles appropriés via le modèle existant ; `inventory.settings` gère les référentiels/séries. Ne pas attribuer ces droits à un simple lecteur/magasinier automatiquement.
- [x] `save_item` crée/modifie les seuls champs de catalogue autorisés, sans stock/CMP, avec validation stricte des nombres et des références. `bulk_items` limite à 500 identifiants, valide la portée et les droits, renvoie un résultat par objet, conserve les gardes unitaires et l'atomicité annoncée.
- [x] Les insertions historiques/API existantes restent compatibles ; un code vide reçoit la série serveur. Protéger code/unité/type utilisés et archivage avec stock/engagements. Les vues de valorisation incluent les reliquats d'anciens articles inactifs ; les alertes d'achat peuvent rester limitées aux actifs.
- [x] Exécuter `InventoryCatalogIT` et les tests Stocks existants affectés sur Testcontainers ; vérifier jumelles et compiler API. Fournir rapport et diff de tâche.

### Task 2a: Formats numériques d'import communs

**Files:** `supabase/functions/_shared/import-numbers.ts`, `supabase/functions/import-data/lib.ts`, `supabase/functions/import-data/index.ts`, `DataImportController.java`, `src/pages/DataImport.tsx`, tests Vitest et Java unitaires ciblés.

**Interfaces:** `normalizeImportDecimal(value: unknown, format: 'fr'|'en', options?: { optional?: boolean }): string | null` retourne une représentation décimale canonique exacte, ou une erreur explicite. `number_format` est transmis par l'interface et les deux entrées serveur ; défaut de l'interface française : `fr`. `coerceNumber` existant peut rester un adaptateur pour nombres sûrs, mais les champs monétaires normalisés ne passent pas par un arrondi JavaScript. Réutiliser le décodage JSON exact du catalogue côté Java.

- [x] Tests RED puis GREEN sur `12,50`, `1 234,50` et espaces insécables en FR ; `1,234.50` en EN ; format contradictoire, texte invalide, NaN/infinis et décimales au-delà de 2^53. Le zéro explicite reste zéro ; les champs facultatifs vides restent identifiables comme absents.
- [x] Garder la normalisation locale indépendante des accès réseau ; Java conserve BigDecimal et Supabase transmet la chaîne canonique acceptée par PostgreSQL. Valider les groupements et ne pas supprimer une virgule arbitrairement.
- [x] Les erreurs de normalisation sont collectées par ligne/champ dans les deux backends avant insertion ; ne pas transformer les erreurs en zéro ou en erreur500. Préserver les règles de signe des entités autres qu'articles.
- [x] Ajouter le choix FR/EN à l'import existant et transmettre le format ; ne pas réécrire le wizard complet ni les droits du catalogue, qui relèvent du Task2b.
- [x] Exécuter les tests Vitest des helpers et tests Java unitaires sans démarrage Spring/DB ; reporter résultats et diff avant le sous-lot2b.

### Task 2b: Import catalogue sûr et aperçu métier

**Files:** V168__inventory_catalog_import.sql et jumelle `20261130020000_inventory_catalog_import.sql`; `DataImportController.java`, fonction Edge `import-data`, `InventoryController.ACTIONS`; `src/lib/import-templates.ts`; nouveaux helpers/tests et `InventoryItemsImportDialog.tsx`.

**Interfaces:** RPC `inventory_import(_action text, _data jsonb DEFAULT '{}') RETURNS jsonb`, actions `preview`, `apply`. Aperçu : `{batch_id,expected_tenant_id,mode:'create'|'update',number_format:'fr'|'en',rows,default_sales_currency?}`. Application : `{batch_id,expected_tenant_id}` utilise les lignes stockées de l'aperçu. `expected_tenant_id` ne choisit jamais la société : il doit correspondre au contexte validé du serveur, sinon refus. Résultat `{batch_id,mode,total,valid,errors:[{row,field,message}],rows:[...]}` ; application retourne `{batch_id,inserted,updated,replayed,errors}`. Même contrat depuis Java et Supabase. Référence externe ou code requis en mise à jour ; code fourni facultatif en création. Une mise à jour partielle n'exige pas le nom ; les cellules vides ne suppriment pas les données. Les codes de catégorie/unité sont des colonnes explicites, distinctes des libellés historiques.

- [x] Réutiliser les formats exacts validés au Task2a ; reproduire perte de `unit`, doublon au rejeu et stock initial interdit avant correction.
- [x] Aligner modèle et colonnes réelles, accepter type/unité/catégorie par identifiant ou code stable, refuser référence inconnue. Retirer la promesse de stock initial direct ; expliquer le parcours d'ouverture contrôlée.
- [x] Prévisualiser et revalider côté serveur avant écriture ; enregistrer lot et empreinte pour rejeu idempotent, portée par société, taille maximum 500 lignes/lot. Présenter clairement transaction/lot et rejets par ligne/colonne. Réutiliser `inventory_catalog` pour les gardes de création/modification.
- [x] Livrer dialogue CSV accessible depuis Stocks avec mapping, format, création/mise à jour, aperçu et résultats ; prendre en charge XLSX via le lecteur de classeur déjà disponible si possible, sinon ajouter un lecteur local sûr sans CDN/runtime externe. Exposer le même parcours depuis Administration pour `items`.
- [x] Exécuter tests frontend/import et IT Java/Supabase-contract, puis fournir rapport/diff.

### Task 3: Articles et prix reliés aux pièces Achats/Ventes

**Files:** V169__item_document_prices.sql et jumelle `20261130030000_item_document_prices.sql`; contrôleurs Achats/Ventes ; `invoice-lines.ts`, `CommercialLinesEditor.tsx`, `DocumentLinesEditor.tsx`, hooks/pages de pièces concernés ; nouveaux tests.

**Interfaces:** RPC `resolve_item_price(_item_id uuid,_side text,_supplier_id uuid DEFAULT NULL,_currency text DEFAULT NULL,_date date DEFAULT CURRENT_DATE,_quantity numeric DEFAULT 1) RETURNS jsonb`. Résultat `{matched,amount,currency,unit,source,supplier_item_id,reason}` ; aucun zéro de repli. `amount` reste une chaîne décimale canonique pour conserver le prix exact jusqu’à la pièce ; les sérialisations des champs de prix ne passent pas par `Number`. Un zéro explicitement confirmé avec devise reste un tarif valable, contrairement à une ancienne valeur sans devise. Routes d'action des modules Achats/Ventes avec droits de leur module ; pas d'obligation d'ouvrir tout Stocks pour sélectionner un article dans une vente autorisée.

- [x] Test en échec : `toSalesLines` conserve `item_id`, choix article applique prix valide et unité, devise/date incompatibles signalées, correction manuelle préservée et article gardé en modification/conversion.
- [x] Relier le catalogue paginé par société aux deux éditeurs ; compléter les contextes fournisseur/date/devise/quantité. Séparer ligne libre, stocké, non stocké et service. Préserver les articles historiques devenus inactifs sans les proposer sur nouvelles lignes.
- [x] Conserver dans les lignes unité/prix/devise/provenance retenus et les références source ; ne pas recalculer une pièce validée après changement de catalogue. Une suggestion remplacée exige un choix explicite, sans écraser un prix manuel silencieusement.
- [x] Prouver depuis le formulaire devis → commande → livraison que l'article reste lié et que le stock est mouvementé une seule fois ; service/non-stock sans mouvement indu, CMP inchangé par prix catalogue.
- [x] Exécuter les tests ciblés et IT du contrat puis fournir rapport/diff.

### Task 4: Réapprovisionnement par dépôt et couverture continue

**Files:** V170__replenishment_scope.sql et jumelle `20261130040000_replenishment_scope.sql`; `ProcurementController.java`, `use-replenishment.ts`, `Replenishment.tsx`, tests.

**Interfaces:** projection commune `stock_projection_by_warehouse_view` avec `tenant_id,item_id,warehouse_id,on_hand,available_on_hand,on_order,reserved,projected`, ligne NULL pour non affecté ; conserver la vue globale pour compatibilité. `on_hand` conserve le physique détenu ; `available_on_hand` exclut les dépôts inactifs et le parc confié. Ajouter `warehouses.purpose` (`stock` par défaut, `equipment_custody` pour le parc du Task 5), indépendant de `kind` standard/transit. Les propositions/DA/commandes propagent `warehouse_id` et `required_date` lorsqu'identifiables ; quantités sans destination restent non affectées. Le moteur de choix d'un dépôt de livraison ne propose pas un parc confié.

- [x] Reproduire dépôt A vide/B approvisionné, commandes/réservations d'un autre dépôt, transition `draft -> pending_approval -> approved`, double conversion et prix manquant/interdevises.
- [x] Faire calculer écran et génération sur la même portée ; conserver les réglages de couverture des DA/commandes, sans compter DA et commande deux fois. Ne pas inventer le dépôt du reliquat depuis les seules réceptions passées.
- [x] Propager dates/destination, MOQ/multiple/délai et signaler les retards. Pour un article, accepter une règle globale active ou des règles actives par dépôt ; refuser leur chevauchement côté serveur. Signaler les conflits historiques sans désactiver silencieusement des règles et refuser la génération ambiguë jusqu’à résolution explicite. Génération/conversion sous verrous transactionnels et protection de rejeu.
- [x] Retirer comparaison brute interdevises et repli 0 XOF ; une proposition incomplète affiche le manque et refuse sa conversion tant qu'il n'est pas résolu. Réutiliser les prix du Task 3.
- [x] Un article `manufactured` seul ne génère pas une demande d'achat automatique ; signaler le besoin à traiter par la future Production ou par choix explicite d'un mode `mixed`. Ne pas simuler une fabrication avec un achat automatique.
- [x] Préserver les photographies de prix et la transaction `save_document_draft` du Task 3 en propageant destination/date sur PR/PO. Corriger le mineur reporté : les anciennes routes Java PR/PO acceptent `lines: null` comme liste vide ; AP exige toujours au moins une ligne. Vérifier cette compatibilité et la conservation des gardes.
- [x] Épuiser les pages et contextualiser caches. Exécuter IT concurrence/périmètre et tests écran puis fournir rapport/diff.

### Task 5: Registre des équipements et journal de garde

**Files:** V171__equipment_custody.sql et jumelle `20261130050000_equipment_custody.sql`; contrôleur/route RPC, nouveaux hooks/composants/documents et IT.

**Interfaces:** RPC `inventory_equipment(_action text,_data jsonb DEFAULT '{}') RETURNS jsonb`, actions `read`, `save`, `handover`, `reassign`, `return`, `inspect`. Identité interne obligatoire, série fabricant facultative, article/modèle facultatif, actif existant facultatif ; registre et événements séparés, une garde principale ouverte au maximum. Journal avec dates/auteur/détenteur personne ou service/lieu/état/motif/accessoires/échéance.

- [x] Tests en échec : double remise, lecteur/autre société, restitution endommagée, rejeu d'événement et conservation historique.
- [x] Implémenter identité et garde, états techniques et disponibilité distincts ; matériel attribué indisponible pour redistribution mais pas automatiquement inutilisable pour production. Conserver `asset_code` via lien éventuel, sans créer d'actif ou acquisition automatiquement.
- [x] Définir explicitement le lien au physique : équipement déjà immobilisé/parc administratif ne déduit pas un stock ; pour exemplaires liés au stock, utiliser un transfert traçable vers un dépôt de parc exclu de redistribution, avec protection contre double comptage et retrait concurrent. Ne pas transformer la remise en perte de stock/charge ou en acquisition d'actif implicite. Refuser un rattachement ambigu nécessitant une reclassification comptable non prise en charge.
- [x] Livrer registre, détail, remise/réaffectation/restitution/contrôle et bon imprimable, avec droits serveur et état tenant réinitialisé. Maintenance complète et signature électronique restent hors périmètre.
- [x] Exécuter les IT et tests d'interface/documents, puis fournir rapport/diff.

### Task 6: Catalogue UI, détails, CRUD explicite et actions groupées

**Files:** `use-inventory-catalog.ts`, composants ciblés de catalogue ; `InventoryMasterData.tsx`, `InventorySettings.tsx`, `InventoryTransactions.tsx`, `SalesMasterData.tsx`; tests frontend/Playwright.

**Interfaces:** consommer les RPC Tasks 1–5 par adaptateurs Java/Supabase et clés tenant ; données complètes avant agrégation/export. Réutiliser `DocumentDrawer`, `Table.mobileColumns`, `BulkBar`, filtres/pagination et composants de formulaire existants.

- [x] Tests en échec : clic article/dépôt/ajustement ouvre consultation sans mutation, modification explicite ; focus restauré, case sélection sans ouverture, lecteur et module désactivé, état effacé au changement de société.
- [x] Paramètres : séries, unités et catégories administrables. Fiche article : code automatique readonly en création normale, catégorie/unité sélectionnées, héritage visible et champs utiles ; type, approvisionnement et usages distincts.
- [x] Panneaux article/dépôt/mouvement avec détail complet, liens autorisés et états chargement/échec/absent ; motifs non tronqués dans le détail. Un mouvement validé n'est pas supprimable/modifiable en CRUD brut.
- [x] Actions groupées catalogue avec aperçu, portée et droits ; export filtré complet distinct de sélection, état partiel, aucune mutation silencieuse sur des lignes masquées. Rebrancher le catalogue des ventes sur la lecture tenant/paginée.
- [x] Cartes mobiles, contrôles tactiles, panneaux pleine largeur, barres accessibles ; tester 320/390/768/1440 px, clavier/zoom et libellés longs.
- [x] Corriger le mineur du Task 5 : un refus définitif de stock (par exemple dépôt en inventaire) ne doit pas forcer la ressaisie du formulaire si l’état/version du matériel n’a pas changé. Préserver la recharge et la nouvelle confirmation pour un vrai conflit de version ainsi que le rejeu immuable des résultats réseau incertains.
- [x] Exécuter tests, typage/lint ciblés et fournir rapport/diff.

### Task 7a: Exactitude des aperçus commerciaux

**Files:** `invoice-lines.ts`, éditeurs communs de lignes, adaptateurs de réédition concernés et tests ciblés.

- [x] Corriger l’écart confirmé de l’aperçu commercial pour `90071992547409.91 × 1` (affiché/calculé `90071992547409.9` alors que le prix transmis et conservé est exact). Utiliser la preuve `output/stocks-catalogue-implementation/price-preview-observation.json`, couvrir les arrondis usuels et les prix à quatre décimales, puis comparer avec le calcul serveur. Réutiliser le canal de quantité texte du correctif Task 4 dans les autres éditeurs communs concernés : une réédition sans changement ne doit pas altérer une quantité décimale historique via `Number`.
- [x] Préserver les contrats numériques existants lorsque leur capacité suffit ; réserver les représentations exactes aux endroits qui doivent les afficher/transmettre sans perte. Pas de changement des règles de devise ou d’arrondi sans preuve du contrat serveur.
- [x] Fournir tests RED/GREEN, typage et rapport pour une revue ciblée avant le contrôle d’accès.

### Task 7b: Frontière de lecture Sales en Supabase

**Files:** nouvelle migration corrective et jumelle si nécessaires, tests PostgreSQL avec rôle applicatif et lecteurs intermodules réellement affectés.

- [x] Trier l’écart préexistant d’autorisation des SELECT Sales directs en Supabase, documenté par la revue Task 4 (V12/V161). Vérifier avec un acteur de la même société sans rôle Sales ; corriger la frontière d’accès nécessaire sans élargir les droits des autres modules, ou consigner explicitement un blocage de livraison justifié. Ne pas assimiler la protection Java à celle de Supabase.
- [x] Rechercher une collision de numéro avant création ; ne pas réécrire les migrations déjà approuvées. Vérifier les usages intermodules concernés par le changement de politique et conserver les seuls agrégats autorisés.
- [x] Fournir la reproduction, les tests avec rôles réels et le rapport pour revue ciblée.

### Task 7c: Intégration, contrats et recette complète

**Files:** tests IT/Playwright, OpenAPI/client généré, schéma Supabase nécessaire, `SchemaMigrationIT`, index de migrations, README et fiche de livraison.

- [x] Exécuter suite frontend complète, typage, build, lint ciblé ; tests serveur catalogue/import/prix/réappro/garde et régression V166/V162 sur Testcontainers.
- [x] Générer OpenAPI et client, vérifier correspondance, jumelles, design system et i18n dans leur portée. Aucun avertissement ancien n'est masqué par une règle de lint désactivée.
- [x] Recette navigateur des parcours article/import/achat/vente/ajustement/réappro/équipement et quatre largeurs avec données fictives ; relire documents imprimés concernés. Distinguer mocks frontend de preuve backend.
- [ ] Relecture indépendante du diff complet du lot et correction des points importants ; pas de redéploiement automatique ni mutation du client.
- [ ] Réintégrer les seuls fichiers du lot dans l'arbre principal si leurs empreintes initiales sont inchangées, sinon résolution explicite à trois versions. Mettre à jour la conclusion, la portée réellement testée et les restes sans annoncer de mise en production.

### Task 7d: Réconcilier les métadonnées avec le travail Trésorerie concurrent

**Files:** les trois conflits `services/api/openapi/qerp-api.json`, `src/api/qerp-schema.ts`, `SchemaMigrationIT.java`, déclarations Supabase si nécessaires ; copie de validation des fichiers Trésorerie déjà présents dans l'arbre principal.

- [x] Conserver le baseline initial immuable. Relever les empreintes des fichiers source concurrents et de leurs ajouts (dont V176), sans modifier l'arbre principal. L'overlay de validation est distinct du travail du lot et ne doit pas être réécrit lors de l'intégration.
- [x] Réconcilier à trois versions l'inventaire de schéma : conserver V167–V172 du catalogue et les ajouts Trésorerie V176 ; ne retirer ni les ensembles d'objets explicites ni les assertions d'accès. Régénérer OpenAPI depuis le code combiné et le client correspondant en préservant les routes et schémas des deux côtés.
- [x] Valider le schéma et le contrat combinés, compiler et exécuter les tests Trésorerie affectés, puis vérifier les tests frontend après overlay de ces changements de production. Les preuves du lot acquises restent valables pour les fichiers inchangés.
- [x] Fournir un rapport et une proposition de résolution limitée aux trois conflits, avec les empreintes avant/après. Aucune copie source avant revue ciblée et revue globale. Pas de modification fonctionnelle du travail Trésorerie, pas de déploiement, pas de mutation Git.

### Task 8: Vague unique de correction de la revue globale

**Requirements:** `output/stocks-catalogue-implementation/whole-lot-review.md`, six constats Important et six Minor. Cette étape est la vague consolidée finale, suivie d'une seule contre-revue ciblée.

- [ ] Invalider les recherches de prix après édition, import et opérations groupées ou fournisseur ; une nouvelle sélection exploite sa réponse fraîche. Conserver les prix déjà acceptés sur les pièces et les choix manuels.
- [ ] Revalider sous verrou la quantité proposée avec le même calcul, la projection et les conditions fournisseur actuelles avant conversion ; refuser atomiquement une proposition obsolète et fournir un parcours explicite de rafraîchissement.
- [ ] Lier les lectures/écritures du catalogue à la société affichée par assertion du tenant authentifié, avant accès ; verrouiller le profil pour les mutations, conserver les anciens appels compatibles et vérifier les deux transports.
- [ ] Vérifier complètement la première provenance tarifaire avec le résolveur ; distinguer un véritable snapshot conservé de document/ligne source et un remplacement négocié manuel. Ne pas fabriquer de preuve à partir des valeurs soumises.
- [ ] Compléter les opérations groupées prévues (prix, dépôt par défaut, seuils), avec aperçu exact des valeurs avant/après, montant/devise associés et droits serveur maintenus.
- [ ] Valider strictement minimum/multiple décimaux non négatifs et délai entier ; aucun texte invalide ou délai fractionnaire ne devient zéro ou n'est arrondi silencieusement. Préserver les quantités exactes.
- [ ] Traiter les six ajustements locaux de la revue : source du prix visible, devise réelle par défaut en création sans confirmer l'historique, précision d'unité comme aide sans troncature, liens de consultation autorisés, création rapide de référence avec conservation du formulaire et focus, recette clavier à 200 %.
- [ ] Corrections DB par migration additive jumelle après V176, numéro et timestamp libres vérifiés ; ne réécrire ni V167–V172 ni V176. Mettre à jour métadonnées et inventaires combinés, en conservant la réconciliation concurrente.
- [ ] Reproductions ciblées avant/après, puis vérifications proportionnées des modifications ; rapport unique, gel, une contre-revue des constats et de la vague, puis intégration contrôlée par empreintes. Aucun déploiement, redémarrage réel, changement Git ou modification fonctionnelle Trésorerie.

## Autorisation et méthode

Le propriétaire a demandé explicitement de conclure et d'implémenter ; exécuter le plan sans nouvelle question de continuation. Les changements du lot sont réversibles et développés sur copie isolée. La création d'un worktree Git vierge ne reprendrait pas les centaines de changements de base indispensables : utiliser la copie avec empreintes et diffs de tâche, sans commits qui embarqueraient les travaux des autres sessions. Les décisions courantes sont consignées dans le registre `output/stocks-catalogue-implementation/progress.md`.
