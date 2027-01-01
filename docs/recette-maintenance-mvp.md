# Recette du MVP Maintenance (EAM) — traçabilité des 25 UAT

Mandat : `docs/impove/MVP_EAM/QERP_EAM_MVP_START.md` §8. PR #38 (fusionnée le 11/12/2026), migrations V265–V270 ;
finition sur `module/maintenance-finition`. État au 16/12/2026. Environnements : poste local, API Java + PostgreSQL 18.6
(sur site) ; projet nuage du propriétaire `ymomubgdhufwtbsqqnas` (V265–V270 appliquées le 11/12/2026, société de test
« E2E QUOREICH (société de test) »). Matrice des 80 capacités P0 : `docs/maintenance-matrice-p0.md`.

Légende :
- **Couvert** : un test automatisé exécuté et vert prouve le résultat attendu.
- **Partiel** : une partie seulement est prouvée ; le reste est indiqué.
- **Non testé** : aucune preuve possible aujourd'hui ; la raison est indiquée.

Preuves :
- `CorrIT` = `services/api/src/test/java/com/quoreich/qerp/MaintenanceCorrectiveIT.java` ;
- `EamIT` = `MaintenanceEamCompletIT.java` (même dossier) ;
- `P1xx` = parcours `tests/e2e/parcours/1xx-maintenance-*.spec.ts`, joué sur site (`npm run test:e2e:sur-site`).

