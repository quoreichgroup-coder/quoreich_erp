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

## 5. Seconde lecture : Paie, Notes de frais, Maintenance

Essais en transactions annulées, menés par un relecteur puis rejoués. Le second membre avait le rôle administrateur :
ils prouvent les règles métier, pas les refus par rôle. L'écran n'a pas été rejoué.
« Essayé » = rejoué sur la copie ; « lu » = constaté dans le code.

### 5.1 Paie

| N° | Gravité | Constat | Preuve |
|---|---|---|---|
| H1 | Haute | Paie dans une autre devise que celle de la société : comptabilisée au nominal. | Essayé : 1 500 EUR écrits 1 500 XOF ; banque -2,06 EUR au lieu de -1 350 |
| H2 | Haute | Trop-perçu après une régularisation négative : ni repris, ni signalé. | Essayé : lot suivant 99 000, alors que S1 n'a que 18 000 de solde |
| H3 | Haute | Une avance déjà rapprochée en banque s'annule, par la même personne. | Essayé (relecteur) ; code relu : aucune des deux gardes |
| H4 | Haute | Après remplacement du compte 422, « Soldes par salarié » se vide. | Essayé : 63 000 dus, aucune ligne |
| H5 | Basse | `PAY_SOCIAL` ignore les régularisations. | Essayé : 15 000 contre 11 000 |
| H6 | Basse | Compte 4211 sans salarié ; pas d'onglet Comptabilisation dans les transactions ; listes hors socle commun ; index manquants. | Essayé pour le versement, lu pour le reste |

### 5.2 Notes de frais

| N° | Gravité | Constat | Preuve |
|---|---|---|---|
| F1 | Haute | Le bénéficiaire approuve, comptabilise et se rembourse sa note si un collègue l'a saisie. Même trou pour l'avance sur salaire. | Essayé pour la note ; code relu pour l'avance |
| F2 | Haute | Section obligatoire absente : la note est comptabilisée sans refus. | Essayé (relecteur) |
| F3 | Haute | Une avance du 20/12 s'impute sur une note payée le 15/11. | Essayé (relecteur) : avances à -30 000 fin novembre |
| F4 | Haute | Restitution antérieure à l'avance acceptée, puis impossible à annuler. | Essayé (relecteur) |
| F5 | Haute | Après remplacement du compte 422, la concordance reste fausse, même après reclassement. | Essayé : 12 000 contre 0 |
| F6 | Basse | Une note à cheval sur deux mois n'apparaît pas à la clôture du premier. | Essayé |
| F7 | Basse | Avances non lettrées ; numéro d'écriture technique ; pièces en texte ; avances lues sans pagination ; listes hors socle commun. | Essayé pour le lettrage et le numéro, lu pour le reste |

### 5.3 Maintenance, côté comptable (à transmettre à la session EAM)

| N° | Gravité | Constat | Preuve |
|---|---|---|---|
| M1 | Haute | L'écriture de main-d'œuvre se contre-passe depuis le grand livre. L'ordre garde son coût. | Essayé |
| M2 | Haute | La concordance ne le voit pas. Annuler ensuite le temps rend la charge négative. | Essayé : solde 6242 = -10 000, concordance 0 / 0 |
| M3 | Basse | Pas d'étape Maintenance à la clôture ; ordre sans lien vers toutes ses écritures ; libellé sans numéro d'ordre ; index manquants. | Essayé pour la clôture, lu pour le reste |

M1 et M2 ne touchent que les sociétés qui comptabilisent la main-d'œuvre (désactivé par défaut).

## 6. Ventes, Immobilisations, Projets, Budget

Relecture en cours.

## 7. Non vérifié

Rendu à l'écran, volumes, solde de tout compte, regroupement de plusieurs notes au grand livre, TVA d'une note renvoyée.
