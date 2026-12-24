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
