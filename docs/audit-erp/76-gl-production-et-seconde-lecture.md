# 76. GL + Production, et seconde lecture des modules (30/12/2026)

Statut : plan A à F et décisions E1 à E10 acceptés par le propriétaire le 30/12/2026. Le Scope Freeze n'est pas prononcé.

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

## 6. Seconde lecture : Ventes, Immobilisations, Projets, Budget

Le relecteur a essayé ces cas sur une copie. « Vérifié » : cause retrouvée dans le code, ou cas rejoué, lors du contrôle.

### 6.1 Ventes

| N° | Gravité | Constat | Contrôle |
|---|---|---|---|
| V1 | Haute | Un mois Ventes clos empêche de livrer une commande de ce mois, et de facturer ou défaire ses livraisons. | Vérifié (code) : la garde agit sur toute mise à jour |
| V2 | Basse | « Livré non facturé » à une date passée change après un retour ultérieur. | Relecteur |
| V3 | Basse | Retour à une date future accepté. | Relecteur |
| V4 | Basse | Retour facturé sans avoir : absent de la clôture. | Relecteur |
| V5 | Basse | Une ligne de livraison retirée du brouillon n'est plus jamais signalée. | Relecteur, par accès direct à la table |
| V6 | Basse | Livraison entièrement créditée : impossible à refacturer. | Relecteur |
| V7 | Basse | Index manquants ; écran hors socle commun. | Relecteur |

### 6.2 Immobilisations

| N° | Gravité | Constat | Contrôle |
|---|---|---|---|
| I1 | Haute | Fiche saisie en retard : les mois passés ne sont pas rattrapés. | Vérifié (code) : la mensualité ne dépend pas du retard |
| I2 | Haute | Avoir sur une facture immobilisée : le coût de la fiche ne change pas. | Relecteur : écart 300 000 ; aucun lien dans la fonction d'avoir |
| I3 | Basse | Immobilisation acceptée dans une période Immobilisations close. | Relecteur |
| I4 | Basse | Annulation d'une acquisition : contre-passée à la date du jour. | Lu |
| I5 | Moyenne | Montants lisibles par un Lecteur via `asset_register_accounts`. | Relecteur |
| I6 | Basse | Cession par facture client sans écran. | Lu |
| I7 | Basse | Cumul de l'année en année civile, pas en exercice. | Lu |
| I8 | Basse | Index manquants ; écran hors socle commun. | Relecteur |

### 6.3 Projets

| N° | Gravité | Constat | Contrôle |
|---|---|---|---|
| J1 | Haute | Une section fermée bloque tout le transfert du module, y compris les pièces sans projet. | Rejoué : 0 écriture sur 2 ; témoin ouvert : 2 sur 2 |
| J2 | Haute | Les écritures en attente n'entrent pas dans le réalisé du projet. Le Budget, lui, les compte. | Vérifié (code) |
| J3 | Haute | Avoir fournisseur refusé après clôture du projet. | Relecteur |
| J4 | Basse | Annulation acceptée malgré des coûts sur une sous-section. | Relecteur |
| J5 | Basse | Écran hors socle commun. | Lu |

### 6.4 Budget

| N° | Gravité | Constat | Contrôle |
|---|---|---|---|
| B1 | Haute | Deux factures sans commande passent ensemble le blocage. | Vérifié (code) : le pré-engagé ignore les factures, l'approbation ne recontrôle pas |
| B2 | Haute | Le contrôle lit la date de facture, le réalisé suit la date comptable. | Vérifié (code) |
| B3 | Haute | Clôturer le budget en cours d'année retire le contrôle, sans motif. | Vérifié (code) |
| B4 | Basse | Compte sans ligne de budget : aucun avertissement. | Lu |
| B5 | Basse | Détail d'une ligne limité à 2 000 écritures. | Lu |
| B6 | Basse | Index manquants ; écran hors socle commun. | Relecteur |

## 7. Couverture

| Module | Première lecture | Seconde lecture |
|---|---|---|
| Clients, Fournisseurs, Trésorerie, Stocks | faite | faite et corrigée |
| Ventes, Immobilisations, Paie, Notes de frais, Projets, Budget, Maintenance | faite et corrigée | faite ici, corrections à décider |
| Production | faite ici | à faire après les corrections |
| Approvisionnement | seulement à travers Fournisseurs et Stocks | non auditée comme couple |

## 8. Plan proposé

| Lot | Contenu | Constats |
|---|---|---|
| A | Transfert au grand livre et écritures protégées | P1, J1, M1 |
| B | Paie et notes de frais : argent et séparation des tâches | H1, H2, H3, F1, F3, F4 |
| C | Budget | B1 à B5 |
| D | Ventes, Immobilisations, Projets | V1 à V6, I1 à I7, J2 à J4 |
| E | Concordances et sections | H4, H5, F2, F5, F6, P4 |
| F | Écrans, liens, libellés, index | H6, F7, V7, I8, J5, B6, P6, P7 |

