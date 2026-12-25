# 65. Grand livre et Maintenance, tranche 1 : les comptes

Audit du 25 décembre 2026, demandé par le propriétaire après l'étude des standards (audit 64). Lecture seule : aucun fichier de la Maintenance n'est modifié, aucune migration n'est écrite.

**Périmètre de cette tranche** : ce que la Maintenance envoie au grand livre, et comment ses comptes sont choisis, contrôlés et montrés.

**Hors de cette tranche**, à auditer ensuite : la section 7 les liste.

## 1. Méthode

| Source | Ce qui a été fait |
|---|---|
| Base locale en V477 | Lecture des fonctions `eam_*`, de `on_stock_movement_je`, des déclencheurs de `journal_entries`, du catalogue de transfert |
| Sondes | Deux écritures de paramétrage jouées dans des transactions annulées (aucune donnée gardée) |
| Dépôt | Migrations V350, V351, V405 ; tests `Maintenance*IT` ; écran des réglages ; gel du périmètre Maintenance ; branche ouverte de la Maintenance (V466) |

Classes de preuve : `observé` (lu ou exécuté), `déduit` (conclusion sans exécution), `non vérifié`.

## 2. Ce que la Maintenance envoie au grand livre

| Flux | Écriture | Origine | Journal | Preuve |
|---|---|---|---|---|
| Pièces sorties pour un ordre | Débit : compte des pièces de la Maintenance, sinon variation de stock. Crédit : stock, selon le jeu de comptes de l'article. Section de l'ordre sur la ligne de charge. | `stock_movement` | OD | `observé` |
| Pièces rendues | L'inverse | `stock_movement` | OD | `observé` |
| Main-d'œuvre, à la saisie du temps | Débit : compte de charge. Crédit : compte d'absorption. Heures × taux figé, datée du jour des travaux, section de l'ordre. | `maintenance_labour` | OD | `observé` |
| Main-d'œuvre, à la clôture financière | Même écriture, regroupée, pour les temps sans écriture | `maintenance_labour` | OD | `observé` |
| Correction d'un temps | Contre-passation à la date d'origine ; à la date du jour si la période est close | `maintenance_labour` | OD | `observé` |
| Prestations externes | Aucune écriture propre : elles passent par les Achats | sans objet | sans objet | `observé` |

Le message de refus des réglages nomme le compte d'absorption ainsi : « production immobilisée ou transfert ». Le modèle prévu est donc une charge de maintenance contre un compte de produits (`observé`).

La comptabilisation de la main-d'œuvre est désactivée par défaut. La société de test n'a aucun réglage de Maintenance enregistré (`observé`).

## 3. Constats

### 3.1 Conformes

| N° | Point | Preuve |
|---|---|---|
| C1 | Les écritures passent par les mêmes gardes que les autres : équilibre, verrou de période, numéro de pièce, piste d'audit, isolation des sociétés | `observé` (déclencheurs de `journal_entries`) |
| C2 | Le journal vient de la règle par origine de la société, sinon OD | `observé` |
| C3 | La Maintenance est au catalogue du passage différé au grand livre (module `MAINTENANCE`, origine `maintenance_labour`) ; les pièces suivent le module Stocks | `observé` |
| C4 | Un compte remplacé est suivi dans les trois réglages, avec trace (V351) | `observé`, test `compteRemplaceSuiviParLeParametrage` |
| C5 | Changer ces comptes demande le droit `accounting.chart` | `observé` |
| C6 | Un compte inactif ou de regroupement est refusé à l'enregistrement | `observé` |
| C7 | Tests existants : `mainOeuvreAuMoisDesTravaux`, `piecesConsommeesCompteEtAnalytique`, `compteRemplaceSuiviParLeParametrage` | `observé` |

### 3.2 Écarts

