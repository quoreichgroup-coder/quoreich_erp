# 65. Grand livre et Maintenance

Audit du 25 décembre 2026, demandé par le propriétaire après l'étude des standards (audit 64). Lecture seule : aucun fichier de la Maintenance n'est modifié, aucune migration n'est écrite.

**Tranche 1 (sections 1 à 9)** : ce que la Maintenance envoie au grand livre, et comment ses comptes sont choisis, contrôlés et montrés.

**Tranche 2 (section 10)** : les coûts de l'ordre face au grand livre, les liens entre ordre et écritures, les parcours.

**Non couvert** : les écrans (aucun n'a été ouvert), le règlement de l'ordre et la maintenance immobilisable.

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
| D7 | Quand et par qui ? | Par la session GL (V479), après la fusion de V466. Le fichier de coordination informe la session Maintenance ; la décision est la vôtre. |

**Réponse du propriétaire (25/12/2026) : D1 à D6 acceptées, avec les options proposées.** D7 décidée le même jour : la session GL réalise le lot, **après la fusion de la PR #141** (V466, avis typés), en partant de `main`. Le lot des comptes prend le numéro **V479** : V478 est pris par la concordance (section 11), réalisée avant lui.

## 7. Hors de cette tranche

Points non couverts par la tranche 1. La tranche 2 (section 10) traite les cinq premiers par lecture du code ; les deux derniers restent ouverts :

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

## 10. Tranche 2 : coûts de l'ordre, liens et parcours

Audit du 25 décembre 2026, en lecture seule, sur la base locale en V477. **Aucun écran n'a été ouvert ; les cas d'écart ont été rejoués en transaction annulée (10.4)** : les constats viennent de la lecture des fonctions, des déclencheurs, du code des écrans et des tests.

### 10.1 D'où viennent les coûts de l'ordre

Les coûts affichés sur un ordre sont calculés par `eam_order_costs` à partir des tables de la Maintenance, **pas** à partir du grand livre (`observé`).

| Coût réel | Source dans la Maintenance | Écriture au grand livre |
|---|---|---|
| Main-d'œuvre | Heures confirmées × taux figé du temps, sinon taux actuel du poste | Seulement si la comptabilisation de la main-d'œuvre est activée, et seulement pour un temps qui a un taux figé |
| Pièces | Valeur sortie moins valeur rendue ; la sortie est valorisée au coût moyen de l'article | Seulement en inventaire permanent |
| Prestations | Lignes de factures fournisseurs approuvées, liées à une ligne de prestation de l'ordre | Oui, par la facture fournisseur |

### 10.2 Conformes

| N° | Point | Preuve |
|---|---|---|
| C8 | La section de l'ordre est portée sur chaque ligne de demande d'achat créée pour l'ordre (déclencheur `trg_eam_requisition_line_section`) | `observé`, vérifié par `MaintenanceAuditProfondIT` |
| C9 | De la demande à la commande puis à la facture, la section suit le mécanisme commun des Achats (V78) | `déduit` : non rejoué pour un ordre |
| C10 | La clôture financière refuse un ordre qui a des engagements d'achat ouverts | `observé` |
| C11 | Chaque sortie de pièces garde son mouvement de stock, et le mouvement garde son écriture (`stock_movements.journal_entry_id`) | `observé` |
| C12 | Chaque temps garde son écriture (`eam_confirmations.labour_entry_id`) | `observé` |
| C13 | La fiche de l'ordre affiche le numéro de pièce de l'écriture de main-d'œuvre passée à la clôture financière | `observé` |
| C14 | L'origine « Maintenance » est au référentiel des origines du journal | `observé` |
| C15 | Les réclamations de garantie ne passent aucune écriture propre | `observé` |

### 10.3 Écarts

| N° | Gravité | Constat | Preuve |
|---|---|---|---|
| E9 | Moyenne | **Aucun rapprochement entre les coûts des ordres et le grand livre.** Aucune fonction de lecture du grand livre ne cite les ordres. | `observé` |
| E10 | Moyenne | **L'écart est normal dans plusieurs cas**, et rien ne le dit. Voir 10.4. | `observé` (essai) |
| E11 | Moyenne | Le rapprochement par section ne descend pas à l'ordre : la section vient de l'équipement, et plusieurs ordres la partagent. | `observé` |
| E12 | Moyenne | **Les liens ordre ↔ écritures sont partiels.** La fiche de l'ordre montre un seul numéro de pièce, en texte, pour la main-d'œuvre de la clôture. Elle ne montre pas les écritures passées temps par temps, ni celles des pièces. Depuis le journal, aucun lien ne mène à l'ordre. | `observé` (code de `OrderPanel`, de `eam_order_extra` et de la page des écritures) |
| E13 | Faible | Le calendrier fiscal n'a pas de module Maintenance. Un temps saisi dans une période close est refusé seulement si la main-d'œuvre est comptabilisée. | `observé` pour le calendrier, `déduit` pour l'effet |
| E14 | Faible | Aucun parcours de bout en bout ne lit une écriture de maintenance dans le journal. Les parcours 144 et 145 renvoient les écritures aux tests Java. | `observé` |

### 10.4 Cas où le coût de l'ordre et le grand livre diffèrent

Les cas ont été **rejoués le 25 décembre 2026** sur la base locale en V477, dans une transaction annulée. Rien n'est resté en base (vérifié : aucun ordre, article, écriture ni réglage après l'essai).

