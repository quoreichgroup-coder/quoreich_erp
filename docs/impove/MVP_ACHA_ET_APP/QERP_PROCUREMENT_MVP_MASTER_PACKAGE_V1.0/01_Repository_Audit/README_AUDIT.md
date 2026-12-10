# QUOREICH GROUP — QERP PROCUREMENT REPOSITORY AUDIT PACKAGE V1.0

PRC-MVP-00.07 — 9 décembre 2026

Baseline : `e5bcd15851dd21c6194b047c8e3fbe879736e4cd` — `module/achats-tec`.

**Consolidation avec réserves, non autorisation d’implémentation.** Les rapports complets 00.01–00.05 ne sont pas récupérés. Les preuves détaillées ci-dessous proviennent de 00.06; le registre R06 et le document initial sont conservés. Aucun code modifié.

## GAP R07
| id | intitule | priorite | statut | origine |
| --- | --- | --- | --- | --- |
| GAP-001 | Baseline documentaire dépassée | P0 | Baseline Git identifiée |  |
| GAP-002 | PR #23 non fusionnée | P0 | Ouverte; CI 4/4 | L1 |
| GAP-003 | PR #26 non fusionnée | P0 | Ouverte; CI 4/4 | L2 |
| GAP-004 | Trésorerie codée en dur | P0 | Ouvert; source Treasury à réutiliser | A2 |
| GAP-005 | Mode de paiement fixe | P0 | Ouvert | A2 |
| GAP-006 | Balance âgée incorrecte | P0 | Test HTTP 200 insuffisant | A1 |
| GAP-007 | Reprise des dettes | P0 | Recette sans nouvelle charge requise | A3 |
| GAP-008 | Délégation des approbations | P0 | Ouvert | A4 |
| GAP-009 | Droits de consultation | P0 | Ouvert; AUD-01 historique | A5 |
| GAP-010 | Documentation obsolète | P1 | Ouvert |  |
| GAP-011 | Déploiement des migrations | P0 | 5 jumelles; application non certifiée | L3 |
| GAP-012 | Résultats CI définitifs | P0 | 8/8 jobs verts; stabilité restante | L1,L2 |
| GAP-013 | Pagination incomplète | P1 | Risque; limite projet non vérifiée | A11 |
| GAP-014 | Catégorie TEC unique par dossier | P2 | V205 à réconcilier |  |
| GAP-015 | Piste d’audit AP | P1 | Ouvert | A6 |
| GAP-016 | Paramètres sans effet | P1 | Couverture à compléter | A8 |
| GAP-017 | Contrats intermodules | P1 | Contrats détaillés à récupérer |  |
| GAP-018 | Parité Cloud / On-premise | P0 | CI SQL verte; recette réelle restante | L3 |
| GAP-019 | Performance fournisseurs | P1 | Tests livraison; paiement à vérifier | A7 |
| GAP-020 | Analyse et prévisions | P1 | Tests unitaires; écrans à vérifier | A9 |
| GAP-021 | Référence facture | P0 | Ouvert | A10 |
| GAP-022 | Ordonnancement RFQ | P2 | Diagnostic révisé; recette restante | A12 |
| GAP-023 | Gouvernance du double contrôle bancaire | P0 proposé | Proposition non arbitrée |  |

