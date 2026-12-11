# Recette du MVP Maintenance (EAM) — traçabilité des 25 UAT

Mandat : `docs/impove/MVP_EAM/QERP_EAM_MVP_START.md` §8. Branche `module/maintenance` (PR #38), migrations V250–V255.
État au 11/12/2026. Environnement : poste local, API Java + PostgreSQL 18.6 (sur site). **Rien n'est déployé dans le
nuage** : aucune preuve nuage n'existe.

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
| UAT-EAM-03 | Notification smartphone | `CorrIT` « parcours corrigé » (auteur et équipement enregistrés) ; P111 ; P125 (pages à 390 px) | Partiel : la notification n'est pas créée pendant le parcours à 390 px. |
| UAT-EAM-04 | OT depuis notification | `CorrIT` « parcours corrigé » (titre, priorité, équipement hérités ; notification « converted ») ; P111 | Couvert |
| UAT-EAM-05 | Préparation gamme | `EamIT` « gammes : versions libérées… application à l'ordre » ; P115 | Couvert |
| UAT-EAM-06 | Réservation et consommation | `CorrIT` (mouvements `stock_movements` des sorties et retours) ; `EamIT` « planification… » (réservation) ; P111 | Couvert |
| UAT-EAM-07 | Besoin résiduel | `EamIT` « planification : … demande d'achat sans doublon » | Couvert |
| UAT-EAM-08 | Maintenance calendaire | `EamIT` « préventif… simulation » ; P113 | Couvert |
| UAT-EAM-09 | Maintenance compteur | `EamIT` « préventif et conditionnel : compteur, appel unique » ; P113 | Couvert |
| UAT-EAM-10 | Dépassement seuil | `EamIT` « … alerte qualifiable » | Couvert |
| UAT-EAM-11 | Conflit Production–EAM | `EamIT` « planification : capacité, conflits » (conflits internes à la maintenance) | Non testé : le module Production n'existe pas. |
| UAT-EAM-12 | Replanification | `EamIT` « … report motivé » ; P113, P119 | Couvert |
| UAT-EAM-13 | Baseline | `EamIT` « … référence figée » et « V255 : … approbation » ; P119, P126 | Couvert |
| UAT-EAM-14 | Exécution mobile | `EamIT` « … checklist exigée » ; P111 (pièce jointe sur l'ordre) ; P125 | Partiel : checklist et preuves ne sont pas saisies à 390 px. |
| UAT-EAM-15 | Confirmation partielle / finale | `CorrIT` « parcours corrigé », « contre-passation des temps » | Couvert |
| UAT-EAM-16 | Clôtures | `EamIT` « coûts, clôture financière distincte » ; P111 | Couvert |
| UAT-EAM-17 | Coûts | `EamIT` « coûts… » (pièces et temps repris des transactions) | Couvert |
| UAT-EAM-18 | Downtime | `EamIT` « V255 » (indisponibilité plafonnée par jour au temps d'ouverture) | Partiel : pas de module Arrêts ; pannes déclarées à la main. |
| UAT-EAM-19 | KPI | `EamIT` « … indicateurs « non disponible » » | Couvert |
| UAT-EAM-20 | Multisociété | `CorrIT` « isolation, droits et module » ; `EamIT` « isolation et droits » ; `IsolationSocietesIT` | Couvert |
| UAT-EAM-21 | SoD | `CorrIT` « libération par un tiers » ; `EamIT` « V255 » (auteur du planning figé refusé) | Couvert |
| UAT-EAM-22 | Concurrence / idempotence | `CorrIT` « idempotence et concurrence » | Couvert |
| UAT-EAM-23 | Responsive / accessibilité | P125 (390 px, aucun débordement) ; Gantt déplaçable au clavier ; `npm run design:check` sans défaut maintenance | Partiel : pas d'audit WCAG 2.2 AA outillé. |
| UAT-EAM-24 | Cloud / On-Premise | Parcours sur site 111 à 126 | Non testé côté nuage : V250–V255 non déployées. |
| UAT-EAM-25 | Non-régression | `npm test` 1297/1297 ; IT Java 42/42 ; `design:check`, `i18n:check`, `security:check`, `db:check-twins` ; CI de la PR #38 | Couvert localement ; CI à confirmer. |

Bilan : 19 couverts (dont UAT-25 localement), 4 partiels, 2 non testés.

Les cibles de performance de NFR.yaml (p95 300 ms, etc.) n'ont pas été mesurées.

## Ce qui reste pour clore la recette

1. Déployer V250–V255 dans le nuage (accord du propriétaire), puis rejouer les parcours en mode nuage (UAT-24).
2. Parcours à 390 px : déclarer une notification, saisir la checklist et joindre une preuve (UAT-03, UAT-14).
3. Audit d'accessibilité outillé (UAT-23).
4. UAT-11 et UAT-18 dépendent des modules Production et Arrêts, hors de ce lot.
5. Recette métier par le propriétaire.