Scénario : un ordre sur un équipement, avec une section analytique ; un poste de charge à 5 000 par heure ; une pièce au coût moyen de 100.

| Cas | Coût de l'ordre | Grand livre de la section | Verdict |
|---|---|---|---|
| Pièces, inventaire permanent : 2 sorties | 200 | 200 au débit de 6031, avec la section | **Concordant** (`observé`) |
| Temps de 2 h avec taux, main-d'œuvre non comptabilisée (réglage par défaut) | 10 000 | Rien | Écart normal de 10 000 (`observé`) |
| Temps de 1 h sur une opération sans poste, donc sans taux | 0, et l'ordre signale un coût incomplet | Rien | Concordant, mais le temps n'est valorisé nulle part (`observé`) |
| Inventaire intermittent : 1 sortie de plus | 300 | 200 | Écart normal de 100 (`observé`) |
| Main-d'œuvre comptabilisée : 1 h | + 5 000 | Débit 6242 de 5 000 avec la section ; crédit 7812 sans section | **Concordant** (`observé`) |
| Comptabilisation activée après des temps déjà saisis | Les anciens temps comptent | Ils restent sans écriture jusqu'à la clôture financière | Écart temporaire (`observé`) |
| Article non stocké prévu sur un ordre | Sans objet | Sans objet | **Le cas n'existe pas** : l'ordre refuse l'article (« seule une pièce stockée et active peut être prévue »). Un achat non stocké passe par une ligne de prestation, qui est comptée. (`observé`) |
| Passage différé de la Maintenance | Inchangé | L'écriture du temps est « en attente » ; sa contre-passation l'est aussi | Cohérent (`observé`) |

Non rejoués, lus dans le code seulement (`déduit`) :

- une prestation facturée dont la facture n'est pas approuvée reste en engagement ;
- une section changée sur l'ordre ne ré-impute pas les temps déjà comptabilisés (règle écrite dans le gel de la Maintenance).

**Ce que l'essai apprend.**