| N° | Gravité | Constat | Preuve |
|---|---|---|---|
| E1 | Moyenne | **Aucun contrôle de nature sur les trois comptes, ni à la saisie ni après.** La sonde 1 a enregistré la banque (521) comme charge de main-d'œuvre, le fournisseur (401) comme contrepartie et le stock (311) comme compte des pièces. L'écran ne filtre que les comptes actifs. | `observé` |
| E2 | Moyenne | Avec le compte de stock comme compte des pièces, la sortie débite et crédite le même compte : la consommation disparaît du résultat. | `déduit` |
| E3 | Moyenne | Les trois comptes sont hors du catalogue des rôles. Ils sont absents de l'écran central de comptabilisation et du contrôle « imputation automatique hors classe attendue ». | `observé` |
| E4 | Moyenne | Les paramètres de la Maintenance n'ont pas d'onglet « Comptabilisation » comme les autres modules. Les comptes sont dans les réglages avancés ; le passage différé se règle seulement depuis le grand livre. | `observé` |
| E5 | Faible | Le compte des pièces est unique pour la société. Le jeu de comptes de l'article ne joue que côté stock. | `observé` ; choix du propriétaire du 19/12/2026 |
| E6 | Faible | Un compte de main-d'œuvre désactivé sans remplacement donne un refus générique à la saisie du temps. Le compte des pièces a un message clair. | `déduit` |
| E7 | Faible | Le gel de la Maintenance écrit qu'une règle analytique « obligatoire » peut refuser une saisie de temps. La fonction lue n'applique cette règle qu'aux origines manuelle, facture client et encaissement client : elle ne s'applique donc pas à la main-d'œuvre de maintenance. | `observé` |
| E8 | Information | Pas de règlement de l'ordre en fin de période ni vers une immobilisation (audit 64). | `observé` |

**Ce que la sonde 2 apprend.** Un rôle comptable accepte lui aussi un compte hors de sa classe : le rôle « Achats » a accepté la banque (521). La différence est après coup : le contrôle du plan l'a signalé comme « Imputation automatique hors classe attendue » (`observé`). Les rôles **signalent** donc l'erreur ; ils ne l'**empêchent** pas. Pour les trois comptes de la Maintenance, rien ne signale rien.

## 4. Deux façons de corriger

| | Option A : rôles comptables | Option B : contrôle dans la Maintenance |
|---|---|---|
| Principe | Trois rôles dans un module Maintenance du catalogue | Les comptes restent dans les réglages de la Maintenance ; on ajoute un contrôle de nature à l'enregistrement et une ligne dans les contrôles du grand livre |
| E1 : mauvais compte | Signalé après coup, comme pour tous les rôles | **Refusé à la saisie** |
| E3 : écran central et contrôle du plan | **Corrigé** | Corrigé pour le contrôle, pas pour l'écran central |
| E4 : onglet « Comptabilisation » | **Corrigé**, avec le panneau commun | Corrigé, avec un panneau propre |
| Modèle | Un seul modèle pour tous les modules | Une exception de plus à maintenir |
| Taille | Moyenne : catalogue, reprise, trois fonctions de la Maintenance, écran, tests | Petite : une fonction, un contrôle, un onglet |
| Risque | Voir section 5 | Faible |

Les deux options peuvent se combiner : les rôles, plus un refus à la saisie pour les trois rôles de la Maintenance.

## 5. Contraintes de l'option A

| Contrainte | Fait observé | Conséquence |
|---|---|---|
| Un rôle n'a pas de caractère facultatif | Le catalogue n'a pas cette notion. Un rôle sans compte s'affiche en rouge comme « manquant » dans l'écran central. | Le compte des pièces est facultatif, et la main-d'œuvre n'est comptabilisée que sur option. Sans un marqueur « facultatif » au catalogue, toutes les sociétés verraient trois rôles manquants. |
| Les fonctions de réglages sont très réécrites | 17 migrations de `main` redéfinissent `eam_settings_of` ou `eam_save_settings`. La branche ouverte de la Maintenance (V466) les redéfinit aussi. | Le lot doit partir de `main` **après** la fusion de V466. Sinon la migration suivante de la Maintenance écrase le changement. |
| Les colonnes de `eam_settings` sont lues partout | Les fonctions lisent la liste complète des colonnes. | Garder les colonnes dans un premier temps, alimentées depuis les rôles, est plus sûr que les supprimer. |
| Tests qui comptent les rôles | `AccountingSetupApiIT`, `ParametrageComptableIT` attendent un nombre de rôles. | À mettre à jour. |

## 6. Décisions à prendre

