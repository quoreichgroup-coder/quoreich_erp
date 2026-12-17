# 45 — Stocks : emplacements, traçabilité et codification (audit avant développement)

Audit du 17/12/2026, demandé par le propriétaire avant toute implémentation : vérifier que les règles de
gestion de stock sont celles des ERP de référence, et définir une **codification claire** des pièces, des
articles, des équipements et des emplacements, condition d'une structuration propre des **postes techniques
(FL, *functional locations*)** de la maintenance.

**Sources.** L'existant est vérifié dans le schéma réel (base jetable reconstruite de `module/stocks-recette`,
V326) et dans le code. Les références (SAP S/4HANA, Sage X3, Odoo) proviennent de la documentation publique
des éditeurs, **non revérifiée en ligne pour cet audit** : les points qui conditionnent une décision sont
signalés « à confirmer ». Rien n'est implémenté par ce document.

## 1. Synthèse

- Les règles **de base** sont conformes : stock tenu uniquement par les pièces, stock par dépôt sans négatif,
  transferts appariés, valorisation CMP / FIFO par couches, inventaire permanent ou intermittent, inventaire à
  l'aveugle avec contrôle par un tiers, clôture mensuelle figée, réapprovisionnement min / max.
- Il manque les fonctions que tout ERP industriel ou de distribution considère comme standard : **emplacements
  dans le dépôt**, **lots / numéros de série / péremption**, **unités de conversion**, **réservations
  fermes**, **règles de rangement et de prélèvement**.
- La **codification n'est pas unifiée** : six mécanismes de numérotation coexistent, dont deux défauts
  sérieux (numéros d'achat issus d'une séquence commune à toutes les sociétés, numéro de réception fabriqué par
  le navigateur). Le code d'un **poste technique** est libre et sans lien avec son parent : la hiérarchie des
  FL ne peut pas être lue dans le code.