- Quand les deux réglages sont actifs (inventaire permanent, main-d'œuvre comptabilisée), l'ordre et le grand livre concordent.
- Les écarts viennent de **réglages**, pas d'erreurs. Un état de concordance doit donc les nommer, pas les signaler comme des anomalies.
- Le défaut soupçonné sur l'article non stocké est écarté.
- Le crédit de la main-d'œuvre (7812) ne porte pas la section : c'est voulu, la charge seule est imputée.

### 10.5 Non vérifié

- La chaîne complète ordre → demande → commande → facture → section de la charge (C9).
- Les écrans : aucun n'a été ouvert. Responsive, impressions et traductions ne sont pas audités.

### 10.6 Lecture

Le grand livre reçoit des écritures justes de la Maintenance. Ce qui manque est le **retour** : les liens entre un ordre et ses écritures sont partiels, et rien ne compare le coût des ordres au coût comptable.

Dans SAP, le règlement de l'ordre assure cette concordance par construction (audit 64). QERP n'a pas ce mécanisme ; il lui faut donc un contrôle.

Pour les Projets et le Budget, QERP a déjà la forme voulue : depuis le module, une liste des écritures (`project_ledger`, `budget_line_entries`).

### 10.7 Décisions à prendre (tranche 2)

| N° | Décision | Option proposée | Fichiers touchés |
|---|---|---|---|
| D8 | Faut-il un état de concordance entre coûts des ordres et grand livre ? | Oui, par période et par nature, avec l'explication des écarts normaux (10.4). D'abord essayer les cas de 10.4. | Grand livre : une lecture, une route d'API, un écran de contrôle |
| D9 | La fiche de l'ordre liste-t-elle toutes ses écritures ? | Oui, comme pour les Projets et le Budget. | **Maintenance** : fonction de lecture et écran de l'ordre |
| D10 | Depuis une écriture, un lien mène-t-il à l'ordre ? | Oui. | Grand livre : écran des écritures |
| D11 | Un temps dans une période close est-il refusé même sans comptabilisation ? | À décider par vous : refuser protège un mois arrêté ; accepter laisse corriger un oubli. | **Maintenance** |
| D12 | Faut-il un parcours ordre → pièces → temps → journal ? | Oui. | Tests ; il attend le lot des comptes |
| D13 | Le règlement de l'ordre et la maintenance immobilisable ? | Audit séparé. | Sans objet |

**Réponse du propriétaire (25/12/2026) : D8 à D13 acceptées.** Réalisation : D8 et D10 d'abord, côté grand livre.

**D11 tranchée par le propriétaire (25/12/2026) : accepter.** Un temps daté dans une période close reste saisissable tant que la main-d'œuvre n'est pas comptabilisée : il ne touche pas le grand livre et permet de corriger un oubli. C'est le comportement actuel : aucun changement de code, aucun fichier de la Maintenance touché. Quand la comptabilisation est active, l'écriture reste soumise au calendrier fiscal du grand livre. La concordance (section 11) montre ces temps avec leur motif.

Ordre possible, à décider par vous :

- D8 et D10 ne touchent que le grand livre. Ils peuvent avancer sans attendre la PR #141.
- D9 touche des fichiers de la Maintenance (D11 n'en touche plus : décision « accepter »), dont la session a deux PR ouvertes (#137, #141). Ils attendent, ou passent par cette session.
- D12 attend le lot des comptes (V478), donc la PR #141.

### 10.8 Sources de la tranche 2

- Fonctions lues : `eam_order_costs`, `eam_order_extra`, `eam_move_parts`, `eam_confirm`, `eam_request_purchase`, `defer_gl_transfer`, déclencheur `trg_eam_requisition_line_section`.
- Tables : `gl_journal_source_map`, `gl_transfer_links`, `fiscal_modules`, `stock_movements`.
- Écrans (code seulement) : `src/components/maintenance/orders/OrderPanel.tsx`, `src/pages/GLTransactions.tsx`.
- Tests : `MaintenanceAuditProfondIT` ; parcours 111 à 145.

## 11. Réalisation de D8 et D10 (V478)

Branche `feature/gl/maintenance-concordance`. Aucun fichier ni aucune fonction de la Maintenance n'est modifié : le lot ne fait que lire.

### 11.1 Ce qui est livré

| Élément | Contenu |
|---|---|
| `maintenance_gl_reconciliation(du, au)` | Une ligne par ordre et par nature (pièces, main-d'œuvre) : coût de l'ordre, montant au grand livre dans la période, montant en attente de passage, montant des écritures liées datées hors période, heures sans taux, motif de l'écart |
| `journal_entry_maintenance_orders(écriture)` | Les ordres liés à une écriture, par les liens existants |
| API | `GET /api/v1/gl/controls/maintenance-reconciliation?from=&to=` ; `GET /api/v1/gl/journal-entries/{id}/maintenance-orders` |
| Écran | Grand livre → Contrôle → Concordance : bloc « Maintenance : coût des ordres et grand livre », totaux par nature puis ordres à expliquer |
| Vue d'une écriture | Le numéro de l'ordre et la nature, en texte, dans l'aperçu de l'écriture et dans la fiche de l'écriture du journal |

### 11.2 Choix de conception

- **Rapprochement par les liens de pièce**, pas par la section : `stock_movements.journal_entry_id` et `eam_confirmations.labour_entry_id`. Il descend donc à l'ordre, même sans section (constat E11).
- **Côté Maintenance, les lignes datées** (sorties, retours, temps), pas le coût figé de l'ordre : la période a un sens.
- **La période s'applique aux deux côtés.** Une écriture liée mais datée hors période (clôture financière de l'ordre, contre-passation après clôture de période) n'est pas comptée au grand livre de la période : elle est montrée dans sa propre colonne et l'écart porte le motif `entry_other_period`. Défaut trouvé à la relecture : la première version comptait l'écriture quelle que soit sa date et affichait une concordance fausse.
- **Taux d'un temps** : le taux figé à la saisie ; sinon, comme sur l'ordre et à la clôture financière, le taux du poste de l'opération, ou le taux unique des opérations pour un temps saisi sur l'ordre entier. Second défaut trouvé à la relecture : la première version ignorait ce repli et aurait signalé un faux écart de montant.
- **Une écriture regroupée** (clôture financière) est répartie entre ses temps au prorata ; une contre-passation compte en négatif.
- **Lecture sous les droits de l'appelant.** Les coûts de la Maintenance restent masqués aux membres sans accès au module (décision D-D, V404) : la concordance leur est refusée, et la vue d'une écriture ne leur montre aucun ordre. **Conséquence à valider par le propriétaire : un comptable sans droit de Maintenance ne voit pas ce contrôle.** L'écran applique la même règle (module Maintenance actif, administrateur ou droit `maintenance.*`) : sinon le bloc est absent et aucune requête ne part.
- **Pas d'ajout à `gl_subledger_reconciliation`** : cet état compare un solde à une date avec un compte collectif. La Maintenance n'a pas de compte collectif ; sa concordance porte sur des flux d'une période.
- **Prestations non comparées** : leur charge est la facture fournisseur elle-même. Le traitement des avoirs n'a pas été vérifié.

### 11.3 Motifs d'écart

| Motif | État | Sens |
|---|---|---|
| `labour_not_posted` | Expliqué | Comptabilisation de la main-d'œuvre désactivée |
| `labour_awaiting_close` | Expliqué | Temps sans écriture alors que la comptabilisation est active : ils attendent la clôture financière |
| `periodic_inventory` | Expliqué | Inventaire intermittent |
| `no_rate` | Expliqué | Heures sans taux, valorisées nulle part |
| `pending_transfer` | Expliqué | Écritures en attente de passage |
| `entry_other_period` | Expliqué | Écritures liées datées hors de la période |
| `no_entry` | À examiner | Sortie sans écriture en inventaire permanent |
| `amount_differs` | À examiner | Montant de l'écriture différent du coût de l'ordre |

Le motif lit le réglage **actuel** de la société, pas son historique : après un changement de réglage, une ancienne ligne peut porter le motif du nouveau réglage.

### 11.4 Vérifications

| Vérification | Résultat |
|---|---|
| `GrandLivreMaintenanceIT` (pièces et retour, main-d'œuvre non comptabilisée puis comptabilisée, inventaire intermittent, passage différé, clôture financière datée d'un autre mois avec un temps sans taux figé, hors période, lien depuis l'écriture, refus sans accès Maintenance, autre société) | 1 test, vert |
| Parcours simulé `tests/e2e/gl-maintenance-concordance.spec.ts` (navigateur réel, données simulées : totaux, lignes à expliquer, période inversée, 1440 et 390 px sans défilement horizontal, bloc absent sans le module Maintenance) | 3 tests, verts |
| `SchemaMigrationIT`, `CompanySetupIT`, `IsolationSocietesIT`, `OpenApiContractIT`, `LedgerApiIT`, `MaintenanceAuditProfondIT` | 61 tests, verts |
| Jumelles Flyway / Supabase | 344 paires |
| Client : `tsc`, traductions (fr, en), lint, tests unitaires de la logique | Verts |

### 11.5 Non fait

- **Aucun parcours connecté** (écran → API → base) : l'écran est prouvé avec des données simulées, le calcul par le test d'intégration. Fait ensuite, avec V479 (section 12.3).
- **Le client ne doit pas aller au nuage avant V478** : sans la fonction, le bloc affiche une erreur.
- **Le lien cliquable vers l'ordre** : la page des ordres n'accepte pas d'adresse qui ouvre un ordre. Il faut modifier un écran de la Maintenance ; il part avec D9.
- Cas non testés : contre-passation datée du jour après clôture de période (même mécanisme que la clôture financière, testée) ; écriture d'origine regroupée par le passage au grand livre (statut « consolidée »).
- Le test n'a pas été vu rouge avant la migration : sans elle, les fonctions n'existent pas.
- D9 et D13 restent à faire. D12 est fait avec V479 (section 12). D11 est close sans code (décision « accepter »).

## 12. Réalisation de D1 à D6 (V479)

Branche `feature/gl/maintenance-comptes`, empilée sur la PR de V478. Aucune fonction de la Maintenance n'est redéfinie. Deux de ses écrans sont modifiés : la page des paramètres et la carte « Préventif et clôture ».

### 12.1 Ce qui est livré

| Élément | Contenu |
|---|---|
| Rôles comptables | `MAINTENANCE_LABOUR` (charge), `MAINTENANCE_ABSORPTION` (produit), `MAINTENANCE_PARTS` (charge), module `MNT`, tous **facultatifs** |
| `posting_roles.optional`, `account_types` | Un rôle facultatif sans compte ne manque pas. La nature attendue est une donnée, pas du code |
| Contrôle de nature | Refus `QG050`, avec le message de la base, seulement quand le compte **change** |
| Miroir | Deux déclencheurs tiennent égaux les rôles et les colonnes de `eam_settings`. Les écritures de la Maintenance lisent toujours `eam_settings` |
| Reprise | Les comptes déjà choisis dans `eam_settings` deviennent des rôles. Aucun compte n'est créé ni proposé |
| API | `DELETE /api/v1/accounting/posting-accounts/{role}` (rôle facultatif seulement) ; les refus `QGxxx` rendent 422 avec leur message |
| Écran | Maintenance → Paramètres → « Comptabilisation » : comptes et passage au grand livre. La carte « Préventif et clôture » montre les comptes sans les saisir |

### 12.2 Changement de droit

Sur l'écran, seul l'**administrateur de la société** change ces comptes, comme pour tous les rôles comptables. Avant, `maintenance.settings` et `accounting.chart` suffisaient. La fonction `eam_save_settings` accepte encore ces deux droits.

### 12.3 Vérifications

| Vérification | Résultat |
|---|---|
| `GrandLivreMaintenanceIT` (rôles, nature, miroir dans les deux sens, journal, retrait) | 2 tests, verts |
| `AccountingSetupApiIT` (nature refusée avec message, retrait, rôle obligatoire refusé, retrait refusé sans le rôle administrateur) | 7 tests, verts |
| `MaintenanceEamCompletIT`, `MaintenanceAuditProfondIT`, **non modifiés** | 27 tests, verts |
| Migration depuis une base vide par Flyway, au démarrage de l'API | V479 appliquée |
| Reprise répétée sur une base en V478 avec des réglages existants : comptes corrects, compte de mauvaise nature, pièces seules, compte inactif | Appliquée ; 8 rôles repris, aucun réglage modifié |
| Parcours simulé `maintenance-comptabilisation.spec.ts`, 1440 et 390 px | 2 tests, verts |
| **Parcours connecté** `150-gl-maintenance.spec.ts` (D12) : 2 pièces à 2 500 et 1,5 h à 5 000 donnent DR 6058 / CR 311 pour 5 000 et DR 6248 / CR 7248 pour 7 500, aucun écart de concordance pour l'ordre | Vert, sur site seulement |

### 12.4 Constats du parcours connecté, non corrigés (fonctions de la Maintenance et des Stocks)

- L'écriture d'une sortie de pièces a pour libellé « Sortie de stock — maintenance », **sans le numéro de l'ordre**. La recherche du journal par numéro d'ordre ne trouve donc que la main-d'œuvre. Le détail de l'écriture nomme bien l'ordre (V478).
- Le libellé de la main-d'œuvre se termine par un **identifiant technique** (celui de l'utilisateur) au lieu d'un nom.

### 12.5 Reste à faire

- Faire valider les natures de comptes (D3) par l'expert-comptable.
- D9 et D13. Les deux constats du 12.4 peuvent partir avec D9.
- Le client ne doit pas aller au nuage avant V479 : la lecture des rôles demande la colonne `optional`.
