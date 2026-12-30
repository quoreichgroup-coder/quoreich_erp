# 76. GL + Production, et seconde lecture des modules (30/12/2026)

Statut : audit en cours, aucun code modifié. Le Scope Freeze n'est pas prononcé.

## 1. Production : méthode

Essais SQL en transactions annulées, sur une copie jetable au niveau V601, sous l'identité d'un administrateur de société.
Les essais tournent avec le propriétaire de la base : ils vérifient les calculs et les écritures, pas la RLS.
Les droits sont lus séparément dans le catalogue PostgreSQL. L'API et l'écran n'ont pas été rejoués.

## 2. Ce qui est juste

| Événement | Écriture observée |
|---|---|
| Sortie de composant | DR 6031 / CR 311, au coût moyen |
| Entrée du produit | DR 311 / CR 6031, au coût prévu |
| Clôture de l'ordre | écart -200 passé au stock, écriture datée |
| En-cours de fin de mois | DR 341 / CR 734, contre-passé le lendemain |

- Le stock et le grand livre concordent après sortie, entrée, retour d'entrée et clôture.
- Une écriture de mouvement de production ne se contre-passe pas depuis le grand livre (refus QG040).
- L'annulation d'un en-cours contre-passe ses deux écritures.
- L'en-cours entre dans « Stocks et encours » du bilan (BB).
- Aucune table Production n'est écrivable par un utilisateur ; aucune fonction n'est ouverte à `anon`.

## 3. Constats

| N° | Gravité | Constat | Preuve |
|---|---|---|---|
| P1 | Haute | Transfert sur demande : l'en-cours attend, sa contre-passation part au grand livre. `production_wip_reversal` manque dans `gl_transfer_sources`. | En-cours `pending` au 30/06, contre-passation `posted` au 01/07 |
| P2 | Haute | Annuler une entrée la retire au coût moyen du jour, pas à son coût d'origine. L'ordre garde la différence en en-cours. | Entrée 1 400, retrait 2 700, en-cours 1 550 pour 250 de matière |
| P3 | Moyenne | Un ordre dont le produit entré vaut plus que ses coûts est exclu de l'en-cours, sans alerte. | Net -1 300, aperçu vide |
| P4 | Moyenne | Aucune concordance entre l'en-cours et le compte 341. | Saisie manuelle de 777 sur 341, non signalée |
| P5 | Moyenne | Les écritures de production n'ont pas de section analytique, même si la règle l'exige. Connu : D31, V581 réservée. | Sortie acceptée sans section, règle « obligatoire » sur 603 |
| P6 | Basse | Libellé brut `production_receipt_return` dans l'écriture. | « Sortie de stock — production_receipt_return » |
| P7 | Basse | Pas de lien trouvé dans l'écran entre l'ordre, sa clôture et leurs écritures. | Lecture du code de `src/components/production` |

À noter : l'en-cours du 31 décembre exige que l'exercice suivant existe. Le refus le dit clairement ; ce n'est pas un défaut.

`fx_revaluation` et `year_end_result` n'ont pas non plus de module de transfert. Leur cas reste à examiner.

## 4. Comptes à faire valider par l'expert-comptable

341 et 734 (en-cours), l'écart de clôture porté au stock, la main-d'œuvre sans écriture propre.

## 5. Seconde lecture des autres modules

Relectures en cours : Ventes, Immobilisations, Projets, Budget, Paie, Notes de frais, Maintenance.
