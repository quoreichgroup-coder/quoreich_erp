# QERP — RH & Paie : procès-verbal de réception du MVP

**Référence : HRP-ACCEPT-001 | Version 1.0 | 19 décembre 2026**

## 1. Décision

Le propriétaire du produit **prononce la réception formelle du MVP RH & Paie** et la **clôture du gel du périmètre** HRP-FREEZE-001 à la date du **19 décembre 2026**.

La réception est prononcée **avec réserves**. Les réserves sont listées au §5 et suivies dans [HRP_POST_MVP_BACKLOG.md](HRP_POST_MVP_BACKLOG.md). Elles ne bloquent pas la réception. Elles doivent être levées **avant la mise en production** des traitements de paie concernés.

La réception ne vaut pas autorisation de production (registre de gel §8). La production reste une décision distincte du propriétaire.

## 2. Périmètre réceptionné

Les 17 actions MVP-01 à MVP-17 du registre de gel (§3), le lot de clôture HRP-UI-01 à HRP-UI-07 (§9), le tableau de bord et les rapports RH.

| PR | Fusion | Date | Contenu |
|---|---|---|---|
| #50 | `b9fbf8a` | 17/12/2026 | MVP-15 : solde de tout compte par règles de société (V326) |
| #51 | `f10be81` | 17/12/2026 | Français et anglais, droits V329, guide utilisateur, présentation adaptative |
| #54 | `0503424` | 17/12/2026 | Registre de gel validé (HRP-FREEZE-001) |
| #55 | `f1e61bb` | 18/12/2026 | Lot de clôture : détails du salarié, listes paginées, référentiels, logo (V331) |
| #56 | `bfae50f` | 19/12/2026 | Logo de la société : suites de revue |
| #57 | `aa7d5c7` | 19/12/2026 | Fiche salarié après mouvement de salaire ; parcours de recette à 15 salariés (130) |
| #58 | `ab24555` | 19/12/2026 | Tableau de bord et rapports RH à la charte, tendances de paie (131) |

Migrations appliquées sur Supabase `ymomubgdhufwtbsqqnas` : V326, V329, V331 (registre `qerp_deploy.applied_migrations`).

## 3. Résultats de test

| Contrôle | Résultat | Où le relire |
|---|---|---|
| Intégration continue de la PR #58 (Client web, E2E simulés, API Java, Image de l'API) | 4/4 réussis sur `b5eb542` | PR #58 sur GitHub |
| Parcours nuage RH 95, 108, 109, 110 | Réussis | Registre de gel §9 ; [audit 44](../../audit-erp/44-rh-mvp-reception-technique.md) |
| Parcours sur site RH 95, 96, 108, 109, 110, 111, 129 (pile jetable, 18/12) | Réussis | Registre de gel §9 |
| Parcours 111 adaptatif (8 largeurs de 320 à 1 440 px, clavier) | Réussi, dont `/hr` et `/hr/reporting` le 19/12 (4/4) | `tests/e2e/parcours/111-rh-responsive.spec.ts` |
| Parcours 130 : recette à 15 salariés, cycles 2026-12 et 2027-01 comptabilisés, lots de virement et d'espèces clos | Réussi ; données **conservées** dans « E2E QUOREICH (société de test) » | `tests/e2e/parcours/130-rh-recette-15-salaries.spec.ts` |
| Parcours 131 : tableau de bord et rapports (1 280 et 390 px) | 3/3 réussis | `tests/e2e/parcours/131-rh-tableau-de-bord-rapports.spec.ts` |
| Tests unitaires du front (`VITEST_MAX_WORKERS=2`) | 1 332 / 1 335 ; les 3 échecs sont des dépassements de délai sur deux écrans Stocks non modifiés, verts en relance isolée | — |
| Tests d'intégration Java RH | `PayrollExitSettlementIT`, `PayrollExitPayoutIT`, `HrApiIT`, `RhReferentielsIT` réussis en CI | CI `api-java` |

Les montants des parcours et des tests sont **fictifs**. Ils prouvent le fonctionnement du logiciel, pas la conformité des taux.

Échecs hors périmètre RH relevés le 18/12 sur la pile sur site (parcours 61, 70, 91, 92, 99, 100, 107, 109, 110 d'éditions, 127) : décrits au registre de gel §9, sans lien avec le module RH.

## 4. Données de recette conservées

Société « E2E QUOREICH (société de test) », tenant `ae4b45e8-112f-414b-baee-97d0662a9aed` :

- 15 salariés EMP-00048 à EMP-00062, salaires fixés par mouvements approuvés au 01/12/2026 ;
- 47 salariés plus anciens rendus inactifs le 04/12/2026 ;
- cycle 2026-12 comptabilisé (54 lignes), cycle 2027-01 comptabilisé (15 lignes) ;
- lots de virement et d'espèces clos.

Comptes de recette : administrateur `e2e-lot3@quoreich-e2e.invalid`, approbateur `e2e-approbateur@quoreich-e2e.invalid`. Les mots de passe restent hors du dépôt (`QERP-backups/e2e-credentials.txt`).

## 5. Réserves

| Réserve | Élément du backlog | Bloque |
|---|---|---|
| Barème de l'indemnité de départ à saisir à partir du texte officiel (CCI 1974 art. 35 ou convention applicable)  ; ancienneté minimale et décompte des fractions d'année : paramétrables depuis V335 (PR #64, déployée le 19/12/2026), restent à saisir | PMV-01 (D-04) | Production du solde de tout compte |
| Jours par mois de la société à fixer et à saisir dans les deux réglages | PMV-02 (D-05) | Production du prorata et de l'indemnité de congés |
| Date de publication au JO et d'entrée en vigueur du Code du travail 2026 | PMV-03 | Production des sorties |
| Convention collective de chaque société cliente | PMV-04 | Production des sorties |
| HRP-UI-04 : rapport vide à reproduire avec le propriétaire. Le rapport a été refait le 19/12 (registre par période, parcours 131) | — | Rien ; à confirmer pendant la recette métier |

## 6. Conditions de mise en production

1. Réserves PMV-01 à PMV-04 levées, avec leurs critères de clôture.
2. Taux de cotisation et tranches IUTS saisis avec leur source datée et confirmés par une seconde personne (D-06).
3. Bulletins témoins approuvés et **deux cycles réceptionnés** sur la société cible ([fiche de réception](../../guides/rh-mvp-reception-metier.md)).
4. Accord distinct du propriétaire pour chaque déploiement sur une base métier.

## 7. Visa

| Rôle | Nom | Date | Décision |
|---|---|---|---|
| Propriétaire du produit | QUOREICH GROUP | 19/12/2026 | Réception formelle du MVP et clôture du gel, avec réserves (§5) |