| N° | Décision | Option proposée |
|---|---|---|
| D1 | Option A, option B, ou les deux ? | **Les deux** : rôles pour l'unité du modèle, refus à la saisie pour la sécurité. |
| D2 | Le compte des pièces reste-t-il facultatif ? | Oui : vide égale variation de stock. C'est votre décision du 19/12/2026. Le catalogue reçoit un marqueur « facultatif ». |
| D3 | Quelle nature attendre pour chaque compte ? | Charges pour la main-d'œuvre et les pièces ; produits pour l'absorption. À valider par l'expert-comptable. |
| D4 | Le compte des pièces peut-il dépendre du jeu de comptes de l'article ? | Non pour l'instant : besoin non exprimé. |
| D5 | Les paramètres de la Maintenance reçoivent-ils un onglet « Comptabilisation » ? | Oui : comptes du module et passage au grand livre, comme les Achats et les Stocks. |
| D6 | Les colonnes de `eam_settings` sont-elles supprimées ? | Non dans ce lot : gardées et alimentées depuis les rôles. |
| D7 | Quand et par qui ? | Par la session GL (V478), après la fusion de V466. Le fichier de coordination informe la session Maintenance ; la décision est la vôtre. |

**Réponse du propriétaire (25/12/2026) : D1 à D6 acceptées, avec les options proposées.** D7 décidée le même jour : la session GL réalise le lot (V478), **après la fusion de la PR #141** (V466, avis typés), en partant de `main`.

## 7. Hors de cette tranche

Points du couple GL + Maintenance non couverts ici :

- le rapprochement entre les coûts de l'ordre (`eam_order_costs`) et les lignes du grand livre de sa section ;
- la remontée depuis une écriture du journal vers l'ordre de maintenance ;
- la section de l'ordre portée par une commande d'achat jusqu'à la facture fournisseur ;
- le refus d'une saisie de temps dans une période close, vu à l'écran ;
- le passage différé appliqué à `maintenance_labour`, non exécuté ;
- les écrans, le responsive et les impressions ;
- le règlement de l'ordre et la maintenance immobilisable (E8), qui demandent leur propre audit.

Aucun parcours de bout en bout ne lit aujourd'hui l'écriture de maintenance dans le journal.

## 8. Ce que le lot toucherait (option A et B combinées)

| Élément | Changement |
|---|---|
| Catalogue | Trois rôles, module Maintenance ; marqueur « facultatif » ; natures attendues pour SYSCOHADA et le plan français ; aucun compte par défaut imposé |
| Reprise | Comptes de `eam_settings` copiés dans les comptes de la société ; aucune écriture passée n'est modifiée |
| Fonctions de la Maintenance | `eam_settings_of`, `eam_save_settings` et la branche maintenance de `on_stock_movement_je` |
| Contrôle | Refus à l'enregistrement d'un compte hors de sa nature ; les trois rôles entrent dans le contrôle du plan |
| Écrans | Onglet « Comptabilisation » dans les paramètres de la Maintenance ; champs retirés des réglages avancés |
| Tests | Les trois tests existants adaptés ; un test du refus ; les tests qui comptent les rôles ; un parcours qui lit l'écriture dans le journal |
| Livraison | Migration jumelle Supabase ; contrat OpenAPI si une route change |

## 9. Sources

- Fonctions lues sur la base locale en V477 : `eam_post_confirmation_labour`, `eam_reverse_confirmation_labour`, `eam_financial_close`, `eam_save_settings`, `eam_postable_account`, `eam_follow_replaced_account`, `on_stock_movement_je`, `post_two_line_entry_as`, `journal_for_source`, `enforce_analytics`, `chart_of_accounts_issues`.
- Sonde 1 : `eam_save_settings` avec les comptes 521, 401 et 311, acceptée, annulée.
- Sonde 2 : rôle `PURCHASES` sur le compte 521, accepté puis signalé par `chart_of_accounts_issues`, annulée.
- Migrations : V350, V351, V405 ; branche `module/maintenance-avis-types` (V466).
- Tests : `MaintenanceAuditProfondIT`, `MaintenanceEamCompletIT`.
- Écrans : `src/components/maintenance/MaintenanceAdvancedSettings.tsx`, `src/components/PostingAccountsPanel.tsx`.
- Gel : `docs/impove/MVP_MAINTENANCE/QERP_MAINTENANCE_SCOPE_FREEZE.md`.
- Étude des standards : [audit 64](64-comptabilisation-production-maintenance-analytique.md).
