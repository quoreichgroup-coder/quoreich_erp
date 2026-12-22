# 46 — Frontières entre Stocks, Maintenance (EAM), Production et Arrêts

Audit du 17/12/2026, demandé par le propriétaire avant les lots de l'audit 45 : savoir **à quel module appartient
chaque fonction** pour ne pas tout mettre dans un seul module ni créer deux fois le même objet.

**Sources.** Documentation SAP (SAP Help, SAP Learning, base de connaissances SAP) citée par lien ; état de QERP
vérifié sur `main` (V326) et sur la branche Production de Codex (`wip/codex-2026-12-10`, PR #49 : V271–V289 et
`docs/impove/MVP_PP/CAPABILITY_REUSE_MATRIX.csv`, `EAM_SIS_RECONCILIATION.csv`). Une partie de l'aide SAP citée
date des versions 4.6C à ECC 6 ; les principes sont inchangés en S/4HANA.

## 1. Comment SAP répartit les fonctions

SAP ne range pas tout dans un module : il distingue des **données transverses** (logistique générale), utilisées
par plusieurs modules, et des **objets propres** à chaque module.

| Objet | Module SAP propriétaire | Utilisé par | Référence |
|---|---|---|---|
| Fiche article, unités alternatives | Logistique générale (fiche article) | Stocks, Achats, Ventes, Production, Maintenance | [Aide SAP — unités de mesure](https://help.sap.com/saphelp_me60/helpdata/en/a0/7cbd534f22b44ce10000000a174cb4/content.htm) |
| Lots | Logistique générale (gestion des lots), activée sur la fiche article | Stocks, Production, Qualité, Ventes | [Aide SAP — gestion des lots](https://help.sap.com/saphelp_erp60_sp/helpdata/en/18/ffb753128eb44ce10000000a174cb4/content.htm) |
| Numéros de série | Logistique générale (`LO-MD-SN`) ; un article sérialisé peut devenir **équipement** | Stocks, Ventes, Maintenance | [Aide SAP — gestion des n° de série](https://help.sap.com/saphelp_46C/helpdata/EN/3c/abc0f9413911d1893d0000e8323c4f/content.htm), [données de sérialisation de l'équipement](https://help.sap.com/saphelp_46C/helpdata/EN/3c/abc1f3413911d1893d0000e8323c4f/content.htm) |
| Mouvements, réservations, emplacements, types de stock | Gestion des stocks (IM) / entrepôt (EWM) | Production et Maintenance **créent** des réservations et des sorties, ne les tiennent pas | [SAP Learning — sorties pour ordre de fabrication](https://learning.sap.com/courses/exploring-business-processes-in-sap-s4-hana-discrete-shopfloor-control/posting-goods-issues-for-production-orders_f5cc56c2-9b3f-42e8-a745-a4cf185e612b), [réservations manuelles](https://learning.sap.com/courses/inventory-management-and-physical-inventory-in-sap-s-4hana/creating-manual-reservations) |
| Nomenclature **article** (fabrication) | Production (PP) | — | [Aide SAP — catégories de nomenclatures](https://help.sap.com/saphelp_46c/helpdata/en/ea/e9b0724c7211d189520000e829fbbd/content.htm) |
| Nomenclature **d'équipement** et **de poste technique** (pièces de rechange) | Maintenance (PM) ; les postes de structure PM ne passent jamais dans l'ordre de fabrication | — | [Aide SAP — nomenclatures en maintenance](https://help.sap.com/saphelp_46c/helpdata/en/c4/e51389a2f211d19dae0000e8323350/content.htm), [SAP Learning — structurer les nomenclatures](https://learning.sap.com/courses/managing-technical-objects-in-sap-s-4hana-asset-management/structuring-bom) |
| Postes techniques, équipements, avis, ordres de maintenance | Maintenance (PM) | Production (une machine de production est un équipement) | [SAP Learning — postes techniques](https://learning.sap.com/courses/managing-technical-objects-in-sap-s-4hana-asset-management/structuring-functional-locations) |
| Poste de travail (centre de travail) | **Objet partagé**, distingué par un **type** : production ou maintenance ; un équipement peut pointer vers le poste de production qu'il représente | Production et Maintenance | [Aide SAP — poste de travail comme machine de production](https://help.sap.com/saphelp_erp60_sp/helpdata/en/18/c8b65334e6b54ce10000000a174cb4/content.htm), [SAP Learning — postes de travail](https://learning.sap.com/courses/customizing-in-sap-s-4hana-asset-management/configure-work-centers) |
| **Panne** d'un objet technique (début / fin de dysfonctionnement, durée, MTTR / MTBR) | Maintenance (avis avec indicateur « panne ») | Rapports de fiabilité | [Aide SAP — saisie des pannes](https://help.sap.com/saphelp_46C/helpdata/EN/3c/abc63c413911d1893d0000e8323c4f/content.htm), [statistiques de pannes](https://help.sap.com/saphelp_46C/helpdata/EN/c1/37699d449a11d188fe0000e8322f96/content.htm) |
| **Arrêt de production** (codes motif, disponibilité / performance / qualité, TRS / OEE) | Exécution de production (SAP Digital Manufacturing), pas la Maintenance | Production, amélioration continue | [SAP Learning — TRS / OEE](https://learning.sap.com/courses/analyzing-manufacturing-data-in-sap-digital-manufacturing/getting-an-overview-about-overall-equipment-effectiveness-oee), [données de base TRS](https://learning.sap.com/courses/analyzing-manufacturing-data-in-sap-digital-manufacturing/oee-master-data) |
| Charge de maintenance sur une machine de production | Maintenance la crée ; elle apparaît **figée** dans le plan de charge de Production | Production | [Aide SAP — poste de travail comme machine de production](https://help.sap.com/saphelp_erp60_sp/helpdata/en/18/c8b65334e6b54ce10000000a174cb4/content.htm) |
| Numérotation (plages) | Transverse : chaque objet a ses plages, paramétrées au même endroit | Tous | voir audit 45 §6 bis |

Trois règles en découlent :

1. **Un objet a un seul propriétaire** ; les autres modules le lisent ou lui envoient une demande (réservation,
   sortie), ils ne le copient pas.
2. **Les données de base transverses** (article, unités, lots, numéros de série, numérotation) ne sont **pas**
   des fonctions de la Maintenance ni de la Production.
3. **Panne et arrêt de production sont deux faits distincts** : la panne décrit l'objet technique (fiabilité),
   l'arrêt décrit la perte de production (TRS). Ils se relient, ils ne se confondent pas.

## 2. Où en est QERP

| Objet | Où il est aujourd'hui | Constat |
|---|---|---|
| Article, unités, catégories, séries d'articles | Stocks (`items`, `inventory_units`, `inventory_categories`, `inventory_item_series`) | ✅ bon propriétaire ; la matrice de Codex le marque « REUSE » pour la Production |
| Mouvements, stock par dépôt, valorisation | Stocks (`stock_movements`, V166) | ✅ ; la Maintenance sort ses pièces par `eam_work_order_issues` → `stock_movement_id` (bon schéma) |
| Registre des équipements (identité, n° fabricant, garde) | Stocks (`inventory_equipment`, V171) | ✅ identité unique ; la Maintenance s'y rattache (`eam_technical_objects.equipment_id`) sans la copier |
| Attributs techniques, installation sur poste technique | Maintenance (`eam_technical_objects`, `eam_installations`) | ✅ |
| Postes techniques | Maintenance (`eam_functional_locations`) | ✅ propriétaire ; codification à structurer (audit 45) |
| Nomenclature d'équipement | Maintenance (`eam_equipment_bom`) | ✅ |
| Nomenclature de fabrication, gammes, versions | Production (PR #49, V271–V289) | ✅ séparées ; Codex note déjà « gammes de production et de maintenance ne doivent pas être confondues » |
| Postes de travail | Maintenance (`eam_work_centers`) ; la Production s'y relie par `production_work_center_bindings` (V281) | 🟡 conforme au principe SAP d'objet partagé, mais **le poste de travail n'a pas de type** et vit dans les tables EAM |
| Sites | `core_sites` (PR #49) | 🟡 utile pour le jeton `{SITE}` de la numérotation et le premier niveau des postes techniques |
| Panne d'un objet technique | Maintenance (`eam_notifications.breakdown`, début / fin) | ✅ |
| Arrêts planifiés (révisions) | Maintenance (`eam_shutdowns`, V268) | ✅ |
| **Arrêt de production / TRS** | **Aucun** | ⚪ module Arrêts à créer ; Codex signale le risque de « double retrait de disponibilité » |
| Réservations de pièces | Calculées seulement | 🟡 à porter par les Stocks, alimentées par ordres de maintenance et de fabrication |

## 3. Répartition recommandée des fonctions de l'audit 45

| Fonction | Module propriétaire | Utilisateurs | Note |
|---|---|---|---|
| Registre des numérotations | **Administration** (transverse) | tous | une série par type de pièce et d'objet, chaque module déclare ses types |
| Masques de structure (codes hiérarchiques) | **Administration** (mécanisme) | Stocks (emplacements), Maintenance (postes techniques) | le mécanisme est commun, chaque module garde ses objets |
| Codification et hiérarchie des postes techniques | **Maintenance** | Production (lecture), Arrêts (lecture) | |
| Codification des équipements | **Stocks** (identité du registre) | Maintenance | une seule fiche, pas de copie |
| Emplacements dans le dépôt | **Stocks** | Maintenance (magasin de pièces), Production (aire de production) | |
| Lots, numéros de série, péremption | **Stocks** (données de base transverses) | Maintenance (pièce sérialisée → équipement), Production, Ventes | |
| Unités de conversion | **Stocks** (fiche article) | Achats, Ventes, Production, Maintenance | |
| Types de stock (libre / contrôle / bloqué) | **Stocks** | Qualité, Achats | |
| Réservations | **Stocks** (tenues) | Maintenance et Production (créent) | |
| Nomenclature de fabrication | **Production** | Stocks (sorties, coûts) | jamais dans le module Stocks |
| Nomenclature d'équipement / de poste technique | **Maintenance** | Stocks (réservations) | |
| Postes de travail | **Partagé**, avec un type production / maintenance | Production, Maintenance, Arrêts | décision D2 |
| Panne d'objet technique, MTTR / MTBR | **Maintenance** | Arrêts (lecture) | |
| Arrêts de production, codes motif, TRS | **Arrêts** | Production, Maintenance (une panne peut ouvrir un arrêt) | décision D3 |
| Disponibilité d'une ressource | **une seule règle de calcul** | Production (charge), Maintenance (planning) | décision D4 |

## 4. Décisions demandées au propriétaire

- **D1. Données de base transverses dans le module Stocks.** Lots, séries, unités, emplacements et types de
  stock sont rangés dans **Stocks** (comme la fiche article), et utilisés par Production et Maintenance. D'accord ?
- **D2. Postes de travail.** Les sortir des tables EAM vers un objet partagé avec un **type** (production /
  maintenance), comme SAP, ou garder `eam_work_centers` avec le lien de Production existant (V281) ? À trancher
  **avec Codex**, propriétaire de la Production.
- **D3. Module Arrêts.** Un module à part (codes motif, TRS), qui lit les pannes de la Maintenance sans les
  dupliquer ?
- **D4. Disponibilité.** Qui calcule l'indisponibilité d'une machine quand une panne (Maintenance), un arrêt
  planifié (Maintenance) et un arrêt de production (Arrêts) se chevauchent ? Proposition : un seul calcul qui
  **fusionne les intervalles**, comme SAP fusionne les pannes qui se chevauchent pour un même objet.
- **D5. Registre des numérotations et masques dans Administration** (transverse), chaque module ne déclarant que
  ses types de pièces et d'objets.

### Décision du propriétaire (17/12/2026)

« Je préfère que tu prennes SAP comme une bonne référence. » Les cinq points sont donc tranchés selon SAP :

| Décision | Retenu |
|---|---|
| D1 | Lots, séries, unités, emplacements, types de stock dans **Stocks** (données transverses), utilisés par Production et Maintenance |
| D2 | **Poste de travail partagé avec un type** production / maintenance ; la migration de `eam_work_centers` vers cet objet se fait **avec Codex** (propriétaire de la Production), pas dans les lots Stocks |
| D3 | **Arrêts de production** (codes motif, TRS) séparés de la Maintenance ; une panne peut ouvrir un arrêt, sans copie ; module à confier (non attribué) |
| D4 | Disponibilité : **un seul calcul** qui fusionne les intervalles qui se chevauchent |
| D5 | Registre des numérotations et masques de structure **transverses (Administration)** ; chaque module déclare ses types |

Les lots Stocks (CODIF-1, CODIF-2, STK-EMP, STK-LOT, STK-UOM) peuvent commencer ; D2 et D3 restent hors de leur périmètre. Les lots CODIF-1 / CODIF-2 / STK-EMP / STK-LOT / STK-UOM
de l'audit 45 restent valables ; seule leur appartenance de module est précisée ici.