Chaque lot : migration jumelle, tests d'intégration, API, écran français et anglais, aide à jour.
P2, P3 et P5 reviennent à la session Production ; M2 et M3 à la session EAM. Accord à prendre avant de toucher à leurs fonctions.

## 9. Décisions acceptées le 30/12/2026

| N° | Question | Proposition |
|---|---|---|
| E1 | Paie en devise étrangère (H1) | Refuser |
| E2 | Trop-perçu de paie (H2) | Avertir et proposer une retenue, modifiable |
| E3 | Bénéficiaire d'une note ou d'une avance (F1) | Refuser qu'il l'approuve ou la paie ; réglable par société |
| E4 | Section obligatoire sur une note (F2) | Section du salarié par défaut, refus si elle manque |
| E5 | Immobilisation saisie en retard (I1) | Rattrapage au calcul suivant, sur une ligne distincte |
| E6 | Avoir sur une facture immobilisée (I2) | Réduire le coût et recalculer la suite |
| E7 | Clôture du budget (B3) | Refuser tant que l'exercice est ouvert |
| E8 | Compte sans budget (B4) | Réglage : ignorer, avertir, bloquer ; « avertir » par défaut |
| E9 | Avoir sur un projet clôturé (J3) | L'autoriser pour une pièce déjà imputée au projet |
| E10 | Livraison entièrement créditée (V6) et retour sans avoir (V4) | Permettre une nouvelle facture ; signaler le retour à la clôture |

Ces propositions viennent des constats. Elles n'ont pas été comparées à SAP ou Sage dans cet audit.

## 10. Non vérifié

Rendu à l'écran, API Java, volumes, isolation entre sociétés (une seule société dans la copie du relecteur),
solde de tout compte, regroupement de plusieurs notes au grand livre, TVA d'une note renvoyée, dégressif, contrôle budgétaire par section.

## 11. Lot A (V630) : transfert au grand livre

| Constat | Changement |
|---|---|
| P1 | La contre-passation d'un en-cours attend le transfert avec le module Production. |
| J1 | Une pièce déjà validée se transfère, même si sa section a été fermée depuis. Une pièce nouvelle sur cette section reste refusée. |
| J3 (E9) | L'avoir d'une facture reprend ses sections, même après la clôture du projet. |
| M1 | Une écriture de main-d'œuvre ne se contre-passe plus depuis le grand livre : on annule le temps dans la Maintenance. |

Le contrôle analytique a toujours lieu à la validation de la pièce ; il n'est plus refait au transfert.

## 12. Lot B (V631) : argent de la paie et des notes de frais

| Constat | Changement |
|---|---|
| H1 (E1) | Règles, précontrôle, comptabilisation et paiement refusent une devise autre que celle de la société. |
| H2 (E2) | Le lot de paiement signale le trop-perçu laissé par une régularisation et propose une reprise, modifiable. |
| H3 | Une avance sur salaire versée s'annule par une autre personne, et jamais si le mouvement est rapproché. |
| F1 (E3) | Le bénéficiaire n'approuve ni ne paie sa note ou son avance. Un réglage par société existe dans chaque module. |
| F3 | Une avance de frais ne s'impute que sur un remboursement daté du même jour ou après. |
| F4 | Une restitution ne précède pas l'avance. Elle s'annule, avec motif, par une autre personne. |

La reprise ne crée pas d'écriture : la régularisation a déjà débité le compte du salarié, et verser le net moins la reprise le solde.
Le reste à reprendre se calcule sur les régularisations, pas sur le solde du compte, pour ignorer les salaires payés hors de l'application.
Un trop-perçu rendu directement par le salarié ne réduit pas ce reste : la personne qui prépare le lot met alors la reprise à 0.

## 13. Lot C (V632) : budget

| Constat | Changement |
|---|---|
| B1 | Une facture sans commande réserve son montant dès la soumission. Une note de frais aussi, quand son contrôle est actif. |
| B2 | La facture se contrôle à sa date comptable, celle que suit le réalisé. |
| B3 (E7) | Un budget ne se clôture qu'après l'exercice. Sans calendrier fiscal, la dernière date de l'année fait foi. |
| B4 (E8) | Dépense sur un compte sans budget : ignorer, avertir (défaut) ou bloquer. Le réglage couvre aussi un exercice sans budget. |
| B5 | Le détail d'une ligne lit toutes ses écritures, affichées par pages de 100. |

## 14. Lot D (V633, V634) : ventes, immobilisations, projets

