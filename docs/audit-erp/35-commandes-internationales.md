# 35 — Commandes internationales : séparer, guider, saisir moins

Demande du propriétaire (4 décembre 2026) : les commandes internationales sont mélangées aux commandes locales. Il faut rendre le processus clair et simple à utiliser, avec des écrans, des paramètres et le moins de saisie possible. Il faut aussi s'inspirer de ce qui se fait ailleurs, et l'affichage doit s'adapter à la taille de l'écran.

## 1. Constat (code au commit b2f24e3)

| # | Constat | Où |
|---|---|---|
| C1 | Une commande à l'étranger est une commande ordinaire. Aucun champ ne dit « locale » ou « import ». Seules la devise et l'Incoterm la distinguent, et la liste « Commandes fournisseurs » les mélange sans filtre. | `purchase_orders` (pas de type), `ProcurementTransactions.tsx`, onglet `po` |
| C2 | Le dossier d'import vit dans un autre onglet. Il faut le créer à part et ressaisir le fournisseur, le transitaire, l'Incoterm, le mode de transport, le connaissement, le pays de dédouanement, la catégorie TEC et l'ETA. Le raccourci « Ou depuis une commande » existe, mais il est discret. | `ImportFiles.tsx` l. 98-120 |
| C3 | Rien ne lie la commande au dossier dans l'écran de la commande. On ne voit pas de quel dossier elle fait partie, ni où en est l'expédition. | `ProcurementTransactions.tsx` |
| C4 | Les paramètres de l'import (format du numéro, codes de transport, dépôts par défaut, règles de frais, connecteur de suivi) et le stock en consolidation sont affichés **en haut de l'onglet Transactions**. Le standard des modules met les paramètres dans Paramètres et les états dans Rapports. | `ImportFiles.tsx` l. 94-95, `ImportProcess.tsx` |
| C5 | Le détail d'un dossier est une longue page unique : commandes, frais estimés et réels, droits, transferts, suivi, répartition, pièces jointes. On ne sait pas quelle est l'étape suivante. | `ImportFileDetail`, `ImportFileProcess` |
| C6 | La fiche fournisseur porte déjà le pays, la devise, l'Incoterm et le délai. Elle ne sert qu'à proposer la devise et l'Incoterm de la commande, pas à savoir s'il s'agit d'un achat à l'étranger. | `suppliers.country`, `default_incoterm` |
| C7 | La réception d'une commande importée passe par la réception ordinaire. Le bouton « réceptionner tout le dossier » (`receive_import_file`) n'existe que dans le détail du dossier. | V135 |

Ce qui marche déjà et sera gardé :
- devises et cours BCEAO ;
- frais d'approche estimés puis réels, repris de la facture du transitaire ;
- estimation douanière UEMOA ;
- compte 381 en transit ;
- transferts consolidation → transit → destination ;
- suivi d'expédition au format DCSA ;
- réception de tout le dossier ;
- rapport de coût de revient.

Le problème vient de la présentation et du parcours, pas des calculs.

## 2. Ce qui se fait ailleurs

| Logiciel | Distinction locale / import | Dossier d'import | Saisie évitée |
|---|---|---|---|
| SAP S/4HANA | Type de pièce d'achat (NB standard, types propres pour l'import) et données de commerce extérieur sur la commande (Incoterm, pays, nomenclature douanière). | Frais de livraison par conditions sur la commande (fret, douane), facturés par le transitaire. Le suivi de l'import est dans GTS. | Données reprises de la fiche fournisseur et des infos-achats ; conditions par défaut. |
| Sage X3 | Type de commande paramétrable. Les sociétés d'Afrique de l'Ouest ajoutent un « dossier d'import » (add-on courant). | Structure de coûts d'approche par article ou famille, frais réels repris des factures annexes. | Fiche fournisseur (devise, Incoterm, pays, transporteur) et frais d'approche calculés. |
| Sage 300 | Pas de type. Les frais additionnels sont sur la réception. L'add-on « Import Declarations » gère l'import. | Coûts additionnels répartis à la réception ou par facture. | Fournisseur par défaut, répartition automatique. |
| Odoo | Pas de type de commande. Le module « Coûts au débarquement » sert à l'import. | Coût au débarquement créé depuis la facture du transitaire, réparti sur les réceptions. | Frais créés depuis la facture, méthode de répartition par produit. |

Ce qu'on en retient :
- La nature (locale ou import) est **déduite** d'un fait déjà connu (fournisseur étranger, devise étrangère), puis portée par la commande. Elle n'est pas ressaisie.
- L'import se suit dans **un seul objet**, le dossier d'import, avec ses étapes.
- Les frais viennent des factures et des règles, pas de saisies répétées.

