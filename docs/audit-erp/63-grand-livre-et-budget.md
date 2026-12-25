# 63. Grand livre et Budget

Audit du 24 décembre 2026, couple GL + Budget (règle du 21/12 : le GL avance avec un module auxiliaire).
Branche `feature/gl/budget`, base `main` `a5ed3a7c` (V473). Audit d'origine du module : `15-controle-budgetaire.md`.

## 1. Méthode

- **Lu** : dernière définition de chaque fonction budgétaire (V73, V77, V78, V79, V101, V105, V121, V161 à V165,
  V333, V472), API `modules/budget`, six pages `Budget*.tsx`, `use-budget-control.ts`, `budget-forecast.ts`, les
  quatre classes de test du Budget.
- **Vérifié par essai** : une classe d'essai Java jetable (non versionnée), sur une base neuve à V473, qui
  observe sans affirmer. Ses résultats sont cités « Essai ».
- **Références** : SAP Funds Management (contrôle de disponibilité, report des engagements), Sage 300 et X3
  (budgets par compte et section, engagements d'achat).

## 2. Ce qui fonctionne (lu, couvert par les tests existants)

- Réalisé = écritures comptabilisées, hors écriture de résultat, sens selon le compte, sous-comptes et
  sous-sections compris. Même filtre que le compte de résultat.
- Engagé = commandes approuvées à reçues, nettes des factures approuvées. Pré-engagé = demandes en cours.
- Cycle de vie : brouillon, soumis, approuvé par un tiers, révisé avec motif, clôturé. Un budget de contrôle par
  exercice.
- Sécurité : écritures directes limitées aux brouillons et aux droits `budget.*` ; fonctions internes retirées
  aux utilisateurs ; garde de module posée.
- API sur site : toutes les fonctions appelées par les écrans sont autorisées.

## 3. Écarts

### 3.1 Confirmés par essai

| N° | Écart | Essai |
|---|---|---|
| E1 | **Réception comptabilisée comptée deux fois.** Avec la comptabilisation à la réception, la valeur reçue est au réalisé et reste engagée jusqu'à la facture. | Budget 100 000, commande 80 000, reçu 20 000 : engagé 80 000 + réalisé 20 000, disponible 0 au lieu de 20 000. |
| E2 | **Commande qui reprend une demande refusée à tort.** Au contrôle de la commande, la demande d'origine reste pré-engagée. | Budget 10 000, demande approuvée 10 000, commande reprenant ses lignes : « Budget dépassé… 0 disponibles ». |
| E3 | **Ligne mère non contrôlée.** Dès qu'une ligne plus précise existe, seule celle-ci est contrôlée. | Ligne « 60 » 100 000 consommée à 95 000 par 605, ligne « 601 » libre : une commande de 50 000 passe en mode bloquant. |
| E4 | **Contrôle mensuel sans effet sur une ligne annuelle.** Aucun contrôle, aucun message. | Ligne annuelle de 1 000, contrôle au mois : commande de 50 000 acceptée sans avertissement. Au contrôle annuel, la même est refusée. |
| E5 | **Budget clôturé invisible.** La clôture retire la marque « contrôle », et la situation ne lit que le budget de contrôle. | Après `budget_close` : situation vide. |
| E6 | **Engagement non reporté.** Une commande de N reste engagée sur N ; sa facture de N+1 pèse sur N+1 sans engagement préalable. | Commande du 15/12/2050 : engagé 30 000 en 2050, rien en 2051. |

### 3.2 Lus dans le code, non essayés

| N° | Écart | Source |
|---|---|---|
| E7 | **Année civile en dur.** Le budget court du 1er janvier au 31 décembre, sans lien avec le calendrier fiscal. Une société à exercice décalé a un budget faux. | V77:290, V79:180 |
| E8 | **Exercice clos, budget encore révisable.** Ni la révision ni l'approbation ne regardent l'état de l'exercice. | V78:670 |
| E9 | **Transfert différé au GL.** Une facture approuvée libère l'engagé, mais son écriture « en attente » n'est pas au réalisé : la dépense disparaît jusqu'au lot. | V162:206, V121:400 |
| E10 | **Dépenses hors achats jamais contrôlées** : notes de frais, paie, amortissements, écritures manuelles. Elles sont seulement constatées au réalisé. | trois déclencheurs de contrôle seulement |
| E11 | **Aucune concordance Budget / grand livre.** Pas d'état des charges réalisées hors budget, pas d'accès aux écritures depuis une ligne. | `gl_subledger_reconciliation` ne cite pas le budget |
| E12 | **Facture sans commande** : comparée compte par compte sans cumul sous une même ligne ; rien d'enregistré en mode avertissement ; pas de dérogation en mode bloquant. | V105:1184 |
| E13 | **Dérogation sans plafond** : une commande dérogée peut être remontée ensuite. | V105:1163 |
| E14 | **Totaux d'écran** : une ligne sur une section mère et une sur sa fille s'additionnent. | `budget-forecast.ts`:48 |
| E15 | **Module Budget désactivé, blocage maintenu** : les déclencheurs ne regardent pas le module. | V73:358 |
| E16 | **Écrans non traduits** : six pages, `fr-FR` en dur à onze endroits. | `src/pages/Budget*.tsx` |

### 3.3 Hors périmètre, à coordonner avec les Achats (lot 2)

- Commande engagée sur le compte d'achats du fournisseur, facture réalisée sur le compte de la ligne.
- Avoir fournisseur toujours crédité au compte d'achats.
- Reliquat d'une commande reçue et facturée en dessous de son total : engagé sans fin (déjà relevé à l'audit 62).
- Demande convertie mais commande non approuvée : rien de réservé entre les deux.