## Preuves GitHub
| path | lignes | constat | url |
| --- | --- | --- | --- |
| .github/workflows/ci.yml | 29-32;79;85;92;96;103-112;143;187;220;226 | CI, tests, migrations, budget, Docker | https://github.com/quoreichgroup-coder/quoreich_erp/blob/e5bcd15851dd21c6194b047c8e3fbe879736e4cd/.github/workflows/ci.yml |
| .github/workflows/deploy-supabase.yml | 24-35;51-57;65-73;109-112 | Staging automatique, production manuelle, dry run | https://github.com/quoreichgroup-coder/quoreich_erp/blob/e5bcd15851dd21c6194b047c8e3fbe879736e4cd/.github/workflows/deploy-supabase.yml |
| .github/workflows/livraison.yml | 20-23;37;67-70;97-104 | Livraison | https://github.com/quoreichgroup-coder/quoreich_erp/blob/e5bcd15851dd21c6194b047c8e3fbe879736e4cd/.github/workflows/livraison.yml |
| .github/workflows/parcours-nocturnes.yml | 15-17;31;86-90 | Recette nocturne | https://github.com/quoreichgroup-coder/quoreich_erp/blob/e5bcd15851dd21c6194b047c8e3fbe879736e4cd/.github/workflows/parcours-nocturnes.yml |
| services/api/src/test/java/com/quoreich/qerp/ProcurementApiIT.java | 71-110;113-159 | Cycle achats, isolation, quantités | https://github.com/quoreichgroup-coder/quoreich_erp/blob/e5bcd15851dd21c6194b047c8e3fbe879736e4cd/services/api/src/test/java/com/quoreich/qerp/ProcurementApiIT.java |
| services/api/src/test/java/com/quoreich/qerp/PayableApiIT.java | 72-95;99-140 | Double contrôle bancaire, isolation, aging HTTP 200 | https://github.com/quoreichgroup-coder/quoreich_erp/blob/e5bcd15851dd21c6194b047c8e3fbe879736e4cd/services/api/src/test/java/com/quoreich/qerp/PayableApiIT.java |
| src/lib/__tests__/procurement-reporting.test.ts | 16-38 | Dépenses et livraison | https://github.com/quoreichgroup-coder/quoreich_erp/blob/e5bcd15851dd21c6194b047c8e3fbe879736e4cd/src/lib/__tests__/procurement-reporting.test.ts |
| tests/e2e/parcours/20-achats.spec.ts | 30-32;61-144;147-176 | Cycle achats et SoD | https://github.com/quoreichgroup-coder/quoreich_erp/blob/e5bcd15851dd21c6194b047c8e3fbe879736e4cd/tests/e2e/parcours/20-achats.spec.ts |
| tests/e2e/sur-site/30-achats-sur-site.spec.ts | 20;40-55;58-133 | API locale, sur-réception, absence appels Cloud | https://github.com/quoreichgroup-coder/quoreich_erp/blob/e5bcd15851dd21c6194b047c8e3fbe879736e4cd/tests/e2e/sur-site/30-achats-sur-site.spec.ts |
| scripts/i18n/verifier-budget-entree.mjs | 3-20 | Budget gzip | https://github.com/quoreichgroup-coder/quoreich_erp/blob/e5bcd15851dd21c6194b047c8e3fbe879736e4cd/scripts/i18n/verifier-budget-entree.mjs |
| package.json | 20-31 | Commandes QA | https://github.com/quoreichgroup-coder/quoreich_erp/blob/e5bcd15851dd21c6194b047c8e3fbe879736e4cd/package.json |

## CI et livraison
PR #23 et #26 ouvertes, 4/4 jobs chacune. [CI #23](https://github.com/quoreichgroup-coder/quoreich_erp/actions/runs/48407957912), [CI #26](https://github.com/quoreichgroup-coder/quoreich_erp/actions/runs/48408905320). V186/V187/V188/V204/V205 jumelles identifiées; application non certifiée. Budget 278,3 Ko gzip; contrôle vert, mesure exacte inconnue. L4 reste à vérifier. Ruleset main actif 28181257; détail non certifié.

## Protected Core
- Fiche fournisseur et double contrôle RIB
- Demandes, approbations, commandes
- Réceptions partielles et totales, services, non-stockés
- Factures à lignes et rapprochement à trois
- Comptabilisation achats TVA fournisseurs et 408 optionnel
- Règlements, annulations, avances, avoirs, retours
- Retenues paramétrables
- Devises BCEAO et écarts de change
- RFQ et comparatif
- Imports et frais d’approche
- Impressions et responsive
- Vitest, Java, PostgreSQL, Playwright
- Migrations jumelles Flyway/Supabase
- CI, Docker non-root, budget D-I18N-011
- Recette nocturne et séparation staging/production
- Protection main et isolation API locale

Les acquis métier sont rapportés par l’audit initial, non requalifiés intégralement sur la baseline.

