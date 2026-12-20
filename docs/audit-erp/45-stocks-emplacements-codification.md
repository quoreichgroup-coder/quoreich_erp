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
| ST-20 | Numéro de réception construit par le navigateur | **P0** | Livré par V370 (numéro attribué par la base) |
| ST-21 | Numéros d'achat (`PR-`, `PO-`) sur séquence commune aux sociétés | **P0** | Livré par V370 (série par société dans le registre) |
| ST-22 | Bons de transfert sans numéro | P1 | Pas de pièce imprimable ni de référence pour le transporteur / le compte 38 |
| ST-23 | Registre de numérotation éclaté (6 mécanismes) | P1 | Paramétrage incohérent, impossible à expliquer au client |
| ST-24 | Code des postes techniques sans structure ni lien au parent | **P1 (préalable FL)** | Hiérarchie illisible, doublons de sens, recherche par préfixe impossible |
| ST-25 | Code des équipements libre, sans série | P1 | Doublons, pas de règle commune entre sites |
| ST-26 | Emplacements dans le dépôt absents (colonne inutilisée) | P1 | Prélèvement, rangement, inventaire par emplacement impossibles — **livré** (V342, V347, V371) |
| ST-27 | Lots, numéros de série, péremption | P1 / P2 selon secteur | Traçabilité réglementaire (pharmacie, agroalimentaire), pièces de rechange sérialisées pour la maintenance |
| ST-28 | Unités de conversion | P1 | Achat en carton / stock à l'unité : saisie fausse ou double article |
| ST-29 | Statut qualité du stock (libre / contrôle / bloqué) | P2 | Réception sous contrôle, quarantaine |
| ST-30 | Réservations fermes | P2 | Livré par V349 (contrôle de disponibilité, réservations manuelles) |
| ST-31 | Hiérarchie site → dépôt | P2 | Multi-sites d'une même société — **livré** (V372) |
| ST-32 | Structure des codes articles (famille + séquence) | P2 | ✅ V374 : format à segments de la série (`{PREFIX}`, `{CAT}`, `{SEQn}`), compteur par catégorie |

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

## 6 bis. Recherche SAP (17/12/2026) et recommandations

Recherche menée à la demande du propriétaire sur la documentation SAP (SAP Help, SAP Learning, articles de la
base de connaissances SAP, communauté SAP). Une partie de l'aide SAP citée date des versions 4.6C à ECC 6 ; les
principes sont restés les mêmes en S/4HANA, mais les noms d'écrans peuvent différer.

### Numérotation (décisions 1 et 2)