## 4. Décisions proposées

| N° | Décision | Recommandation |
|---|---|---|
| D1 | Réception comptabilisée (E1) | La retirer de l'engagé dans `budget_committed` même. Projets relit alors cette règle sans correction propre. |
| D2 | Commande reprenant une demande (E2) | Au contrôle, ne pas compter la part de la demande reprise par la commande contrôlée. |
| D3 | Ligne mère (E3) | Contrôler toutes les lignes qui couvrent le compte, de la plus précise à la plus large, comme pour les sections. |
| D4 | Contrôle mensuel (E4) | Une ligne annuelle sert de repli quand aucune ligne mensuelle n'existe. |
| D5 | Budget clôturé (E5) et exercice clos (E8) | La situation lit le budget de contrôle, sinon le dernier budget clôturé de l'exercice. Révision et approbation refusées sur un exercice clos. |
| D6 | Exercice (E7) | Le budget suit les bornes de l'exercice fiscal du même code ; année civile seulement si la société n'a pas d'exercice. |
| D7 | Report des engagements (E6) | État « engagements à reporter » à la clôture de l'exercice, sans écriture. Le report automatique sur N+1 attend le geste « solder une commande » des Achats. |
| D8 | Transfert différé (E9) | Compter les écritures « en attente » au réalisé budgétaire : elles sont déjà une dépense acceptée. |
| D9 | Concordance (E11) | État « réalisé budgétaire, réalisé du grand livre, charges hors budget » par compte, et lien d'une ligne vers ses écritures. |
| D10 | Notes de frais (E10) | Contrôle à la soumission, selon le mode de la société (avertir ou bloquer). Paie et amortissements restent constatés. |
| D11 | Facture sans commande et dérogation (E12, E13) | Cumul par ligne de budget ; avertissement enregistré ; dérogation plafonnée au montant dérogé. |
| D12 | Écrans (E14, E16) | Totaux sans double compte des sections ; six pages traduites fr / en. |
| D13 | Module désactivé (E15) | Sans le module Budget, aucun contrôle ne bloque. |

## 5. Plan si les décisions sont acceptées

