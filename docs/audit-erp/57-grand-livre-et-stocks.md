# 57. Grand livre + Stocks (22/12/2026)

Troisième couple de la règle « GL + un module auxiliaire », après GL + Trésorerie (#91 à #105), GL + Clients (audit 54,
#107) et GL + Fournisseurs (audit 55, #110). Choix du propriétaire laissé à Claude le 22/12 : Stocks (décision A1 du gel
GL : Trésorerie et Stocks activés ; chaque mouvement passe au grand livre en inventaire permanent).

Références : SAP (MB5L « liste des valeurs de stock : soldes », qui compare valeur de stock et comptes de stock pour la
période courante et la précédente seulement ; OBYC BSX / GBB), Sage 300 (I/C Valuation Report rapproché du G/L en fin
de période ; I/C → G/L integration), Sage X3 (comptes de stock et de variation par famille).

## 1. Constats vérifiés

Données de production lues le 22/12/2026 (lecture seule, ou transaction annulée).

| # | Point | Preuve | État |
|---|---|---|---|
| 1 | Stock / compte 311 en inventaire permanent | Société E2E : valeur des articles 1 699 500 = solde 311 1 699 500 ; tutoriel GL : 100 000 = 100 000 | Concordant |
| 2 | Mouvements sans écriture | E2E : 88 sur 148, tous des transferts entre dépôts de même nature (pas d'écriture par conception, V132) | Conforme |
| 3 | Concordance STK en inventaire intermittent | ROXGOLD (intermittent, 1 000 000 en stock, aucune écriture de stock) : `gl_subledger_reconciliation` renvoie STK « warning », écart 1 000 000, aujourd'hui comme au 30/11. Le compte de stock ne bouge qu'à l'inventaire : l'écart est attendu, pas une anomalie | À corriger |
| 4 | Concordance STK à une date passée | Le côté auxiliaire est la valeur **du jour** (`items.quantity_on_hand × average_cost`), le côté grand livre est le solde **à la date** (`entry_date <= _as_of`). Le cockpit de clôture mensuelle (V364, étape 6) appelle la fonction à la fin de la période et compte chaque « warning » : faux écart à chaque clôture dès que le stock a bougé depuis | À corriger |
| 5 | Stock en transit (dépôts de consolidation / transit, compte 381) | La quantité des articles inclut ces dépôts, mais le grand livre n'additionne que le rôle INVENTORY ; aucun dépôt de ce type en production aujourd'hui | Latent, à corriger |
| 6 | Contre-passation depuis le grand livre d'une écriture de répartition des frais d'approche | `import_files.allocation_entry_id` (V129) absent de la liste de `journal_entry_document` (V425) : l'écriture DR 311 / CR 6031 peut être contre-passée seule, le coût moyen augmenté reste dans le stock | À corriger |
| 7 | Écritures de mouvement de stock, transferts 381 ↔ 311 | Mouvements dans la liste V425 ; le reclassement d'un transfert est rattaché à ses mouvements (`inventory_transfer_pair`, V166) | Déjà protégées |
| 8 | Écart de coût de fabrication | `production_variance` crédite 311 sans lien vers une pièce (E2E : 2 écritures de 200, expliquent l'écart entre Σ mouvements 1 699 900 et 311) ; contre-passable depuis le grand livre | Signalé au module Production (fichier de coordination), hors de ce couple |
| 9 | Autres écritures non reconnues par la garde V425 | `production_wip_runs`, `eam_work_orders` / `eam_confirmations` (main-d'œuvre), `assets.source_*`, `asset_disposals.source_ar_journal_entry_id` | Signalé aux modules concernés |
| 10 | Écritures nées du grand livre lui-même (résultat de l'exercice, migration de plan, réévaluation des devises, liquidation de TVA) | La contre-passation directe de la liquidation de TVA est voulue et testée (`DeclarationTvaIT`) | Non modifié ; à trancher au cas par cas |
| 12 | État de la concordance calculé sur des montants non arrondis | E2E : valeur du stock 1 699 500,0004 contre 1 699 500 au grand livre → « warning » avec un écart affiché de 0,00 (tolérance 0), avant comme après V451 | À corriger |
| 13 | Société de test E2E : écarts fournisseurs (760 002) et trésorerie (1 008 400) | Données de parcours ; sans lien avec le stock | Noté, hors de ce couple |
| 11 | Écrans Stocks (`Inventory*.tsx`, 6 pages, 2 422 lignes) | Aucun texte traduit, absents du périmètre pilote i18n | À traduire |

## 2. Plan

1. **V451** (fonctions GL uniquement ; rien dans `on_stock_movement_je` ni dans le SQL Stocks partagé) :
   - ligne STK de `gl_subledger_reconciliation` : statut `info` (« non comparable ») en inventaire intermittent et à
     une date antérieure au jour, comme SAP MB5L et Sage 300, au lieu d'un faux écart ; grand livre = rôles INVENTORY
     **et** GOODS_IN_TRANSIT ; valeur limitée aux articles stockés (`item_type = 'stock'`) ;
   - écart de l'état arrondi au centime avant la tolérance (constat 12) ;
   - `journal_entry_document` reconnaît `import_files.allocation_entry_id` (« une répartition de frais d'approche
     (Approvisionnement) »).
   Le cockpit V364 ne compte que « warning » : `info` n'y crée pas d'écart. L'écran Contrôle du grand livre affiche
   `info` comme une information et ne le compte plus parmi les livres non concordants.
2. Tests : `GrandLivreStocksIT` (intermittent, date passée, transit, contre-passation refusée de la répartition) ;
   parcours sur site 141.
3. Traduction des six écrans Stocks (fr / en), en commençant par `InventoryControl`.
4. Aucun déploiement en production sans accord nommé du propriétaire (V451 seule, comme V450).

## 3. Résultats (22/12/2026)

- V451 essayée en production dans une transaction annulée : ROXGOLD STK « info » (intermittent) aujourd'hui et au
  30/11 ; E2E STK « pass » aujourd'hui (0,0004 arrondi), « info » à une date passée ; aucune autre ligne modifiée.
- `GrandLivreStocksIT` 1/1 (311 + 381, centime, date passée, intermittent), `DossiersImportFraisApprocheIT` 1/1
  (contre-passation de la répartition refusée), `SchemaMigrationIT` 7/7, `GrandLivreClientsIT` 3/3.
- Écran Contrôle du grand livre : « Non comparable », hors des livres non concordants ; Stocks → Contrôle traduit
  (fr / en) ; `gl-stocks.spec.ts` 3/3 ; `inventory-export`, `stocks-final-review`, `treasury-close` 35/35.
- Cockpit de clôture (V364, étape 6) : il ne compte que les lignes « warning » ; la ligne Stock « info » n'y
  figure donc plus comme écart, au mois précédent comme en inventaire intermittent (`GrandLivreStocksIT` 1/1).
- Les six écrans Stocks sont traduits (fr / en) dans l'espace de noms `inventory` : Contrôle, Paramètres, Tableau
  de bord, Données de base, Transactions, Rapports. Les libellés français sont inchangés. Les valeurs rendues par
  la base (tranches d'âge, classes de mouvement) et les états comparés par `filterCloseHistory` restent des clés ;
  seul l'affichage et les fichiers exportés suivent la langue. Dates et nombres passent par `locale-format`
  (l'heure d'une clôture s'affiche sans les secondes).
- Les libellés de `stock-movements.ts` (types de mouvement, contrôles d'ajustement) sont traduits, avec le texte
  français en valeur de repli (`defaultValue`) : un écran qui ne charge pas l'espace `inventory` affiche le français,
  jamais une clé (40 tests navigateur Stocks, 56 tests unitaires).
- Les infobulles de droits (`inventory-roles`) sont traduites, français en valeur de repli (12 tests, dont un en
  anglais). Reste en français seul : `inventoryCloseBasisLabel`, qui ne sert qu'au document imprimé. `InventoryCloseDetailDialog` et `InventoryCycleAnalysisCard` sont traduits (41 et 10 tests navigateur) ; les documents imprimés (`inventory-print.ts`) restent en français comme les autres pièces.
- Libellés français volontairement corrigés : « Erreur backend » devient « Erreur du serveur » ; les messages de
  clôture nomment le droit `inventory.close` (et non un rôle) et la « société » (et non le « tenant »). Aucun
  parcours ni test ne lisait les anciens textes (recherche dans `tests/`, `src/`, `services/`).
- Contrôles du 22/12 après le dernier écran : `tsc` sans erreur, `i18n:check` (161 fichiers pilotes), premier écran
  275,7 Ko (plafond 278,3), 148 tests unitaires Stocks / i18n / navigation, 45 tests navigateur (`gl-stocks`,
  `inventory-export`, `inventory-export-cancel`, `stocks-final-review`, `final-commerce-design`).
- Sur site (pile isolée à V451, API Java, base neuve) : `tests/e2e/sur-site/141-grand-livre-stocks.spec.ts` après les
  parcours 00 et 10, 4 réussis et 1 ignoré : la concordance répond par l'API, la ligne Stock est « info » à une date
  passée et sans faux écart aujourd'hui ; l'écran affiche « Non comparable », sans appel à Supabase. La
  contre-passation refusée d'une répartition de frais d'approche reste prouvée par `DossiersImportFraisApprocheIT`.
