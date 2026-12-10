# Stabilisation RH et Paie — audit et plan

**But :** achever le module RH et Paie comme Ventes, Achats, Grand livre, Trésorerie et Stocks : documents imprimés
conformes, listes en cartes sur téléphone, régressions navigateur, revue finale. Le module n'a reçu aucune revue
finale depuis le lot V148–V154.

**Périmètre :** `src/pages/{Employees,Hr*,PayrollRuns}.tsx`, `src/components/{Hr*,Employee*,Payroll*}.tsx`,
`src/hooks/use-hr-*.ts`, `src/lib/{payroll-*,hr-*}.ts`. Aucun fichier partagé avec le lot Stocks en cours chez Codex
(`output/stocks-catalogue-implementation`) : ne pas modifier `document-pdf*.ts`, `CommercialLinesEditor`,
`DocumentLinesEditor`, `BulkSelection`, ni les catalogues i18n `common` / `documents`.

**Branche :** `stabilisation/rh-paie`, construite sur `stabilisation/v156-v166` (PR #18).

## Audit du 2 décembre 2026 (lecture du code)

| Domaine | Constat | Gravité |
|---|---|---|
| Portée des données | Clés de cache `[clé, tenantId, source]` partout ; registres paginés par 500 jusqu'à épuisement. | Conforme |
| Design system | `design:check` : 0 anomalie ; 10 / 10 pages avec `PageHeader`. | Conforme |
| D1 — récapitulatif de paie PDF | `payroll-recap-pdf.ts` écrit `●`, `○`, `→`, `⚠` et `toLocaleString("fr-FR")` (U+202F) sans `pdfSafe` : la police PDF standard les imprime mal. | Important |
| D2 — bulletin de paie | En-tête : nom, période, date, devise. Manquent matricule, emploi, date d'entrée, connus de la fiche salarié. | Important |
| D3 — listes sur téléphone | 0 des 17 tableaux RH en cartes (`Table.mobileColumns`) sous 768 px. | Important |
| D4 — régressions | Aucun test navigateur responsive ni impression RH (seul le parcours 95). | Important |
| i18n | 1 page RH sur 10 traduite. | Phase 1B, hors lot |

Décisions réglementaires toujours en attente (fiche 32 §F) : barèmes CNSS / IUTS, charges de famille, déclarations.
Ce lot n'invente aucune valeur légale.

## Tâches

1. **Documents (D1, D2).** Tests rouges : texte du récapitulatif passé par `pdfSafe`, bulletin avec matricule, emploi
   et date d'entrée. Corriger, rendre les PDF en image et les relire.
2. **Cartes sur téléphone (D3).** `mobileColumns` sur les listes documentaires (salariés, cycles, lignes de paie,
   paiements, temps et absences, rapports) ; les grilles de saisie gardent leurs colonnes (charte, §11).
3. **Régressions (D4).** `tests/e2e/rh-paie-responsive.spec.ts` (pages et onglets à 320 / 390 / 768 / 1440 px,
   données aux libellés longs) et `rh-paie-impressions.spec.ts` (bulletin, récapitulatif, registre).
4. **Vérification et livraison.** Tests unitaires, typage, lint, build, `design:check`, CI ; fiche
   `docs/audit-erp/40-rh-paie-stabilisation.md`. Aucune migration prévue ; aucun déploiement.