| UAT | Scénario | Preuve | État |
|---|---|---|---|
| UAT-EAM-01 | Création équipement depuis classe | `EamIT` « objets : classe et caractéristiques… » ; P116 | Couvert |
| UAT-EAM-02 | Installation et démontage | `EamIT` « objets : … montage sans chevauchement » ; P114 | Couvert |
| UAT-EAM-03 | Notification smartphone | `CorrIT` « parcours corrigé » (auteur et équipement enregistrés) ; P111 ; P125 (anomalie déclarée à 390 px, dialogue contenu dans l'écran) | Couvert |
| UAT-EAM-04 | OT depuis notification | `CorrIT` « parcours corrigé » (titre, priorité, équipement hérités ; notification « converted ») ; P111 | Couvert |
| UAT-EAM-05 | Préparation gamme | `EamIT` « gammes : versions libérées… application à l'ordre » ; P115 | Couvert |
| UAT-EAM-06 | Réservation et consommation | `CorrIT` (mouvements `stock_movements` des sorties et retours) ; `EamIT` « planification… » (réservation) ; P111 | Couvert |
| UAT-EAM-07 | Besoin résiduel | `EamIT` « planification : … demande d'achat sans doublon » | Couvert |
| UAT-EAM-08 | Maintenance calendaire | `EamIT` « préventif… simulation » ; P113 | Couvert |
| UAT-EAM-09 | Maintenance compteur | `EamIT` « préventif et conditionnel : compteur, appel unique » ; P113 | Couvert |
| UAT-EAM-10 | Dépassement seuil | `EamIT` « … alerte qualifiable » | Couvert |
| UAT-EAM-11 | Conflit Production–EAM | `EamIT` « planification : capacité, conflits » (conflits internes à la maintenance) | Non testé : le module Production n'existe pas. |
| UAT-EAM-12 | Replanification | `EamIT` « … report motivé » ; P113, P119 | Couvert |
| UAT-EAM-13 | Baseline | `EamIT` « … référence figée » et « V270 : … approbation » ; P119, P126 | Couvert |
| UAT-EAM-14 | Exécution mobile | `EamIT` « … checklist exigée » ; P111 ; P125 (contrôles saisis et photo jointe à 390 px, sans débordement) | Couvert |
| UAT-EAM-15 | Confirmation partielle / finale | `CorrIT` « parcours corrigé », « contre-passation des temps » | Couvert |
| UAT-EAM-16 | Clôtures | `EamIT` « coûts, clôture financière distincte » ; P111 | Couvert |
| UAT-EAM-17 | Coûts | `EamIT` « coûts… » (pièces et temps repris des transactions) | Couvert |
| UAT-EAM-18 | Downtime | `EamIT` « V270 » (indisponibilité plafonnée par jour au temps d'ouverture) | Partiel : pas de module Arrêts ; pannes déclarées à la main. |
| UAT-EAM-19 | KPI | `EamIT` « … indicateurs « non disponible » » | Couvert |
| UAT-EAM-20 | Multisociété | `CorrIT` « isolation, droits et module » ; `EamIT` « isolation et droits » ; `IsolationSocietesIT` | Couvert |
| UAT-EAM-21 | SoD | `CorrIT` « libération par un tiers » ; `EamIT` « V270 » (auteur du planning figé refusé) | Couvert |
| UAT-EAM-22 | Concurrence / idempotence | `CorrIT` « idempotence et concurrence » | Couvert |
| UAT-EAM-23 | Responsive / accessibilité | P125 (390 px, aucun débordement) ; Gantt déplaçable au clavier ; P127 : audit axe-core (WCAG 2.0 / 2.1 / 2.2, A et AA) des 14 pages et onglets du module, 0 violation le 16/12/2026 après correction du contraste de `--muted-foreground` et des noms accessibles des boutons d'export | Couvert (contrôle automatique ; pas de test avec lecteur d'écran). |
| UAT-EAM-24 | Cloud / On-Premise | Parcours 111 à 126 sur site ; les mêmes 16 parcours dans le nuage le 16/12/2026 : 17/18 au premier passage, l'échec (122, onglet changé en différé sous le dialogue) corrigé dans le test puis 4/4 | Couvert. |
| UAT-EAM-25 | Non-régression | `npm test` 1297/1297 ; IT Java 42/42 ; `design:check`, `i18n:check`, `security:check`, `db:check-twins` ; CI de la PR #38 | Couvert localement ; CI à confirmer. |
| UAT-EAM-26 | Main-d'œuvre au mois des travaux (D-A, V405) | `MaintenanceAuditProfondIT.mainOeuvreAuMoisDesTravaux` (technicien, taux figé, contre-passation, période close, clôture sans double écriture, réglage « à la clôture ») | Couvert par IT ; écran et parcours non exercés. |
| UAT-EAM-27 | Section par défaut sur l'équipement (D-B, V404) | `MaintenanceAuditProfondIT.sectionParDefautEquipement` | Couvert par IT ; champ de la fiche non exercé à l'écran. |
| UAT-EAM-28 | Coûts masqués sans droit Maintenance (D-D, V404) | `MaintenanceAuditProfondIT.coutsReservesAuxDroits` (magasinier : 0 ligne `eam_*`, réservations visibles) | Couvert par IT ; API REST du nuage non exercée. |

Bilan : 23 couverts (dont UAT-25 localement), 1 partiel (UAT-18), 1 non testé (UAT-11) ; UAT-26 à 28 ajoutés le 20/12/2026, couverts par IT seulement.

Les cibles de performance de NFR.yaml (p95 300 ms, etc.) n'ont pas été mesurées.

## Ce qui reste pour clore la recette

1. UAT-11 et UAT-18 dépendent des modules Production et Arrêts, hors de ce lot.
2. Recette métier par le propriétaire.

## Corrections de l'audit 47 (19/12/2026, branche `module/maintenance-audit47`, non fusionnée, non déployée)

| Écart | Correction | Preuve | État |
|---|---|---|---|
| EAM-1 | V350 : compte des pièces consommées choisi dans les paramètres ; section analytique de l'ordre sur la charge | `EamIT.piecesConsommeesCompteEtAnalytique` | Couvert (IT) |
| EAM-2 | V351 : un compte remplacé dans le plan est reporté dans le paramétrage | `EamIT.compteRemplaceSuiviParLeParametrage` | Couvert (IT) |
| EAM-3 | Module traduit en anglais (catalogue `maintenance`, 910 clés) | `maintenance-keys.test.ts`, `npm run i18n:check` | Couvert : Vitest, et parcours `128-maintenance-anglais` sur site (six écrans, aucun texte non traduit ; « En développement » et « Ouvrir les transactions » corrigés) |

Parcours 111 à 127 non rejoués sur une pile qui porte V350 et V351.

Documentation : guide utilisateur [français](guides/guide-utilisateur-maintenance.md) et [anglais](guides/user-guide-maintenance.en.md), documentation technique [maintenance-technique.md](maintenance-technique.md), fiche de réception métier [guides/maintenance-reception-metier.md](guides/maintenance-reception-metier.md).

## Lien avec les Arrêts et les Stocks (01/01/2027, V741 et V744, non déployé)

Classes A, B, C et « Non classée », avis de panne selon la classe, alerte de panne, indicateurs sur les totaux : couverts par `DowntimeAvisSelonClasseIT`, `StocksAlertesIT` et le parcours `176-arrets-maintenance-stocks`. UAT-18 se joue avec le scénario de [recette-arrets.md](recette-arrets.md). Recette du propriétaire à faire.