## Contrats intermodules
| module | frontiere | preuve |
| --- | --- | --- |
| GL | Ecritures achats TVA AP, 408 optionnel; réconciliation à date | Historique audit; contrat détaillé manquant |
| Treasury | Disponibilité réelle et règlements; aucune trésorerie fictive | GAP-004/005; contrat détaillé manquant |
| Inventory | Réceptions, retours, coût de revient; éviter double mouvement | Audit initial; contrat détaillé manquant |
| Budget | Engagements et contrôle budgétaire optionnel | Classes de tests identifiées; contrat non certifié |
| Fixed Assets | CAPEX et acquisition; éviter double immobilisation | Dépendance à arbitrer; preuve non récupérée |
| EAM | Besoins et achats maintenance | Dépendance à arbitrer |
| Production / Downtime | Besoins matières et services; éviter duplication | Dépendance à arbitrer |
| Sales | Réglages internationaux communs P14 approche B | Décision historique audit initial |
| Fiscalité / Devises | Retenues, TVA, BCEAO, change, douane | Audit initial; validation professionnelle |
| Documents / Analytique | Pièces jointes, dimensions et ventilation | Parcours 104 et 92 identifiés; contrat non certifié |
| IAM | Permissions centrales, RLS, SoD, délégation | GAP-008/009/023; détail 00.04 manquant |

## Réserves
| id | texte |
| --- | --- |
| RES-QA-001 | Historique des tests instables |
| RES-QA-002 | Nombre exact de tests |
| RES-QA-003 | Couverture du code |
| RES-QA-004 | Valeur gzip exacte |
| RES-QA-005 | Historique recettes nocturnes inaccessible |
| RES-QA-006 | Historique déploiements inaccessible |
| RES-QA-007 | Migrations staging effectives |
| RES-QA-008 | Migrations production effectives |
| RES-QA-009 | Versions On-premise |
| RES-QA-010 | Parité fonctionnelle complète |
| RES-QA-011 | Détail ruleset et exceptions |
| RES-QA-012 | Approbateurs environnements |
| RES-QA-013 | Ordre de fusion et dépendances PR |
| RES-QA-014 | Tests de charge |
| RES-QA-015 | Restauration et rollback |
| RES-QA-016 | Textes normatifs MASTER SGF QBMG et Gates non récupérés intégralement |
| RES-QA-017 | Rapports originaux 00.01–00.05 incomplets; chemins et lignes non récupérés non inventés |
| RES-QA-018 | L4 complément local non committé à vérifier |
| RES-QA-019 | Validation professionnelle fiscalité douane et comptes |
| RES-QA-020 | Tests intrusion non exécutés |

## Décisions historiques
D1 oui, P12 et P13 MVP, P14 MVP approche B (8 décembre). D2–D5 et autres propositions restent non arbitrées. D-AP-001 non validée, aucune conversion automatique.

## Roadmap proposée
| id | titre | statut |
| --- | --- | --- |
| PRC-MVP-01 | Benchmark & Gap Analysis | proposé |
| PRC-MVP-02 | Strategic Vision & MVP Scope | proposé |
| PRC-MVP-03 | Supplier Master Data & Onboarding | proposé |
| PRC-MVP-04 | Supplier Qualification & Risk | proposé |
| PRC-MVP-05 | Purchase Requisitions & Budget | proposé |
| PRC-MVP-06 | RFQ Tendering & Supplier Selection | proposé |
| PRC-MVP-07 | Contracts & Purchase Orders | proposé |
| PRC-MVP-08 | Goods & Services Receipts | proposé |
| PRC-MVP-09 | Invoice Matching & AP Coordination | proposé |
| PRC-MVP-10 | International Procurement & Landed Cost | proposé |
| PRC-MVP-11 | Workflow RBAC RLS SoD | proposé |
| PRC-MVP-12 | Cross-Module Integration | proposé |
| PRC-MVP-13 | UI/UX & Responsive | proposé |
| PRC-MVP-14 | Technical Architecture & Security | proposé |
| PRC-MVP-15 | Reporting KPI & Spend Analytics | proposé |
| PRC-MVP-16 | Migration Performance & Scalability | proposé |
| PRC-MVP-17 | QA & Operational Readiness | proposé |
| PRC-MVP-18 | MVP Prioritization & Roadmap | proposé |
| PRC-MVP-19 | Strategic Closure & Master Package | proposé |

## Gouvernance
Reuse First, Protected Core, MASTER, SGF, QBMG, Gate A et Gate B. Aucun changement, merge, push, migration, relance CI ou déploiement autorisé par ce document. Chaque arbitrage doit être explicitement validé; exigences atomiques utiles, sans quota artificiel; checkpoint tous les cinq arbitrages.

## Critères de sortie historiques
Voir section 8 de SOURCE_AUDIT_2026-12-08.md : réconciliation GL, données réelles, délégation traçable, reprise sans charge, parcours Cloud et sur site.