| Constat | Changement |
|---|---|
| V1 | Un mois Ventes clos fige la date et les montants d'une pièce. La commande de ce mois se livre et se facture encore. |
| V2, V6 (E10) | « Livré non facturé » est exact à une date passée. Une livraison entièrement créditée se facture de nouveau. |
| V3 | Pas de retour client à une date future. |
| V4 (E10) | Un retour facturé sans avoir est signalé à la clôture, selon le réglage des livraisons non facturées. |
| V5 | La ligne d'un brouillon né d'une livraison ne se retire pas et ne se réduit pas : elle disparaissait des restes à facturer. |
| I1 (E5) | Mois manqués rattrapés au calcul suivant ou à la sortie, sur une ligne distincte. |
| I2 (E6) | Un avoir réduit le coût. La valeur restante s'étale sur la durée restante ; l'amortissement en trop est repris. |
| I3 | Conservé : une fiche saisie dans une période close est le cas que E5 rattrape. |
| I4 | L'annulation se passe à la date du reclassement si elle est ouverte, sinon au premier jour ouvert. |
| I5 | Montants du registre réservés au droit « montants » ou « contrôles du grand livre ». La concordance affiche alors « non comparable ». |
| I6 | La cession propose « Facture client déjà émise ». |
| I7 | Les dotations de l'année suivent l'exercice de la société. |
| J2, J4 | Le réalisé compte les écritures en attente. Un projet dont une sous-section est imputée ne s'annule pas. |

Règles à connaître :

- Le rattrapage ne prend que les mois clos ou déjà calculés. Un mois ouvert et non calculé garde son propre calcul.
- Un bien repris d'un ancien logiciel n'est pas rattrapé avant le premier exercice : son cumul se saisit à la reprise.
- Un avoir reçu après la sortie du bien ne change plus la fiche. La concordance des immobilisations signale l'écart.

## 15. Lot E (V635) : concordances et sections

| N° | Correction |
|---|---|
| H4 | Les soldes par salarié relisent aussi les comptes remplacés. |
| H5 | La concordance des organismes sociaux compte les régularisations de cotisations. |
| F2 (E4) | La charge d'une note prend la section du salarié ; le projet de la ligne l'emporte sur son axe. Une section obligatoire absente arrête la soumission et la comptabilisation. Le budget lit les mêmes sections. |
| F5 | La concordance des notes de frais et des avances lit le compte du rôle, ses prédécesseurs, et les comptes déjà mouvementés par les pièces. |
| F6 | Une note à cheval sur deux mois est signalée à la clôture du premier, avec le montant du mois. Information seulement : aucune écriture de charge à payer. |
| P4 | Nouvelle ligne « Production : en-cours de fin de mois / compte d'en-cours » (`production_ledger_reconciliation`), désactivable (`RECON_WIP`). Lecture seule : aucune fonction de la session Production n'est modifiée. |

## 16. Lot F (V636) : liens, lettrage, index et listes

| N° | Correction |
|---|---|
| H6 | Le compte d'avances sur salaire porte le salarié, au versement et à la retenue en paie. Les versements déjà passés sont complétés ; aucun montant ne change. |
| F7 | Une avance de frais apurée est lettrée. Elle se délettre si une imputation ou une restitution est annulée. La pièce d'une note et celle d'une avance s'ouvrent depuis la liste. |
| P6 | « Sortie de stock — entrée de production annulée » remplace le code technique. Les écritures déjà passées gardent leur texte. |
| P7 | Onglet « Écritures » d'un ordre de fabrication : mouvements de stock et clôture. Réservé au droit de clôture de la production ou aux contrôles du grand livre. |
| H6, F7, V7, J5, B6 | Index ajoutés sur les clés étrangères lues par ces modules. |

Listes passées au standard commun (tri, filtres par colonne, ordre et largeur des colonnes, pages de 10 lignes aux ventes, 15 ailleurs) : devis, commandes, livraisons, retours clients, notes de frais, avances, budgets, « Engagé et disponible », écritures d'un projet, cycles de paie, mouvements et fiches d'immobilisations.

- Exports et totaux suivent les lignes filtrées, toutes pages confondues.
- Un montant masqué ne se trie pas et ne se filtre pas : l'ordre des lignes trahirait sa valeur.
- « Tout sélectionner » prend la page affichée. Un filtre vide la sélection des notes de frais.

Laissé en l'état : les lignes d'un document (paiements de paie, détail d'un ordre) restent un tableau simple. Le numéro technique d'une écriture n'est pas renommé ; les écrans montrent le numéro de pièce.

## 17. Contrôles joués le 30/12/2026

- Parcours à l'écran sur une société neuve, sur site : fournisseurs, achats, ventes, stocks, trésorerie, budget, immobilisations, paie, notes de frais, projets, maintenance. Tous verts.
- Parcours simulés des écrans convertis : 186, dont deux repris. La liste des devis affichait plus de lignes qu'avant (corrigé) ; le tri passe par le menu de colonne (essai adapté).
- Téléphone (390 px) : aucune page ne déborde.
- Le libellé de la reprise d'en-cours (lot A) manquait dans le grand livre : ajouté.