- Recommandation : traiter d'abord **la codification** (registre unique des séries + masques de structure),
  puis **les emplacements**, puis **lots / séries**, puis **unités**. Les nomenclatures de production restent
  au module Production (PR #49, confié à Codex) ; elles réutiliseront la codification des articles.

## 2. Existant vérifié

| Domaine | Ce qui existe (V326) | État |
|---|---|---|
| Mouvements | `stock_movements` (type, quantité, dépôt, coût, pièce d'origine `reference_type` / `reference_id`, motif) ; écriture directe interdite (V53) | ✅ |
| Stock par dépôt | `item_locations` (article × dépôt, quantité), sortie refusée au-delà du stock du dépôt (V166) | ✅ |
| **Emplacement dans le dépôt** | Colonne texte `item_locations.bin_location`, **une seule par article et dépôt**, absente des mouvements, **utilisée par aucun écran** | 🔴 |
| Dépôts | `warehouses` (code unique, type standard / consolidation / transit, usage, pays) ; pas de hiérarchie (site → dépôt → zone) | 🟡 |
| Lots, séries, péremption | Aucun | ⚪ |
| Unités | `inventory_units` (code, libellé, précision) ; **une unité par article, aucune conversion** | 🟡 |
| Réservations | Calculées (commandes confirmées non livrées, `stock_projection_view`) ; aucune réservation ferme par dépôt / lot | 🟡 |
| Valorisation | CMP et FIFO, couches avec date, origine et dépôt (`stock_valuation_layers`) | ✅ |
| Inventaire | Campagnes à l'aveugle, recomptage, contrôle par un tiers, gel du dépôt, cycle ABC (V91–V100) | ✅ |
| Articles | `items.code` unique par société ; séries `inventory_item_series` (préfixe, largeur, prochain numéro) rattachées aux catégories → `ART-000001` | 🟡 pas de structure (famille, segments) |
| Équipements (parc) | `inventory_equipment.code` unique, **saisi librement** (aucune série), n° de série fabricant, article d'origine | 🔴 |
| Postes techniques (FL) | `eam_functional_locations` : code libre (40 car., `A-Z0-9._/-`), unique sans casse, `parent_id` ; **aucun lien code ↔ parent, aucun niveau, aucun masque** | 🔴 |
| Nomenclature d'équipement | `eam_equipment_bom` (équipement → articles, quantité) | 🟢 maintenance seulement |
| Nomenclature de production | Hors périmètre Stock (module Production, PR #49) | — |

### Numérotation des pièces : six mécanismes

| Mécanisme | Pièces concernées | Constat |
|---|---|---|
| `ar_numbering_series` + `next_document_number` (compteurs par période, en transaction, sans trou) | factures, avoirs, encaissements, retours, ajustements, dossiers d'import, demandes de prix, avis et ordres de maintenance (`AVM-` / `OTM-`) | ✅ modèle à généraliser ; la table porte un nom « clients » alors qu'elle sert à tout |
| `sales_numbering_series` | devis, commandes, livraisons | ✅ mais table séparée |
| `inventory_item_series` | articles | ✅ mais sans période ni segments |
| Numérotation des campagnes, des salariés, des dossiers d'import, pièces comptables | chacune sa fonction | 🟡 cohérentes une à une, pas entre elles |
| **Séquences PostgreSQL `pr_number_seq` / `po_number_seq`** | demandes et commandes d'achat (`PR-00001`, `PO-00001`) | 🔴 séquence **commune à toutes les sociétés** : trous chez chacune, pas d'année, non paramétrable |
| **Numéro construit dans le navigateur** (`ProcurementTransactions.tsx:486`) | réceptions (`GR-2026-534766` = 6 derniers chiffres de l'horloge) | 🔴 ni continu, ni garanti unique, falsifiable par le client |
| Aucun numéro | bons de transfert (paire de mouvements reliée par un identifiant technique) | 🔴 pas de pièce imprimable ni de référence citée |

Le principe comptable OHADA de pièces justificatives numérotées de façon chronologique et continue vaut au
moins pour les pièces qui produisent une écriture : réceptions (GRNI, stock permanent), ajustements,
transferts entre types de dépôt (compte 38).

## 3. Comparaison avec les ERP de référence

| Fonction | SAP S/4HANA | Sage X3 | Odoo | QERP |
|---|---|---|---|---|
| Structure physique | Division → magasin → (EWM) type de magasin → section → **emplacement** | Site → dépôt → **types d'emplacement** → emplacements (format défini par type) | Entrepôt → **arborescence d'emplacements** (`WH/Stock/Allée A/Étagère 1`) | Société → dépôt ; emplacement = texte non utilisé |
| Format du code d'emplacement | Coordonnées structurées (allée-travée-niveau), modèle de génération | **Format d'emplacement** par type (segments, longueurs) | Nom libre, chemin complet calculé | — |
| Rangement / prélèvement | Stratégies de rangement et de prélèvement (FIFO, FEFO, emplacement fixe) | Règles de rangement et de sortie, emplacement par défaut de l'article | *Putaway rules*, stratégie de retrait FIFO / LIFO / FEFO | — |
| Lots | Gestion par lot (classification, date de péremption, DLUO) | Lot / sous-lot, péremption, statut qualité (A / Q / R) | Suivi par lot, dates d'expiration | — |
| Numéros de série | Profil de n° de série par article (obligatoire à la réception, à la livraison…) | Gestion série (entrée / sortie / globale) | Suivi par n° de série unique | Équipement : n° fabricant seul |
| Statut qualité du stock | Libre / contrôle qualité / bloqué | A (accepté) / Q (contrôle) / R (rejeté) | Via emplacements de contrôle | — |
| Unités | Unité de base + **unités alternatives** avec facteurs | Unités stock / achat / vente avec coefficients | Catégories d'unités et facteurs | Une unité par article |
| Réservations | Réservations, affectation au lot | Allocation globale ou détaillée (lot, emplacement) | Réservation à la confirmation | Calculées seulement |
| Codification des articles | Plages de numéros **internes ou externes** par type d'article | Compteurs + catégories d'articles (préfixe, codification structurée possible) | Référence interne libre, séquences possibles | Séries par catégorie (préfixe + largeur) |
| Numérotation des pièces | **Plages de numéros par type de pièce et exercice** | **Compteurs** à segments (constante, site, année, séquence), remise à zéro paramétrable | Séquences par type, préfixe avec année | Six mécanismes (§2) |
| Codification des postes techniques | **Indicateur de structure** : masque d'édition (ex. `XXXX-XX-XXX`) + niveaux de hiérarchie ; le parent est **déduit du code** | Parc / emplacements de maintenance (à confirmer) | Équipements et emplacements (module Maintenance, hiérarchie limitée) | Code libre, parent sans lien avec le code |
| Codification des équipements | Plage de numéros **par catégorie d'équipement** | Compteur par famille (à confirmer) | Référence libre | Code libre |

Ce que retiennent les trois références, et que QERP doit reprendre :

1. **Un registre unique des numérotations** : chaque type de pièce ou d'objet a son compteur, paramétrable par
   société (format, segments, remise à zéro), attribué par la base en transaction.
2. **Un masque de structure** pour les codes hiérarchiques (emplacements, postes techniques) : le code porte la
   hiérarchie, la base vérifie qu'un enfant commence par le code de son parent.
3. **L'emplacement est une donnée du mouvement**, pas une étiquette de l'article : sans cela, ni le
   prélèvement, ni l'inventaire par emplacement, ni le rangement ne sont possibles.

## 4. Écarts classés

| Réf. | Écart | Priorité | Pourquoi |
|---|---|---|---|
| ST-20 | Numéro de réception construit par le navigateur | **P0** | Pièce comptable (GRNI, stock) sans numéro fiable ; collision possible |
| ST-21 | Numéros d'achat (`PR-`, `PO-`) sur séquence commune aux sociétés | **P0** | Trous par société, rupture du principe de numérotation continue, contraire à l'isolation des sociétés |
| ST-22 | Bons de transfert sans numéro | P1 | Pas de pièce imprimable ni de référence pour le transporteur / le compte 38 |
| ST-23 | Registre de numérotation éclaté (6 mécanismes) | P1 | Paramétrage incohérent, impossible à expliquer au client |
| ST-24 | Code des postes techniques sans structure ni lien au parent | **P1 (préalable FL)** | Hiérarchie illisible, doublons de sens, recherche par préfixe impossible |
| ST-25 | Code des équipements libre, sans série | P1 | Doublons, pas de règle commune entre sites |
| ST-26 | Emplacements dans le dépôt absents (colonne inutilisée) | P1 | Prélèvement, rangement, inventaire par emplacement impossibles |
| ST-27 | Lots, numéros de série, péremption | P1 / P2 selon secteur | Traçabilité réglementaire (pharmacie, agroalimentaire), pièces de rechange sérialisées pour la maintenance |
| ST-28 | Unités de conversion | P1 | Achat en carton / stock à l'unité : saisie fausse ou double article |
| ST-29 | Statut qualité du stock (libre / contrôle / bloqué) | P2 | Réception sous contrôle, quarantaine |
| ST-30 | Réservations fermes | P2 | Allocation par lot / emplacement |
| ST-31 | Hiérarchie site → dépôt | P2 | Multi-sites d'une même société |
| ST-32 | Structure des codes articles (famille + séquence) | P2 | Déjà possible par série par catégorie ; segments à ajouter seulement si demandé |

## 5. Proposition de codification (à valider)

Tout est **paramétrable par société** et **désactivable**, conformément à la règle du propriétaire ; les
valeurs ci-dessous ne sont que les formats proposés par défaut.

### 5.1 Registre unique des numérotations

Une table de séries par **type d'objet** (`numbering_series` : type, préfixe, format à jetons, remise à zéro
jamais / annuelle / mensuelle, prochain numéro, actif) et une seule fonction d'attribution, en transaction, sans
trou. Jetons : `{PREFIXE}`, `{AAAA}`, `{AA}`, `{MM}`, `{DEPOT}`, `{SITE}`, `{SEQn}`. Les tables existantes
(`ar_numbering_series`, `sales_numbering_series`, `inventory_item_series`) migrent vers elle ; **les numéros
déjà attribués ne changent jamais**.

| Objet | Format par défaut proposé | Remise à zéro |
|---|---|---|
| Demande d'achat | `DA-{AAAA}-{SEQ5}` | annuelle |
| Commande fournisseur | `BC-{AAAA}-{SEQ5}` | annuelle |
| Réception | `BR-{AAAA}-{SEQ5}` | annuelle |
| Retour fournisseur | `RTF-{AAAA}-{SEQ4}` (existant) | annuelle |
| Bon de transfert | `BT-{AAAA}-{SEQ5}` | annuelle |
| Ajustement de stock | `AJ-{AAAA}-{SEQ5}` | annuelle |
| Campagne d'inventaire | existant, repris tel quel | annuelle |
| Article | `ART-{SEQ6}` ou préfixe de la catégorie | jamais |
| Équipement | `EQ-{SEQ6}` ou préfixe de la classe d'équipement | jamais |
| Avis / ordre de maintenance | `AVM-` / `OTM-{AAAA}-{SEQ4}` (existant) | annuelle |

Point à trancher : les préfixes actuels des achats (`PR-` / `PO-` / `GR-`) sont anglais ; la proposition les
francise (`DA` / `BC` / `BR`) pour les nouvelles pièces seulement.

### 5.2 Masques de structure (emplacements et postes techniques)

Un **masque** par société et par objet décrit les niveaux : nom, longueur, caractères admis, séparateur.
La base vérifie qu'un code respecte le masque et qu'**un enfant commence par le code de son parent** ; le
parent peut alors être proposé automatiquement à partir du code.

Exemple de masque de **poste technique** (4 niveaux) :

| Niveau | Nom | Longueur | Exemple |
|---|---|---|---|
| 1 | Site | 4 | `OUA1` |
| 2 | Zone / atelier | 3 | `OUA1-USN` |
| 3 | Ligne / système | 3 | `OUA1-USN-L01` |
| 4 | Poste / fonction | 3 | `OUA1-USN-L01-P03` |

Exemple de masque d'**emplacement** (dans un dépôt) : `{DEPOT}-{ALLÉE 2}-{TRAVÉE 2}-{NIVEAU 1}` →
`D01-A03-12-2`. L'équipement garde son propre code (`EQ-000123`) : il est **installé** sur un poste technique
(`eam_installations` existe déjà), il ne prend pas le code du poste.

Reprise : les codes de postes techniques existants qui ne respectent pas le masque sont **signalés**, jamais
renommés automatiquement ; un renommage passe par un écran avec motif et historique.

### 5.3 Emplacements dans le dépôt

Table `warehouse_bins` (dépôt, code au masque, type : réception / stockage / préparation / quarantaine,
capacité facultative, actif) ; **emplacement sur chaque mouvement** et stock par article × dépôt × emplacement
(× lot plus tard). Un dépôt sans emplacements continue de fonctionner comme aujourd'hui (paramètre par dépôt
« géré par emplacement »). Emplacement par défaut de l'article et emplacement de réception du dépôt. Les
stratégies de rangement et de prélèvement viennent après.

## 6. Décisions demandées au propriétaire

1. **Ordre des lots** : codification (5.1 + 5.2) → emplacements → lots et séries → unités. D'accord ?
2. **Préfixes des pièces d'achat** : franciser (`DA` / `BC` / `BR`) pour les nouvelles pièces, ou garder
   `PR` / `PO` / `GR` ?
3. **Masque des postes techniques** : nombre de niveaux et longueurs (l'exemple Site 4 / Zone 3 / Ligne 3 /
   Poste 3 vous convient-il comme valeur par défaut ?).
4. **Lots et numéros de série** : dans le MVP (pièces de rechange sérialisées pour la maintenance) ou après ?
5. **Unités de conversion** : dans le MVP ?

## 7. Lots proposés (après décision)

| Lot | Contenu | Prérequis |
|---|---|---|
| CODIF-1 | Registre des numérotations ; réceptions, demandes, commandes, transferts, ajustements numérotés par la base (ST-20 à ST-23) | aucun |
| CODIF-2 | Masques de structure ; postes techniques et équipements (ST-24, ST-25) ; écran de contrôle des codes existants | CODIF-1 |
| STK-EMP | Emplacements dans le dépôt sur les mouvements, réception / transfert / inventaire par emplacement (ST-26) | CODIF-2 (masque) |
| STK-LOT | Lots, numéros de série, péremption, statut qualité (ST-27, ST-29) | STK-EMP |
| STK-UOM | Unités de conversion (ST-28) | aucun |

Chaque lot suit la méthode habituelle : migration jumelle Flyway / Supabase, tests d'intégration PostgreSQL,
parcours nuage et sur site, aucune règle codée en dur.