## 3. Proposition

1. **Nature de la commande** (`purchase_orders.supply_type` : `local` | `import`). Elle est proposée automatiquement :
   - `import` si le pays du fournisseur diffère de celui de la société, ou si la devise du fournisseur est étrangère ;
   - modifiable tant que la commande est en brouillon ;
   - règle désactivable par société (`import_settings.auto_detect_import`).
2. **Deux vues dans Transactions** :
   - « Commandes locales » et « Commandes import », chacune avec ses colonnes. La vue import montre la devise, l'Incoterm, le dossier, l'ETA et l'état d'expédition.
   - Le compteur et les filtres restent par vue.
   - Les autres pièces (demandes, réceptions, retours) gardent leurs onglets.
3. **Dossier créé avec la commande import** :
   - à l'approbation (ou au clic « Ouvrir le dossier »), le dossier est créé ou complété depuis la commande : fournisseur, Incoterm, devise, transitaire par défaut, transport par défaut du fournisseur, pays et ETA = date prévue ;
   - paramètre `import_settings.auto_create_file` : à l'approbation, ou manuel ;
   - les commandes suivantes du même fournisseur peuvent rejoindre un dossier ouvert.
4. **Détail du dossier en étapes**, avec une frise : Commandé → Expédié → Arrivé → Dédouané → Réceptionné → Coûts répartis → Clôturé.
   - Chaque étape montre seulement ses champs et son action suivante (« Saisir le connaissement », « Réceptionner tout le dossier », « Répartir les frais »).
   - Les étapes passent toutes seules quand le suivi ou la réception le permettent (déjà le cas pour le statut, V131).
5. **Paramètres de l'import dans Paramètres** : nouvel onglet « Achats internationaux » (numérotation, transport, dépôts, règles de frais, transitaire par défaut, connecteur de suivi, détection automatique). Le stock en consolidation passe dans Rapports. L'onglet Transactions ne garde que les pièces.
6. **Moins de saisie** :
   - transitaire et mode de transport par défaut sur la fiche fournisseur (nouveaux champs) ;
   - catégorie TEC proposée depuis l'article ou sa catégorie ;
   - frais estimés par les règles (déjà en place, V132), appliquées à la création du dossier ;
   - frais réels repris de la facture du transitaire (déjà en place, V135).
7. **Affichage** :
   - en dessous de 640 px, les listes deviennent des cartes et la frise devient verticale ;
   - boutons de 44 px ;
   - recette à 320, 390, 768 et 1440 px.

Migration : V188 ou suivante, à réserver auprès des autres sessions. Toute commande existante liée à un dossier est classée `import`, les autres `local`.

## 4. Recette prévue

- Tests d'intégration : détection automatique (pays, devise, désactivée), dossier créé à l'approbation, isolation des sociétés.
- Parcours nuage et sur site : commande import de bout en bout (commande → dossier auto → suivi → réception du dossier → facture du transitaire → répartition → coût de revient) ; commande locale inchangée.
- Responsive à 320, 390, 768 et 1440 px. Impression du dossier.

## 5. Décisions du propriétaire (4 décembre 2026)

- D1 : à l'approbation d'une commande import, le dossier d'import est **créé automatiquement**. Un paramètre par société permet de revenir au manuel.
- D2 : un achat est « import » dès que le pays du fournisseur diffère de celui de la société, y compris dans la zone UEMOA. Un paramètre par société permet de traiter la zone UEMOA comme locale.

## 6. Réalisé (4 décembre 2026, V188)