1. V474 : D1, D2, D3, D4 (calcul de l'engagé et du disponible, contrôle).
2. V475 : D5, D6, D8, D13 (exercice, budget clôturé, réalisé).
3. V476 : D7, D9, D10, D11 (états, notes de frais, facture sans commande, dérogation).
4. API, écrans et traduction (D12), parcours 90 à 94 étendus.
5. Tests : une classe `GrandLivreBudgetIT`, les quatre classes Budget, Projets, Achats ; parcours sur site.

## 6. Garde-fous

- Aucune fonction des Achats n'est modifiée sans ligne dans `COORDINATION-ACHATS-GL.md`.
- `budget_committed` est lu par Projets (V472) : tout changement est testé par `GrandLivreProjetsIT`.
- Aucun déploiement : V474 à V476 demanderont un accord nommé.

## 7. Non déterminé

- Existence, sur les bases réelles, de sociétés à exercice décalé, à réception comptabilisée ou à transfert
  différé. Elle fixe la gravité pratique de E1, E7 et E9.
- Effet de l'annulation d'une facture fournisseur approuvée sur l'engagé : aucun chemin trouvé.
- Les parcours 90 à 94 n'ont été lus que par extraits.

## 8. Réalisation (25/12/2026, décisions D1 à D13 acceptées le 24/12)

| Décision | Livré | Où |
|---|---|---|
| D1 | La réception comptabilisée (GRNI) sort de l'engagé : elle est déjà au réalisé. Projets relit la même règle, sans correction propre. | V474 `budget_committed`, `project_committed` |
| D2 | La commande qui reprend une demande approuvée ne compte pas deux fois : la part reprise est libérée au contrôle. | V474 `po_requisition_release`, `check_budget_on_po` |
| D3 | Toutes les lignes qui couvrent le compte sont contrôlées, de la plus précise à la plus large. | V474 `budget_availability` |
| D4 | Contrôle au mois : sans ligne mensuelle, la ligne annuelle sert de repli, mesurée sur l'exercice. | V474 `budget_availability` |
| D5 | La situation lit le budget de contrôle, sinon le dernier budget clôturé. Approbation, révision et validation d'une demande de révision refusées sur un exercice clos (QG024). | V474 `budget_reference` ; V475 `budget_assert_year_open` |
| D6 | Le budget « AAAA » suit l'exercice fiscal de code « AAAA » ou « AAAA-… » ; année civile si l'exercice n'existe pas. | V474 `budget_year_bounds`, `budget_year_of`, `guard_budget_line` |
| D7 | État « Engagements à reporter » d'un exercice. Aucune écriture. | V476 `budget_open_commitments` ; Rapports |
| D8 | Les écritures « en attente » de transfert comptent au réalisé budgétaire. | V475 `budget_actual` |
| D9 | Concordance par compte (grand livre, ligne de budget ou hors budget, en attente) et écritures d'une ligne, sous les droits de l'appelant. | V476 `budget_gl_reconciliation`, `budget_line_entries` ; Rapports, Transactions |
| D10 | Note de frais contrôlée à la soumission, sur réglage `control_expense_reports` (désactivé par défaut). Paie et amortissements restent constatés. | V476 `check_budget_on_expense_report` ; Paramètres |
| D11 | Facture sans commande : montants cumulés par ligne de budget, avertissement enregistré, dérogation possible. Une dérogation vaut pour le montant dérogé ; elle ne s'écrit que par `budget_override_document`. | V476 `check_budget_on_ap_invoice`, `guard_budget_override` |
| D12 | Totaux sans double compte d'une section mère et de sa fille. Six pages Budget en français et en anglais (espace `budget`, 505 clés). | `src/lib/budget-forecast.ts`, pages `Budget*` |
| D13 | Sans le module Budget actif, aucun contrôle ne bloque. | V475 `tenant_module_active` |

### Vérifications faites

- Java : `GrandLivreBudgetIT` (3 tests, chaque écart E1 à E6 reproduit puis corrigé, D5 à D13 couverts, dérogation d'une facture et d'une note de frais comprise) et 15 classes de non-régression (Budget ×4, Projets ×2, Achats ×3, notes de frais, API, schéma, modules, isolation, contrat) : 71 tests verts.
- Les trois migrations s'appliquent par Flyway sur une base vide (pile sur site reconstruite) ; 342 paires de jumeaux.
- Web : typage 0 erreur, lint 0 erreur, `i18n:check` cohérent, suite complète 327 fichiers et 1 855 tests verts (poste au calme, pile arrêtée), dont `BudgetPages.test.tsx` (11).
- Parcours sur site 90, 92, 93, 94 verts contre l'API Java en V476. Le 94 ouvre les deux nouveaux rapports et contrôle les huit écrans Budget à 390 px (aucun défilement horizontal).

### Non vérifié ou limité

- Le dialogue « écritures d'une ligne », la concordance avec des écritures réelles et la dérogation sur facture ou note de frais sont testés en composant et en base (`GrandLivreBudgetIT`), pas dans un parcours Playwright : les parcours Budget ne passent aucune écriture.
- D8 : l'écriture « en attente » du test est posée directement dans cet état ; le transfert différé réel (en attente, puis comptabilisée ou regroupée) n'est pas rejoué ici.
- Sous forte charge du poste (mémoire saturée), la suite web et les parcours échouent par délais ; rejoués au calme, ils sont verts.
- Anglais non relu par un tiers ; aucun parcours joué en anglais.
- Nuage : rien n'est déployé. Les chemins Supabase des nouveaux écrans ne sont pas exécutés.
- Exercice décalé : la base suit les bornes fiscales ; les graphiques mensuels gardent l'ordre janvier à décembre.
- Le report automatique des engagements sur N+1 attend le geste « solder une commande » des Achats (§3.3).

## 9. Tutoriel du propriétaire

1. **Régler le contrôle.** Budget → Paramètres → Contrôle : mode (désactivé, avertir, bloquer), niveau (exercice ou mois), et la case « Contrôler les notes de frais à la soumission ». Le budget suit l'exercice du calendrier fiscal.
2. **Lire la situation.** Budget → Transactions → « Engagé et disponible ». Disponible = budget − pré-engagé (demandes soumises ou approuvées, commandes en attente d'approbation) − engagé (commandes approuvées non facturées) − réalisé (écritures). Une réception comptabilisée passe de l'engagé au réalisé. Après la clôture du budget, la situation reste lisible, avec la mention « Budget clôturé ».
3. **Remonter au grand livre.** Cliquer le montant « Réalisé » d'une ligne : la liste des écritures s'ouvre, chaque pièce mène au journal. La mention « en attente » signale une écriture pas encore transférée.
4. **Contrôler la concordance.** Budget → Rapports → « Concordance grand livre » : charges et produits de l'exercice, couverts ou « Hors budget ». Une charge hors budget est une dépense que personne n'a budgétée.
5. **Traiter un dépassement.** En mode bloquant, la pièce est refusée avec la ligne de budget et le disponible. Trois issues : réduire la pièce, réviser le budget, ou « Autoriser le dépassement » (droit `budget.override`, motif obligatoire) sur la demande, la commande, la facture sans commande ou la note de frais. Si le montant augmente ensuite, la dérogation est à redemander.
6. **Clôturer l'exercice.** Avant la clôture, Budget → Rapports → « Engagements à reporter » : les commandes encore engagées pèseront sur l'exercice suivant à leur facturation. Après la clôture de l'exercice, son budget ne s'approuve plus et ne se révise plus.
7. **Suivre les dérogations.** Budget → Contrôle : toutes les pièces passées en dépassement, avec leur motif.

Ordre de déploiement : V474 à V476 avant le front. Les écrans Budget appellent `budget_open_commitments`, `budget_gl_reconciliation`, `budget_line_entries` et lisent `control_expense_reports`.

## 10. Réservation à la soumission (V477, 25 décembre 2026)

**Constat.** Rejeu du scénario de recette : une demande de 2 000 000, acceptée à sa soumission, n'était plus approuvable après une dérogation accordée à une autre demande. L'approbation recontrôlait la pièce contre un disponible que la dérogation avait consommé. Même défaut entre la soumission et l'approbation d'une commande, et un trou de réservation entre la conversion d'une demande et la soumission de sa commande.

**Décision du propriétaire : « SAP ».** Le contrôle de disponibilité ne porte que sur une hausse de consommation. Une pièce réserve le budget quand elle est soumise ; ses étapes suivantes ne recontrôlent rien tant que son montant ne monte pas.

**Règles depuis V477.**

| Moment | Effet sur le budget | Contrôle |
|---|---|---|
| Demande soumise | pré-engagée | oui |
| Demande approuvée | inchangé | non |
| Demande convertie, commande en brouillon | la demande reste pré-engagée | non |
| Commande soumise | la commande est pré-engagée, la demande libérée | seulement la part au-delà de la demande |
| Commande approuvée | passe du pré-engagé à l'engagé | non |

Le pré-engagé couvre donc les demandes soumises ou approuvées et les commandes en attente d'approbation. L'engagé reste : commandes approuvées, non encore facturées.

**Fonctions touchées.** `budget_precommitted`, `qerp_module_internal.po_requisition_release`, `check_budget_on_pr`, `check_budget_on_po`. Aucune table ni colonne modifiée. Les factures sans commande et les notes de frais n'étaient déjà contrôlées qu'à la soumission.

**Vérification.** `GrandLivreBudgetIT.reservationALaSoumission` : approbation après dérogation d'une autre pièce, conversion sans trou, commande reprenant sa demande malgré un disponible négatif, refus maintenu pour une commande nouvelle. Rejeu en base du scénario de recette dans les deux ordres.

**Garde-fou.** L'exemption d'une commande qui reprend sa demande ne vaut que si les demandes sont contrôlées à la soumission (`control_requisitions`). Sinon la demande n'a jamais été vérifiée, et la commande reste le point de contrôle (cas testé : commande de dix fois le budget, refusée).

**Attentes de tests modifiées.** `BudgetPreEngagementAnalytiqueIT` affirmait « convertie, commande en brouillon : rien n'est réservé » ; la demande reste maintenant réservée. `ControleBudgetaireIT` : la commande soumise par dérogation compte dans le pré-engagé, le disponible passe de 30 000 à −20 000.

**Source de la règle SAP.** La documentation SAP confirme deux points : une commande qui référence une demande réduit l'engagement de la demande, et le contrôle de disponibilité s'exerce à l'enregistrement de la commande (« How Purchase Order Commitments are Created », help.sap.com). Le principe « seule une hausse est contrôlée » n'y est pas écrit en toutes lettres : il est déduit de ces deux points et d'un retour d'utilisateur SAP. C'est une interprétation de la réponse « SAP » du propriétaire, à confirmer par lui.
