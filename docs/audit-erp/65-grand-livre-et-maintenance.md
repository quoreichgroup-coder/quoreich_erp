# 65. Grand livre et Maintenance : audit du couple

Audit du 25 décembre 2026, demandé par le propriétaire après l'étude des standards (audit 64). Lecture seule : aucun fichier de la Maintenance n'est modifié, aucune migration n'est écrite.

Périmètre : ce que la Maintenance envoie au grand livre, et comment ses comptes sont choisis, contrôlés et montrés.

## 1. Méthode

| Source | Ce qui a été fait |
|---|---|
| Base locale en V477 | Lecture des fonctions `eam_*`, de `on_stock_movement_je`, des déclencheurs de `journal_entries`, du catalogue de transfert |
| Sonde | Une écriture de réglages jouée dans une transaction annulée (aucune donnée gardée) |
| Dépôt | Migrations V350, V351, V405 ; tests `Maintenance*IT` ; écran des réglages ; gel du périmètre Maintenance |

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
| E1 | Majeure | **Aucun contrôle de nature sur les trois comptes.** La sonde a enregistré la banque (521) comme charge de main-d'œuvre, le fournisseur (401) comme contrepartie et le stock (311) comme compte des pièces. Seuls « actif » et « non regroupement » sont vérifiés. | `observé` (sonde annulée) |
| E2 | Majeure | Avec le compte de stock comme compte des pièces, la sortie débite et crédite le même compte : la consommation disparaît du résultat. | `déduit` |
| E3 | Moyenne | Les trois comptes sont hors du catalogue des rôles. Ils sont absents de l'écran central de comptabilisation et du contrôle « comptabilisation automatique hors de sa classe ». | `observé` |
| E4 | Moyenne | Les paramètres de la Maintenance n'ont pas d'onglet « Comptabilisation » comme les autres modules. Les comptes sont dans les réglages avancés ; le passage différé se règle seulement depuis le grand livre. | `observé` |
| E5 | Faible | Le compte des pièces est unique pour la société. Le jeu de comptes de l'article ne joue que côté stock. | `observé` ; choix du propriétaire du 19/12/2026 |
| E6 | Faible | Un compte de main-d'œuvre désactivé sans remplacement donne un refus générique à la saisie du temps. Le compte des pièces a un message clair. | `déduit` |
| E7 | Information | Pas de règlement de l'ordre en fin de période ni vers une immobilisation (audit 64, D3 et D4). | `observé` |

### 3.3 Non vérifié

- La règle analytique « obligatoire » sur le compte de charge : le gel de la Maintenance dit qu'elle peut refuser une saisie de temps ; la fonction lue ne contrôle que trois origines. À rejouer.
- Le passage différé appliqué à `maintenance_labour` : non exécuté.
- Aucun parcours de bout en bout ne lit l'écriture de maintenance dans le journal.

## 4. Lecture

Les écritures de la Maintenance sont saines dans leur mécanique. Le défaut réel est E1 : rien n'empêche un mauvais compte, et rien ne le signale ensuite, puisque ces comptes échappent aux contrôles du grand livre (E3).

Passer ces comptes dans le catalogue des rôles règle E1, E3 et E4 d'un seul geste, parce que le catalogue porte déjà la classe attendue par référentiel, l'écran central et le contrôle de qualité.

## 5. Décisions à prendre

| N° | Décision | Option proposée |
|---|---|---|
| D1 | Les trois comptes deviennent-ils des rôles comptables d'un module Maintenance ? | Oui. Trois rôles : charge de main-d'œuvre, absorption de main-d'œuvre, consommation de pièces. Les comptes saisis sont repris tels quels. |
| D2 | Le compte des pièces reste-t-il facultatif ? | Oui : vide égale variation de stock. C'est votre décision du 19/12/2026. |
| D3 | Quelle classe attendre pour chaque rôle ? | Charges (classe 6) pour les deux comptes de charge ; produits (classe 7) pour l'absorption. À valider par l'expert-comptable. |
| D4 | Un compte hors de sa classe est-il refusé ou seulement signalé ? | Signalé, comme pour les autres rôles : la règle de qualité existante décide de la gravité par société. |
| D5 | Le compte des pièces peut-il dépendre du jeu de comptes de l'article ? | Non pour l'instant : besoin non exprimé. |
| D6 | Les paramètres de la Maintenance reçoivent-ils un onglet « Comptabilisation » ? | Oui : comptes du module et passage au grand livre, comme les Achats et les Stocks. |
| D7 | Les colonnes de `eam_settings` sont-elles gardées ? | Non : une seule source, le catalogue. Les fonctions de la Maintenance lisent le rôle. |
| D8 | Qui réalise ? | La session GL, dans sa plage (V478), après une ligne dans le fichier de coordination et l'accord de la session Maintenance sur les fonctions touchées. |

Hors de ce lot : le règlement de l'ordre et la maintenance immobilisable (E7), qui demandent leur propre audit.

## 6. Ce que le lot toucherait

| Élément | Changement |
|---|---|
| Catalogue | Trois rôles, module Maintenance ; classes attendues pour SYSCOHADA et le plan français |
| Reprise | Comptes de `eam_settings` copiés dans les comptes de la société ; aucune écriture passée n'est modifiée |
| Fonctions de la Maintenance | `eam_post_confirmation_labour`, `eam_financial_close`, `eam_save_settings`, `eam_settings_of`, et la branche maintenance de `on_stock_movement_je` lisent le rôle |
| Suivi d'un compte remplacé | Assuré par le mécanisme commun des rôles ; le déclencheur propre à la Maintenance devient inutile |
| Écrans | Onglet « Comptabilisation » dans les paramètres de la Maintenance ; champs retirés des réglages avancés |
| Tests | Les trois tests existants adaptés ; un test du contrôle de classe ; un parcours qui lit l'écriture dans le journal |

Risque principal : ces fonctions appartiennent à la session Maintenance, qui a une branche ouverte (V466). Le lot doit partir de `main` après sa fusion, ou être coordonné fonction par fonction.

## 7. Sources

- Fonctions lues sur la base locale en V477 : `eam_post_confirmation_labour`, `eam_reverse_confirmation_labour`, `eam_financial_close`, `eam_save_settings`, `eam_postable_account`, `eam_follow_replaced_account`, `on_stock_movement_je`, `post_two_line_entry_as`, `journal_for_source`, `chart_of_accounts_issues`.
- Migrations : V350, V351, V405.
- Tests : `MaintenanceAuditProfondIT`, `MaintenanceEamCompletIT`.
- Écran : `src/components/maintenance/MaintenanceAdvancedSettings.tsx`.
- Gel : `docs/impove/MVP_MAINTENANCE/QERP_MAINTENANCE_SCOPE_FREEZE.md`.
- Étude des standards : [audit 64](64-comptabilisation-production-maintenance-analytique.md).