- **Pièces comptables** : une plage de numéros par type de pièce et par société, **par exercice** ou valable
  pour tous les exercices (année « 9999 ») ; au changement d'exercice la numérotation repart du bas de
  l'intervalle. [Aide SAP — validité de l'intervalle](https://help.sap.com/saphelp_46c/helpdata/en/96/8b3d5e43ce11d189ee0000e81ddfac/content.htm)
- **Pièces de stock** (documents article) : identifiées par **numéro + exercice** ; plages par groupe
  d'opérations (réceptions, sorties et transferts, inventaire), pas par type de mouvement.
  [SAP Learning — documents article](https://learning.sap.com/courses/cross-functional-customizing-in-sap-s-4hana-materials-management/adjusting-settings-for-material-and-accounting-documents)
- **Articles** : une plage **interne** (attribuée par le système, numérique) et une plage **externe** (saisie,
  alphanumérique possible) par type d'article. [Communauté SAP — plages d'articles](https://community.sap.com/t5/enterprise-resource-planning-blog-posts-by-members/material-number-ranges-mmnr/ba-p/13415700)
- **Équipements** : plage interne et externe **par catégorie d'équipement** ; SAP recommande l'attribution
  interne. [Aide SAP — numérotation des équipements](https://help.sap.com/saphelp_46c/helpdata/en/72/69ec6eb435d1118b3f0060b03ca329/content.htm)
- SAP ne met **pas de préfixe en lettres** : le type de pièce et la plage portent le sens (par exemple les
  commandes dans une plage dédiée).

**Recommandation.** Registre unique (5.1) avec, comme SAP, une série par type de pièce, par société, annuelle
ou permanente, attribuée par la base sans trou, et pour les articles et équipements le choix **interne
(automatique) ou externe (saisi, contrôlé par un format)** par catégorie. Préfixes lisibles **conservés et
paramétrables** (les utilisateurs francophones lisent `BC-2026-00012` plus facilement qu'un numéro nu) ; par
défaut, les préfixes français pour les nouvelles pièces, les numéros déjà émis inchangés.

### Postes techniques (décision 3)

- La codification est pilotée par un **indicateur de structure** : un **masque d'édition** (au plus 40
  caractères ; N = chiffre, A = lettre, X = les deux ; séparateurs `-` `.` `/` `_` `=` `+` `;` `:`) et des
  **niveaux de hiérarchie** qui disent où chaque niveau se termine dans le code. Le poste supérieur est
  **déduit du code**. Une société peut avoir **plusieurs** indicateurs de structure.
  [Aide SAP — indicateur de structure](https://help.sap.com/saphelp_46C/helpdata/EN/01/d543a54ab311d189740000e8322d00/content.htm),
  [SAP Learning — structurer les postes techniques](https://learning.sap.com/courses/managing-technical-objects-in-sap-s-4hana-asset-management/structuring-functional-locations)
- **Le masque ne peut plus être modifié** dès qu'un poste technique l'utilise.
- Retour d'expérience SAP : prévoir le masque complet jusqu'au dernier niveau pour pouvoir étendre la
  hiérarchie sans casser la cohérence des codes.
  [Communauté SAP — leçons sur la hiérarchie des postes techniques](https://blogs.sap.com/2021/09/19/lessons-learned-from-eam-enterprise-structure-and-master-data-functional-location-hierarchy/)

**Recommandation.** Reprendre ce modèle tel quel : **plusieurs structures par société** (par exemple une par
type de site), chacune avec son masque N / A / X et ses niveaux nommés ; masque **figé dès le premier usage** ;
parent proposé à partir du code. L'exemple Site 4 / Zone 3 / Ligne 3 / Poste 3 devient une **proposition à
l'écran**, pas une valeur imposée.

### Emplacements (ordre des lots)

- En entrepôt SAP (EWM), un emplacement appartient à un **type de magasin** (et à une section). Son nom est
  défini par un **modèle** (N chiffre, A lettre, C constante) et une **structure** qui découpe les parties
  variables (allée, pile, niveau, subdivision, profondeur) ; les emplacements sont **générés en masse** à
  partir du modèle (valeur de début, de fin, pas) ; le nom est unique dans l'entrepôt.
  [SAP Learning — création des emplacements](https://learning.sap.com/courses/basic-customizing-in-sap-s-4hana-ewm/creating-storage-bins),
  [Aide SAP — emplacement](https://help.sap.com/doc/9f3cbf53d25ab64ce10000000a174cb4/3.6/en-US/fa8abd534f22b44ce10000000a174cb4.html)
- Le stock porte aussi un **type de stock** : libre, en contrôle qualité, bloqué ; passer de l'un à l'autre
  est un mouvement à part entière.

**Recommandation.** Emplacements avec **modèle de code et génération en masse** (allée 01 à 20, niveau 1 à 4…),
emplacement porté par chaque mouvement, et le **type de stock** (libre / contrôle / bloqué) ajouté avec les
lots.

### Lots et numéros de série (décision 4)

- Lot : activé **article par article** ; le **niveau de lot** dit où le numéro est unique (dépôt, article,
  société), le niveau le plus courant étant l'article ; changement de niveau irréversible vers le haut.
  Date de péremption (DLC / DLUO) calculée à la réception à partir de la durée de conservation de l'article,
  sélection des lots par date de péremption à la sortie.
  [Aide SAP — numérotation des lots](https://help.sap.com/saphelp_470/helpdata/en/25/2838bf4f7811d18a150000e816ae6e/content.htm),
  [Aide SAP — péremption](https://help.sap.com/saphelp_erp60_sp/helpdata/en/c7/63bd534f22b44ce10000000a174cb4/content.htm)
- Numéro de série : un **profil de n° de série** par article ; pour chaque opération (commande, mouvements de
  stock, livraison, retour) la saisie est **facultative, obligatoire ou automatique** ; un article sérialisé
  peut devenir **équipement** (le n° de série + l'article identifient l'équipement en maintenance).
  [Aide SAP — profil de numéro de série](https://help.sap.com/saphelp_46C/helpdata/EN/3c/abc171413911d1893d0000e8323c4f/content.htm),
  [SAP Learning — numéros de série en maintenance](https://learning.sap.com/courses/managing-technical-objects-in-sap-s-4hana-asset-management/working-with-serial-numbers)

**Recommandation.** **Dans le MVP**, pour deux raisons propres à QERP : la maintenance (pièces de rechange
sérialisées qui deviennent des équipements installés sur un poste technique) et l'international (lots et
péremption à la réception des marchandises importées). Périmètre : suivi par article (aucun / lot / série),
lot unique par article, péremption facultative, profil de série avec saisie obligatoire ou facultative par
opération ; la sélection automatique FEFO vient ensuite.

### Unités de conversion (décision 5)

- Le stock est **toujours tenu dans l'unité de base** ; toute autre unité est une **unité alternative** avec un
  facteur (numérateur / dénominateur) ; l'**unité de commande** de l'article est proposée à l'achat ; un
  changement de facteur ne modifie ni les articles déjà créés ni les commandes passées.
  [Aide SAP — unités de mesure](https://help.sap.com/saphelp_me60/helpdata/en/a0/7cbd534f22b44ce10000000a174cb4/content.htm),
  [Aide SAP — saisie des unités alternatives](https://help.sap.com/saphelp_46c/helpdata/en/c6/8b3756987e11d194f600a0c930e0da/content.htm)

**Recommandation.** **Dans le MVP** : peu de code (facteurs par article, conversion à la saisie, stock
inchangé en unité de base), bénéfice immédiat pour les achats en carton ou en sac. Le facteur est **figé sur
chaque ligne** au moment de la saisie, comme SAP.

### Synthèse des réponses proposées

| Décision | Réponse recommandée |
|---|---|
| 1. Ordre | CODIF-1 (registre) → CODIF-2 (masques, postes techniques, équipements) → STK-EMP (emplacements) → STK-LOT (lots, séries, types de stock) ; STK-UOM (unités) en parallèle, sans dépendance |
| 2. Préfixes | Paramétrables ; français par défaut pour les nouvelles pièces ; numéros émis inchangés |
| 3. Masque des postes techniques | Modèle SAP : plusieurs structures par société, masque N/A/X + niveaux nommés, figé dès le premier usage |
| 4. Lots et séries | Dans le MVP, périmètre ci-dessus (FEFO automatique ensuite) |
| 5. Unités | Dans le MVP |

### Décision du propriétaire (17/12/2026)

SAP retenu comme référence : les cinq réponses de la synthèse ci-dessus sont **adoptées**. Migrations réservées :
V340–V349 (jumeaux Supabase à partir de 20261219100000).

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

## 8. Conception du lot CODIF-1 (17/12/2026)

**Constat complémentaire.** Le registre existe déjà de fait : `ar_numbering_series` (série par société et type de
pièce : préfixe, format `PREFIX-YYYY-####`, remise à zéro) + `document_counters` (compteur par période, verrouillé
en transaction) + `next_document_number`. Treize types de pièces de sept modules l'utilisent (factures, avoirs
clients et fournisseurs, retours clients et fournisseurs, demandes de prix, acomptes clients et fournisseurs,
notes de frais et avances, contrats et avances sur salaire, avis et ordres de maintenance). Deux défauts le
cantonnent au module Comptes clients :

- la règle d'appartenance des tables (`company_resource_module`) le classe en **AR** à cause du préfixe `ar_` :
  une société sans le module Comptes clients ne lit ni ne paramètre la numérotation de ses ordres de maintenance,
  de ses notes de frais ou de ses retours fournisseurs ; l'écriture exige le droit `ar.settings` ;
- chaque fonction crée sa série « à la volée » avec son propre format par défaut, et le message d'erreur renvoie
  aux « paramètres AR → Numérotation ».

**Conception retenue (modèle SAP : une plage par type de pièce, paramétrée au même endroit).** On garde les
tables et la fonction (aucun numéro déjà émis ne change) et on les rend transverses :

1. **Catalogue des types de pièces** `numbering_document_types` (référence globale, lecture seule) : code, module
   propriétaire, libellé, préfixe, format et remise à zéro par défaut. Il reprend les types existants et ajoute
   `stock_transfer` (`BT-YYYY-#####`) et `stock_adjustment` (`AJ-YYYY-#####`).
2. **Registre transverse** : `ar_numbering_series` passe en Administration (politiques régénérées), lecture par
   tout membre de la société, écriture avec un nouveau droit **`numbering.settings`** (administrateur par défaut ;
   `ar.settings` reste accepté pour ne rien retirer) ; une série ne peut cibler qu'un type du catalogue.
3. **Création à la première utilisation** depuis le catalogue dans `next_document_number` (les créations
   « à la volée » dispersées deviennent inutiles mais restent compatibles) ; remise à zéro **mensuelle** ajoutée ;
   message d'erreur neutre.
4. **Pièces de stock numérotées par la base** : `stock_movements.document_number` ; un transfert reçoit **un seul**
   numéro pour ses deux lignes ; un ajustement reçoit le sien. Les mouvements antérieurs restent sans numéro
   (jamais renumérotés).
5. **Écran unique** Paramètres → « Numérotation des pièces » : tous les types, groupés par module, aperçu du
   prochain numéro ; API Java `/api/v1/numbering/series` pour le sur site.

Hors CODIF-1 : réceptions, demandes, commandes d'achat et lots de reprise `REPF` (après fusion de la PR #53,
voir `QERP-audits/FRONTIERES-MODULES.md`), masques de structure (CODIF-2).

### État du lot CODIF-1 (17/12/2026) — livré sur `module/stocks-recette`, non déployé

| Élément | Livré | Preuve |
|---|---|---|
| V340 + jumeau Supabase `20261219100000` : catalogue `numbering_document_types` (18 types), registre rangé en Administration, droit `numbering.settings`, création à la première utilisation, remise à zéro mensuelle, garde-fou année / mois dans le format, vue `numbering_registry` | ✅ | `NumerotationTransverseIT` 3/3, `SchemaMigrationIT` 7/7, `IsolationSocietesIT` 4/4, `StocksSecurisationIT` 5/5, `AuthorizationsApiIT` 6/6 (catalogue 176) |
| Numéro des bons de transfert (`BT-AAAA-#####`, un numéro pour les deux lignes) et des ajustements (`AJ-AAAA-#####`) | ✅ | idem ; affichage et export dans Stocks → Transactions |
| API sur site `GET /api/v1/numbering/series`, `PUT /api/v1/numbering/series/{docType}` | ✅ | `NumberingApiIT` 1/1, `OpenApiContractIT` 4/4 |
| Écran Paramètres → Numérotation des pièces (FR / EN, fichier entièrement traduit) | ✅ | tests unitaires `numbering.test.ts`, `i18n:check`, parcours sur site `tests/e2e/sur-site/120-numerotation-des-pieces.spec.ts` 3/3 |

**Rôles et séparation des tâches.** Comme dans SAP, la maintenance des plages de numéros est un acte de paramétrage :
`numbering.settings` est donné au seul administrateur par défaut, attribuable à un rôle sur mesure depuis
« Rôles et autorisations » (groupe « Numérotation des pièces »), jamais aux rôles opérationnels. `ar.settings` reste
accepté pour ne rien retirer aux paramétreurs actuels. Le risque de manipulation est borné par la base : un numéro
émis ne change jamais, le compteur est sans trou et une remise à zéro sans année / mois dans le format est refusée.
Écart restant : les modifications de série ne sont pas encore historisées (SAP garde des documents de modification) ;
à ajouter si le propriétaire le souhaite.

**Restent hors CODIF-1** : bascule des réceptions, demandes, commandes d'achat et lots `REPF` (après fusion de la
PR #53), table `ap_numbering_series` (Paiement, Facture fournisseur, Avoir : à vérifier, ne semble numéroter aucune
pièce), séries des ventes `sales_numbering_series` (à rapprocher du registre), masques de structure (CODIF-2).

## 9. Conception du lot CODIF-2 (18/12/2026) — masques de structure et numérotation des équipements

Modèle SAP retenu (§6 bis) : **indicateur de structure** = masque d'édition + niveaux ; le poste supérieur est
déduit du code ; masque figé dès le premier usage ; plusieurs structures possibles par société.

1. **`code_structures`** (par société, type d'objet `functional_location` ; le type `warehouse_bin` viendra avec
   STK-EMP) : code, libellé, masque (40 caractères au plus ; `N` chiffre, `A` lettre, `X` lettre ou chiffre ;
   séparateurs `- . / _ = + ; :`), fins de niveau (positions croissantes, chacune suivie d'un séparateur ou en fin de
   masque) et noms des niveaux, structure par défaut (une par type), active. Écriture avec `numbering.settings`
   (même droit que la numérotation : c'est le paramétrage de la codification). Masque et niveaux **figés** dès qu'un
   poste technique utilise la structure (QG051).
2. **Postes techniques** : `eam_functional_locations.structure_id`. À la création, la structure par défaut s'applique
   si aucune n'est choisie. Avec une structure, la base vérifie que le code respecte le masque et se termine à une fin
   de niveau, puis **déduit le poste supérieur** (code tronqué au niveau précédent) : il doit exister et ne peut pas
   être choisi autrement ; un niveau 1 n'a pas de supérieur. Les postes existants (sans structure) ne sont ni
   contrôlés ni renommés ; l'écran les signale « hors structure ». L'enregistrement et l'import de postes passent
   par les mêmes règles.
3. **Équipements** : type `equipment` du registre (`EQ-######`, numérotation continue). Un code saisi reste accepté
   (attribution externe au sens SAP) ; sans code, la base donne le numéro suivant au lieu de `EQ-` + 32 caractères
   hexadécimaux. Le numéro est fixé avant la création, donc la réponse, l'instantané de l'événement et le transfert
   de garde portent le même code.
4. **Écrans** : Paramètres → Numérotation des pièces gagne « Structures de codification » (masque, niveaux, aperçu) ;
   Maintenance → Données de base : choix de la structure, aide au code et poste supérieur proposé.

### État du lot CODIF-2 (18/12/2026) — livré sur `module/stocks-recette`, non déployé

| Élément | Preuve |
|---|---|
| V341 + jumeau `20261219110000` : `code_structures`, contrôle du masque, poste supérieur déduit, gel du masque, structure par défaut, `eam_save_location` accepte `structure_id`, numéros d'équipement `EQ-######` | `StructuresDeCodificationIT` 3/3, `SchemaMigrationIT` 7/7, `IsolationSocietesIT` 4/4, `MaintenanceCorrectiveIT` 5/5, `InventoryEquipmentDatabaseIT` 8/8 |
| API `GET/POST/PUT /api/v1/numbering/structures` | `NumberingApiIT` 2/2, `OpenApiContractIT` 4/4 |
| Écrans : structures (Paramètres, fr / en), saisie guidée des postes techniques (Maintenance) | `code-structures.test.ts` 6/6, parcours sur site `121-structures-de-codification` (et 120) 4/4 |

Restent : type d'objet `warehouse_bin` (avec STK-EMP), écran listant les postes « hors structure » pour une reprise
contrôlée (renommage avec motif), numérotation des équipements par classe (une série par classe, comme SAP par
catégorie d'équipement) si le propriétaire le souhaite.

## 10. Audit et conception du lot STK-EMP (18/12/2026) — emplacements dans les dépôts

**Existant vérifié.** Le stock est tenu par dépôt (`item_locations`, `apply_stock_movement` de V166 : disponible
par dépôt, couches de valorisation par dépôt). Neuf fonctions écrivent des mouvements : `on_gr_completed`
(réception), `post_delivery` (livraison), `create_customer_return`, `create_supplier_return`,
`create_stock_adjustment`, `inventory_transfer_pair` (transferts, y compris transit d'import), `eam_move_parts`
(sorties et retours de pièces de maintenance), `post_inventory_count`, `inventory_campaign_control`. Aucune ne
connaît d'emplacement ; `item_locations.bin_location` est un texte que rien n'utilise.

**Référence SAP.** Deux niveaux distincts :
- *Gestion des stocks (IM)* : magasin (= dépôt QERP) ; l'article peut porter un **emplacement indicatif** par
  magasin (texte imprimé sur les bons), sans stock par emplacement.
- *Entrepôt (WM / EWM)* : stock **par emplacement** ; une entrée va dans une **zone de réception** puis est rangée
  (ordre de transfert) ; une sortie est prélevée selon une **stratégie de prélèvement** (FIFO, emplacement fixe…) ;
  activé **entrepôt par entrepôt**.

**Conception proposée (suit la décision « emplacement porté par chaque mouvement »).**
1. `warehouse_bins` : emplacements d'un dépôt, codés avec une structure de codification (type `warehouse_bin`,
   CODIF-2), générés en masse depuis le masque (allées 01 à 20, niveaux 1 à 4…), type réception / stockage /
   préparation / quarantaine, actifs.
2. `warehouses.bin_managed` : un dépôt est « géré par emplacement » ou non (par défaut non : rien ne change pour
   les dépôts actuels). Emplacement de réception par dépôt ; emplacement fixe facultatif par article et dépôt.
3. Stock par emplacement `item_bin_stock` et détail `stock_movement_bins` (un mouvement peut toucher plusieurs
   emplacements) tenus par la base pour les seuls dépôts gérés par emplacement ; invariant : somme des
   emplacements = stock du dépôt.
4. Transfert entre emplacements d'un même dépôt (rangement, réapprovisionnement de la zone de préparation) ;
   inventaire et campagnes par emplacement ; emplacement affiché et imprimé sur les bons.

**Règles métier à trancher par le propriétaire** (aucune n'est inventée ici) :
- **R1 — Entrée sans emplacement choisi** (réception d'achat, retour client, retour de pièces de maintenance) :
  (a) zone de réception du dépôt, puis rangement par transfert (SAP WM / EWM) ; (b) emplacement fixe de l'article
  s'il existe, sinon zone de réception.
- **R2 — Sortie sans emplacement choisi** (livraison, sortie de pièces de maintenance, retour fournisseur) :
  (a) prélèvement automatique : emplacement fixe de l'article, puis les autres dans l'ordre FIFO des entrées ;
  (b) l'utilisateur doit choisir l'emplacement, sinon la sortie est refusée.
- **R3 — Passage d'un dépôt existant en « géré par emplacement »** : tout son stock est placé dans
  l'emplacement de réception, à ranger ensuite (SAP : reprise initiale) ; ou passage refusé tant que le dépôt a du stock.

Recommandation : R1 (b), R2 (a), R3 première option — le comportement le plus proche de SAP sans bloquer les
saisies existantes.

**Décisions du propriétaire (18/12/2026)** : R1 (b) emplacement fixe de l'article, sinon zone de réception ;
R2 (a) prélèvement automatique, emplacement fixe d'abord puis FIFO des entrées ; R3 tout le stock existant va dans
l'emplacement de réception lors du passage en « géré par emplacement ».

### État du lot STK-EMP (18/12/2026) — livré sur `module/stocks-recette`, non déployé

| Élément | Preuve |
|---|---|
| V342 + jumeau `20261219120000` : emplacements, dépôt géré par emplacement, emplacement fixe, stock par emplacement (R1, R2, R3), transferts entre emplacements `TE-`, tables rattachées au module Stocks | `EmplacementsDepotsIT` 2/2, `CompanySetupIT` 17/17, `SchemaMigrationIT` 7/7 ; non-régression des 9 fonctions de mouvement (12 classes vertes) |
| API `/api/v1/inventory/bins`, `bin-stock`, `fixed-bins`, `bin-transfers` ; dépôts avec `bin_managed` / `receiving_bin_id` | `WarehouseBinsApiIT` 1/1, `OpenApiContractIT` 4/4 |
| Écran Stocks → Données de base → Emplacements (fr / en) | `warehouse-bins.test.ts` 3/3, parcours sur site `122-emplacements-des-depots` (avec 120 et 121) |

Restent : choix de l'emplacement sur les écrans de réception, de livraison et d'inventaire (aujourd'hui la base
applique R1 / R2), inventaire et campagnes par emplacement, impression de l'emplacement sur les bons, structures de
codification de type `warehouse_bin` dans l'écran de génération.

## 11. Consultation SAP après STK-EMP (19/12/2026) — écarts restants et lot suivant

Sources : aide SAP (WM / EWM, IM, LO-MD-SN, gestion des lots), SAP Learning, base de connaissances SAP. Une partie
de l'aide date d'ECC / EWM 9.x ; les principes sont stables en S/4HANA.

| Sujet | SAP | QERP après V342 | Écart |
|---|---|---|---|
| Rangement (entrée) | Stratégies par type de magasin : emplacement fixe, **ajout au stock existant** (puis emplacement vide suivant), emplacement vide suivant ; séquence de recherche des types de magasin. [Ajout au stock existant](https://help.sap.com/doc/9f3cbf53d25ab64ce10000000a174cb4/3.6/en-US/ac90c95360267214e10000000a174cb4.html), [règles de rangement EWM](https://learning.sap.com/courses/basic-customizing-in-sap-s-4hana-ewm/applying-putaway-rules) | R1 : emplacement fixe, sinon zone de réception, puis rangement manuel (`TE-`) | « Ajout au stock existant » et « emplacement vide suivant » absents (décision R1 du propriétaire ; à proposer comme option par dépôt) |
| Prélèvement (sortie) | FIFO, FIFO strict tous types de magasin, **quantités partielles d'abord**, **FEFO** (péremption la plus proche). [Stratégies de prélèvement EWM](https://learning.sap.com/courses/basic-customizing-in-sap-s-4hana-ewm/applying-the-stock-removal-strategies) | R2 : fixe puis FIFO des entrées par emplacement | FEFO dépend des lots (STK-LOT) ; « quantités partielles d'abord » absent |
| Inventaire | Inventaire **par emplacement** (tout le contenu d'un emplacement) ou **par article** ; comptage tournant par article avec indicateur et intervalle ; blocage de l'emplacement ou de l'article pendant le comptage. [Procédures d'inventaire EWM](https://learning.sap.com/courses/basic-customizing-in-sap-s-4hana-ewm/setting-up-the-procedures-for-physical-inventory), [comptage tournant](https://answers.sap.com/t5/supply-chain-management-blogs-by-sap/ewm-cycle-counting-physical-inventory-procedure/ba-p/13580869) | Campagnes par dépôt (à l'aveugle, dépôt gelé, cycle ABC) | Pas d'inventaire ni de gel **par emplacement** |
| Lots | Activés par article ; péremption saisie ou calculée à la réception ; **détermination des lots** à la sortie et à la livraison selon la péremption ; durée de vie résiduelle minimale exigée par le client. [Péremption](https://help.sap.com/saphelp_erp60_sp/helpdata/en/c7/63bd534f22b44ce10000000a174cb4/content.htm), [détermination des lots en livraison](https://help.sap.com/saphelp_erp60_sp/helpdata/en/55/feb753128eb44ce10000000a174cb4/content.htm) | Aucun | Lot STK-LOT |
| Numéros de série | Historique et statut par numéro ; **création automatique de l'équipement à la réception** selon le profil ; un numéro de série = un équipement. [Numéros de série en gestion des stocks](https://help.sap.com/saphelp_46C/helpdata/EN/dd/f8c814b3f911d1896e0000e8284931/content.htm), [création automatique à la réception](https://help.sap.com/saphelp_46c/helpdata/en/cb/144338556111d39ac80000e8a529f3/content.htm), [numéros de série en maintenance](https://learning.sap.com/courses/managing-technical-objects-in-sap-s-4hana-asset-management/working-with-serial-numbers) | Registre des équipements (Stocks) avec n° de série fabricant, sans lien avec les réceptions | Lot STK-LOT ; lien réception sérialisée → équipement (registre existant) |
| Types de stock | Libre, contrôle qualité, bloqué ; seul le libre se prélève ; passage de l'un à l'autre = mouvement ; réception en contrôle qualité selon le type de mouvement. [Types de stock](https://help.sap.com/doc/saphelp_470/4.7/en-US/12/085d9e470311d1894a0000e8323352/content.htm), [changements de statut](https://learning.sap.com/courses/experiencing-inbound-processes-in-sap-logistics-management/executing-posting-change-processes_ff7601f7-ad07-4098-986a-cb0ccd67052c) | Emplacement de type « quarantaine » seulement | Lot STK-LOT (statut de stock) |

**Proposition pour STK-LOT (suit SAP)** : suivi par article (aucun / lot / série) ; lot unique par article (niveau
« article » de SAP) ; péremption saisie à la réception ou calculée depuis la durée de vie de l'article ; prélèvement
FEFO pour les articles à lots, FIFO sinon ; durée de vie résiduelle minimale facultative par client ; numéro de série
saisi à la réception et à la sortie selon un profil (obligatoire / facultatif) ; option « créer l'équipement à la
réception » pour un article sérialisé ; trois types de stock (libre, contrôle qualité, bloqué) avec mouvement de
changement de statut ; inventaire par emplacement en option des campagnes.

### État de STK-LOT étape 1 — lots et péremption (19/12/2026), livré sur `module/stocks-recette`, non déployé

| Élément | Preuve |
|---|---|
| V343 + jumeau `20261219130000` : `items.tracking_mode` / `shelf_life_days` (fiche article), lots `stock_batches` (LOT- créé à l'entrée sans lot, péremption = date + durée de vie), stock par lot, sortie FEFO, `expired_batch_policy`, transfert qui garde ses lots | `LotsEtPeremptionIT` 2/2 ; non-régression des mouvements (emplacements, intégrité 24/24, équipements, isolation, articles non stockés, sécurité des stocks) |
| API `/api/v1/inventory/batches`, `batch-stock` | `WarehouseBinsApiIT` 2/2, `OpenApiContractIT` 4/4 |
| Écrans : fiche article (suivi, durée de vie), Stocks → Données de base → Lots, Paramètres Stock → lots périmés | parcours sur site `123-lots-et-peremption` (avec 120, 121, 122 : 6/6) |

Étapes suivantes de STK-LOT : numéros de série (profil, saisie à la réception et à la sortie, création de
l'équipement à la réception), types de stock (libre / contrôle qualité / bloqué), inventaire par emplacement ;
puis choix du lot sur les écrans de réception et de livraison, durée de vie résiduelle minimale par client.

### État de STK-LOT étapes 2 et 3 — numéros de série et types de stock (19/12/2026), livré sur `module/stocks-recette`, non déployé

| Élément | Preuve |
|---|---|
| V344 + V345 (jumeaux `20261219140000`, `20261219150000`) : article suivi « serial », un numéro par unité (SN- créé par la base ou indiqué dans `stock_movements.serial_numbers`), sortie des plus anciens ou des numéros indiqués, transfert qui déplace les mêmes numéros, retour d'un numéro sorti ; option « Équipement à la réception » : à l'entrée dans un dépôt parc, chaque numéro devient un équipement du registre V171 (hors parc, aucun : l'équipement réserverait le stock) ; code de l'équipement copié sur le numéro | `NumerosDeSerieIT` 2/2 |
| V346 (jumeau `20261219160000`) : types de stock libre / contrôle qualité / bloqué par article et dépôt (`item_stock_types`) ; réception d'achat en contrôle pour les articles « réception en contrôle qualité » ; seul le libre sort, sauf retour fournisseur (bloqué puis contrôle), rebut d'un stock restreint (`scrap_restricted_stock`, ajustement valorisé) et écart d'inventaire (part restreinte ramenée au stock compté) ; `change_stock_type` avec motif, numéro CS- et journal ; droit `inventory.stock_status` (admin, inventory_manager, inventory_controller ; catalogue 177) | `TypesDeStockIT` 1/1, `WarehouseBinsApiIT` 3/3 |
| Écrans : fiche article (suivi, équipement à la réception, réception en contrôle qualité), Stocks → Données de base → Numéros de série, Stocks → Transactions → Types de stock | parcours sur site 124 et 125 |

Limites assumées : le stock restreint n'est pas rattaché à un lot, un numéro de série ou un emplacement précis (SAP le
permet) ; la projection de réapprovisionnement compte encore le stock restreint comme disponible.

### État de STK-LOT étape 4 — inventaire par emplacement (19/12/2026), livré sur `module/stocks-recette`, non déployé

| Élément | Preuve |
|---|---|
| V347 (jumeau `20261219170000`) : dans une campagne d'inventaire d'un dépôt géré par emplacement, saisie d'un article emplacement par emplacement (`inventory_campaign_save_bin_counts`, droit `inventory.count`, mêmes règles que la saisie de campagne) ; le total devient la quantité comptée ; détail invisible des autres tant que la campagne n'est pas validée ou annulée (comptage à l'aveugle) ; à la validation (déclencheur différé en fin de transaction), stock des emplacements aligné sur le comptage, journal `inventory_campaign_bin_adjustments` ; détail non appliqué, et tracé, si un recomptage a changé le total | `InventaireParEmplacementIT` 1/1 ; campagnes non régressées (`StocksSecurisationIT` 5/5, `InventoryCatalogIT` 14/14, `ArticlesNonStockesIT`, `IsolationSocietesIT`) |
| Écran : bouton « Par emplacement » sur chaque ligne de la campagne d'un dépôt géré | parcours sur site `126-inventaire-par-emplacement` |

**STK-LOT est terminé** (étapes 1 à 4). Parcours sur site 120 à 126 : 9/9 le 19/12/2026. Restent hors lot :
choix du lot / numéro / emplacement sur les écrans de réception et de livraison, durée de vie résiduelle minimale par
client, rattachement du stock restreint à un lot ou un emplacement, conversions d'unités (STK-UOM).

### État de STK-UOM — unités alternatives (19/12/2026), livré sur `module/stocks-recette`, non déployé

| Élément | Preuve |
|---|---|
| V348 (jumeau `20261219180000`) : `item_units` (1 unité = numérateur / dénominateur unités de base, unité d'achat et de vente proposées, une seule de chaque par article), `item_units_save` (droit `inventory.manage_catalog`), `item_unit_to_base` (conversion exacte, refus `QG056` sinon), ajustement et transfert saisis dans une unité alternative (`create_stock_adjustment_in_unit`, `transfer_stock_in_unit` : coût ramené à l'unité de base, unité et quantité saisies figées sur le mouvement `entry_unit_id` / `entry_quantity`) | `UnitesAlternativesIT` 1/1 ; non-régression stocks 49/49 |
| Écrans : « Unités alternatives » dans la fiche article, « Unité de saisie » dans l'ajustement et le transfert | parcours sur site `128-unites-alternatives` ; 120 à 128 : 10/10 sur une copie des données réelles |

Pas fait par Stocks : saisie en unité alternative sur les lignes d'achat et de vente (tables d'Achats et de Ventes, PR #53
ouverte) — contrat dans `QERP-audits/FRONTIERES-MODULES.md` §9. Affichage de l'unité saisie dans la liste des mouvements,
comptage d'inventaire en unité alternative : non faits.

### État de ST-30 : réservations et contrôle de disponibilité (19/12/2026), livré sur `module/stocks-recette`, non déployé

**Référence SAP.** Une réservation (table RESB, transactions MB21 / MB22) retient une quantité d'un article dans un magasin
pour un besoin daté. Le contrôle de disponibilité (ATP) compare le besoin au stock libre moins ce qui est déjà réservé.
Les ordres d'entretien et de fabrication créent leurs réservations à la libération. La sortie (mouvement 261 / 201)
consomme la réservation. Sage X3 suit le même modèle : allocation globale ou détaillée, contrôle à la commande.

**Décision du propriétaire (19/12/2026).** Contrôle de disponibilité à la SAP, réglable par société (arrêté / avertir /
bloquer), sans bloquer les sorties. Réservations manuelles par le magasinier. Réservation par article et dépôt : le lot
(FEFO, V343) et l'emplacement (fixe puis FIFO, V345) restent choisis à la sortie.

**Livré (V349).**
- Besoins réservés = commandes clients confirmées non livrées + pièces des ordres de maintenance libérés + réservations
  manuelles ouvertes. Stock libre = en stock − contrôle qualité − bloqué (V346).
- `inventory_settings.availability_check` (`off` par défaut, `warn`, `block`), écran Stocks → Paramètres.
- Déclencheurs `trg_so_availability_check` (confirmation d'une commande client) et `trg_wo_availability_check`
  (libération d'un ordre de maintenance) ; contrôle aussi à la création d'une réservation manuelle.
  `warn` inscrit une ligne dans `stock_availability_warnings`. `block` refuse avec QG057.
- `stock_reservations` (numéro RES-AAAA-#####, série `reservation` du registre V340) : article stocké, dépôt, quantité,
  date de besoin, motif. Écriture par `stock_reservation(action, données)` seulement : `create` et `cancel` (motif
  obligatoire) avec le droit `inventory.reserve` (admin, inventory_manager, inventory_controller, inventory_clerk) ;
  `issue` = ajustement négatif ordinaire (droit `inventory.adjust`), la réservation passe à « soldée » quand tout est sorti.
- Le réapprovisionnement (`stock_planning_reservations`) compte le reste des réservations manuelles ouvertes.
- Écran Stocks → Transactions → « Réservations » (liste, nouvelle réservation, sortie, annulation, alertes).
- API `GET /api/v1/inventory/reservations`, `GET /api/v1/inventory/availability-warnings`, action `stock_reservation`.
- Tests : `ReservationsEtDisponibiliteIT` ; parcours sur site `130-reservations-de-stock`.

**Hors périmètre.** Réservation d'un lot ou d'un emplacement précis (refusée par le propriétaire). Les sorties de
maintenance continuent de consommer leurs lignes de matériel, pas une réservation manuelle. Production (PP, Codex) créera
ses besoins de la même façon quand ses ordres existeront : son contrôle se branchera sur
`qerp_module_internal.check_availability`.

### État de ST-20 et ST-21 : pièces d'achat numérotées par la base (19/12/2026), livré sur `module/stocks-recette`, non déployé

**Constat.** Le numéro de réception était construit par le navigateur (`GR-<année>-<6 derniers chiffres de l'horloge>`)
ou, pour un dossier d'import, par `receive_import_file` (`GR-<dossier>-<commande>`). Les demandes et les commandes
prenaient `PR-00012` / `PO-00012` dans deux séquences communes à toutes les sociétés. Aucune unicité par société.

**Référence.** SAP attribue le numéro de chaque pièce d'achat par plage de numéros (SNRO, objet EINKBELEG pour les
demandes et commandes, MATBELEG pour les documents article), jamais le client. Sage 300 et X3 : compteurs par société.

**Livré (V370).**
- Trois types du registre V340 : `purchase_requisition` (PR-AAAA-#####), `purchase_order` (PO-AAAA-#####),
  `goods_receipt` (GR-AAAA-#####), remise à zéro annuelle, paramétrables dans Paramètres → Numérotation.
- Déclencheur `assign_purchase_document_number` (SECURITY DEFINER : `next_document_number` est fermée aux
  utilisateurs) sur les trois tables : à l'insertion, quel que soit le chemin (écran, API, conversion, demande de
  prix, commande de transport, réapprovisionnement, maintenance, dossier d'import), le numéro suivant de la série de la
  société, daté de la pièce ; un numéro envoyé est ignoré ; un numéro attribué ne change plus (QG058).
- Défauts des séquences communes retirés ; index uniques (société, numéro) sur les trois tables. Aucun doublon dans la
  copie des données réelles ni dans le nuage (vérifié le 19/12/2026). Les numéros existants sont gardés.
- L'écran et l'API n'envoient plus de numéro.
- Tests : `NumerotationPiecesAchatIT` ; tests existants qui retrouvaient une pièce par un numéro fixe passés à l'identifiant.


## État de ST-26 (fin) et ST-31 (19/12/2026)

**ST-26 — emplacement sur les réceptions et les livraisons (V371).** Référence SAP : rangement et prélèvement par
emplacement (WM / EWM), l'utilisateur peut imposer l'emplacement, sinon la stratégie s'applique.
- `gr_lines.bin_id` et `dn_lines.bin_id` (facultatifs). Une ligne de réception n'accepte qu'un emplacement actif du
  dépôt de la réception (`guard_gr_line_bin`, QG052) ; la réception validée crée un mouvement par ligne qui porte
  l'emplacement choisi. `post_delivery` lit `bin_id` dans chaque ligne : l'emplacement fixe le dépôt de sortie et doit
  être actif et cohérent avec le dépôt choisi (QG052) ; le stock y est pris (refus si insuffisant, V342).
- Sans choix, R1 / R2 (V342) restent inchangées. Le mouvement ne recopie pas l'emplacement déterminé par R1 / R2 : le
  détail reste dans `stock_movement_bins`.
- Écrans : colonne « Emplacement » de la réception quand le dépôt est géré par emplacement ; « Emplacement de
  prélèvement » par ligne de livraison, limité aux emplacements qui contiennent l'article, avec leur quantité.
- Tests : `EmplacementsReceptionLivraisonIT`, `SalesDeliveryDialog.test.tsx` (2).
- Impression : le bon de réception et le bon de livraison ont une colonne « Emplacement » dès qu'une ligne porte un
  emplacement choisi (lecture Supabase et API) ; une ligne laissée en automatique affiche « — » (l'emplacement
  déterminé par R1 / R2 se lit dans le stock par emplacement). Test : `sales-doc-print.test.ts`.
- Structures de codification des emplacements : Paramètres → Numérotation → Structures propose l'objet « Emplacements
  de dépôt » ; la génération des emplacements choisit la structure (la structure par défaut est proposée), refuse à
  l'écran un code hors masque et l'envoie à la base, qui le vérifie aussi (V342). V373 : une structure se fige dès le
  premier emplacement qui l'utilise (avant, seuls les postes techniques la figeaient). Tests :
  `EmplacementsReceptionLivraisonIT.structureEmplacementsFigee`, parcours sur site `132-structure-des-emplacements`.
- **ST-26 est terminé.**

**ST-31 — sites (V372).** Référence SAP : société → division → magasin → emplacement.
- Table `sites` (code `^[A-Z0-9][A-Z0-9-_]{0,9}$`, nom, pays ISO, ville, adresse, actif), `warehouses.site_id`
  facultatif (une société mono-site ne crée rien). Écriture avec `inventory.settings` ; lecture par la société.
- Règles (QG059) : un dépôt ne se rattache qu'à un site actif de sa société ; un site qui a encore des dépôts actifs ne
  se désactive pas ; un site rattaché ne se supprime pas (clé étrangère).
- Vue `stock_by_site` (security_invoker) : quantité et valeur au coût moyen par site et article ; `NULL` = dépôts sans site.
- API : `GET/POST /api/v1/inventory/sites`, `PATCH /sites/{id}`, `GET /stock-by-site` ; `site_id` sur les dépôts.
- Écrans : Stocks → Données de base → Sites (dépôts, articles en stock, valeur par site ; ligne « Dépôts sans site ») ;
  champ « Site » dans la fiche dépôt.
- Tests : `SitesEtDepotsIT`, parcours sur site `131-sites-et-depots`.
- Non fait, à décider : rattacher au site les autres objets (postes techniques EAM, centres de production, établissement
  RH) ; aujourd'hui seul le Stock s'en sert.

## État de ST-32 (V374)

Codes articles structurés, comme les compteurs à segments de Sage X3 (SAP recommande des numéros sans signification ;
le format reste donc facultatif) :

- `inventory_item_series.format` : segments `{PREFIX}` (préfixe de la série), `{CAT}` (code de la catégorie de
  l'article), un seul `{SEQn}` (n de 1 à 15), caractères fixes A-Z 0-9 . _ / -. Vide : préfixe + largeur, comme avant.
- Avec `{CAT}`, un compteur par catégorie (`category_next`, tenu par la base seule) : `{CAT}-{SEQ4}` donne QUI-0001,
  QUI-0002, ELC-0001. Un article sans catégorie dans une telle série est refusé (QG015).
- Les codes déjà attribués ne changent jamais ; un code saisi à la main reste accepté ; un numéro déjà pris est sauté.
- Écran : Paramètres → Stock → Catalogue → séries, champ « Format à segments » avec aperçu et refus du format invalide ;
  la fiche article montre le format et le premier code attendu.
- Tests : `CodesArticlesStructuresIT`, `item-series.test.ts`, parcours sur site `133-codes-articles-structures`.