- `purchase_orders.supply_type` (`local` | `import`, obligatoire). La base la propose à la création (`po_supply_type`) : pays du fournisseur ≠ `import_settings.home_country`, UEMOA comprise sauf `uemoa_as_local` ; sans pays connu, une devise étrangère suffit. Tant que la nature n'est pas choisie, un brouillon qui change de fournisseur ou de devise est recalculé ; un choix explicite est gardé ; vide = retour à l'automatique. Existant : commandes déjà rattachées à un dossier = `import`, les autres `local`.
- Paramètres par société (`import_settings`) : `home_country`, `auto_detect_import` (oui), `uemoa_as_local` (non), `auto_create_file` (oui). Écran : Paramètres des achats → onglet « Achats internationaux » (`?tab=international`), qui regroupe aussi la numérotation, les dépôts, le connecteur de suivi et les règles de frais, retirés de l'onglet Transactions. Le stock en consolidation passe dans Rapports.
- Fiche fournisseur : `default_forwarder_id`, `default_transport_mode`.
- À l'approbation d'une commande import, `trg_auto_import_file_on_po_approval` ouvre le dossier (`open_import_file_for_po`) avec fournisseur, transitaire et transport par défaut, Incoterm de la commande sinon du fournisseur, pays d'origine, pays de la société, ETA = livraison prévue. Les frais estimés suivent les règles de la société. « Ouvrir le dossier » depuis une commande reprend les mêmes valeurs.
- Commandes : vues « Toutes / Locales / Import » mémorisées sur le poste ; la vue Import ajoute devise et Incoterm, dossier et état, arrivée prévue. Formulaire : « Nature de la commande » (Automatique, Locale, Import).
- Dossiers d'import : l'ouverture depuis une commande passe en premier ; le dossier sans commande est replié et prérempli depuis la fiche fournisseur et le pays de la société (« BF » et TEC 10 % codés en dur retirés).
- API Java : colonnes ajoutées aux listes autorisées (fournisseur, paramètres d'import), liste des commandes avec leur dossier.
- V204 (revue de qerp-68) : V187 avait remplacé l'enveloppe `company_module_guard` de `install_purchase_order_templates` ; le corps passe dans `qerp_module_internal` et l'enveloppe publique vérifie de nouveau le module Admin. V204 corrige aussi V188 : `default_po_supply_type()` tournait sous l'utilisateur et appelait `po_supply_type`, qui lui est retirée, donc toute création de commande par l'écran était refusée (42501). Le déclencheur est maintenant SECURITY DEFINER. Correctif appliqué à chaud sur la base locale `qerp` le 4 décembre ; `CommandesImportIT` crée désormais une commande avec `qerp_api` sous RLS. Même défaut pour « Ouvrir le dossier » : `create_import_file_from_po` (SECURITY INVOKER) appelait `open_import_file_for_po`, retirée aux utilisateurs ; V204 remet ses insertions en ligne, la RLS (`procurement.import`) vérifie toujours le droit, et le test l'appelle en tant qu'utilisateur.
- Tests : `CommandesImportIT`, `CompanySetupIT`, `SchemaMigrationIT`, `IsolationSocietesIT` ; parcours sur site 20, 103, 106 verts (API de la branche, base locale) ; responsive Achats 66/66 ; Vitest pages et composants 332/332. Parcours nuage non rejoués : V188 et V204 ne sont pas déployées sur le nuage.

- Frise des étapes dans le détail du dossier (Ouvert → En transit → Arrivé → Dédouané → Frais répartis → Clos, `src/lib/import-steps.ts`) : étape en cours marquée (`aria-current`), action suivante écrite en clair, verticale sur téléphone ; elle suit le statut que le suivi et la répartition font avancer, elle ne décide rien.
- Liste des dossiers en cartes sous 640 px (tableau à partir de 640 px).
- Tests : `import-steps.test.ts` (4), impressions et responsive Achats 80/80, parcours sur site 103 (frise vérifiée).

Numérotation : la garde et les correctifs de V188 étaient d'abord numérotés V189. Ils sont passés en V204 le 8 décembre 2026, parce que V200 à V203 (Immobilisations) avaient été appliquées à la base locale entre-temps et que Flyway refuse une migration de numéro inférieur à la dernière appliquée. V189 n'avait été appliquée nulle part.

## 7. Catégorie TEC par article (8 décembre 2026, V205)

- `inventory_categories.customs_tec` et `items.customs_tec` (0 à 100, vide = non classé) ; l'article remplace sa catégorie (`item_customs_tec`). Classement par `set_customs_tec` (droit `procurement.settings`, société de l'appelant, module Achats), écran Paramètres → Achats internationaux → « Classement douanier des articles ».
- À l'ouverture du dossier (approbation ou bouton), la catégorie est reprise si toutes les lignes de la commande ont la même. Sinon elle reste vide : le dossier montre la valeur par catégorie (`import_file_tec_suggestion`) et propose la plus forte, sans l'appliquer d'office.
- Le pays de dédouanement et la catégorie TEC se modifient dans le détail du dossier (aucun champ ne le permettait après l'ouverture). Sans l'un des deux, les droits ne sont plus estimés : l'écran supposait « BF » et 0 %, donc des droits trop bas.
- Limite : un dossier n'a qu'une catégorie ; avec des articles de catégories différentes, l'estimation est approchée et l'écran le dit. Un calcul par ligne reste à décider.
- Tests : `CommandesImportIT` (héritage, reprise, mélange, refus sans droit), `customs-tec.test.ts` (4), impressions et responsive 80/80, parcours sur site 20 et 103 sur une copie de la base locale où Flyway a appliqué V204 et V205 après V203. Parcours nuage non rejoués : V186 à V188, V204 et V205 n'y sont pas déployées.
