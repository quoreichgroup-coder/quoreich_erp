# 67. Stabilisation du couple Clients et Grand livre

26/12/2026. Demande du propriétaire : rejouer le processus, croiser tous les rapports et corriger les anomalies avant de
passer à un autre module. Branche `feature/gl/vitesse-et-droits`, migrations V497 à V499. **Rien n'est en production.**
Le Scope Freeze n'est pas prononcé.

## 1. Processus rejoué

Facture avec remise et TVA, encaissement partiel, acompte reçu puis imputé, avoir partiel, chèque impayé annulé cinq jours
plus tard, acompte remboursé, facture en dollars soldée à deux cours, avoir total imputé puis remboursé, transfert au grand livre.

Après chaque étape et à dix dates, quatre lectures doivent être égales au centime :

1. les pièces du client (factures moins règlements, avoirs et acomptes), par une requête indépendante de l'ERP ;
2. les lignes des comptes 411 et 4191, comptabilisées ou en attente ;
3. la balance âgée ;
4. le relevé de compte.

Le test est automatique, dans les deux modes de transfert : `ProcessusClientsGrandLivreIT`. Il vérifie aussi que la balance et
le grand livre égalent la somme brute des lignes, et que le bilan est équilibré.

## 2. Anomalies trouvées et corrigées

| N° | Gravité | Anomalie | Correction |
|---|---|---|---|
| ST-1 | Forte | Un règlement en attente de transfert, annulé à une autre date, disparaissait du grand livre. Clients et comptes différaient entre les deux dates. | V497 : les deux écritures restent en attente et partent ensemble. Vaut pour tous les modules. |
| ST-2 | Forte | Une opération commencée pendant une clôture pouvait s'inscrire dans la période close. | V497 : la clôture attend les opérations en cours sur le mois. Une opération qui arrive pendant la clôture est refusée avec un message. |
| ST-3 | Forte | Compte de résultat et bilan par comptes cumulaient toutes les dates, écriture de clôture comprise. | États datés, titres et exports datés, ligne « résultat non encore clôturé ». |
| ST-4 | Forte | Balance âgée, tableau de bord et rapports Clients ne donnaient pas le même total (brouillons, avoirs et acomptes). | V497 : une seule lecture à date, `ar_aging_at`, comparée à l'écran aux comptes 411 et 4191. |
| ST-5 | Forte | Les écrans d'écritures chargeaient tout le grand livre. | V499 et liste limitée ; les compteurs restent exacts, une liste tronquée le dit. |
| ST-6 | Moyenne | Saisir et comptabiliser une écriture dépendait du rôle, pas d'un droit. | V498 : `accounting.entry` et `accounting.post_entry`, donnés au départ aux mêmes rôles. |
| ST-7 | Moyenne | Contrôles trop lents : plus de 15 s à 100 000 écritures. | V497 : lectures groupées, index, règles de lecture évaluées une fois. Résultats identiques sur 21 anomalies provoquées. |
| ST-8 | Moyenne | Piste d'audit en anglais, avec des identifiants à la place des noms. | Actions traduites, pièce et libellé, nom de la personne. Le texte scellé dans la chaîne ne change pas. |
| ST-9 | Faible | « XOF » et seuils de retard écrits en dur dans les écrans Clients ; anglais dans l'interface française. | Devise et seuils de la société, textes français et anglais. |

## 3. Vitesse à 100 000 écritures

Base jetable, poste chargé, sécurité par ligne active, `scripts/volume/`.

| Lecture | Durée |
|---|---|
| Balance générale, exercice | 1,1 s |
| Bilan SYSCOHADA | 0,9 s |
| Grand livre d'un mois, tous comptes | 0,6 s |
| Concordance des livres | 1,0 s |
| Recherche d'anomalies, un mois | 0,3 s |
| Résumé des écritures | 0,6 s |
| Liste des 50 dernières écritures | 0,01 s |
| Contrôle d'intégrité complet | 3,2 s, dont 1,75 s pour la chaîne d'audit |
| Préparation de clôture | 4,2 s, contrôle d'intégrité compris |

Les deux dernières dépassent 2 s. La chaîne d'audit recalcule une empreinte par événement : l'échantillonner la viderait de son sens.
Sur site, la compilation à la volée de PostgreSQL est coupée, comme sur Supabase : elle coûtait plus que les lectures.

## 4. Écrans : même standard que Maintenance

Demande du propriétaire du 26/12 : tableaux, panneaux, tablette et téléphone, champs de date.

- **Tableaux.** Les listes du Grand livre, des Clients et des Fournisseurs utilisent le tableau commun : tri et filtre sur chaque
  colonne, colonnes à choisir, pagination. Totaux et exports suivent les lignes filtrées.
- **Panneau ou fenêtre.** Une pièce ou une fiche consultée, créée ou modifiée s'ouvre en panneau latéral. Une confirmation, un
  motif ou une décision de trois champs au plus reste une fenêtre. La règle est écrite dans `docs/design-system.md`.
- **États ordonnés.** Bilan, compte de résultat, SIG, états SYSCOHADA et lignes d'une pièce gardent leur ordre : ils ne se filtrent pas.

Mesure automatique sur la société de démonstration, tous les onglets et formulaires, à 1440, 1024, 768 et 390 px :

| Défaut | Avant | Après |
|---|---|---|
| Champs qui se chevauchent | 12 | 0 |
| Champs de date ou de mois trop étroits | 12 | 0 |
| Dates au format technique | 1 | 0 |
| Tableaux hors standard | 60 | 12, tous ordonnés ou de saisie |
| Tableaux qui défilent de côté | 100 | 66, en tablette pour l'essentiel |

Un tableau large défile dans son cadre en tablette ; la page, elle, ne déborde jamais. Au téléphone il devient une suite de fiches.

## 5. Tests

| Contrôle | Résultat le 26-27/12/2026 |
|---|---|
| Tests unitaires de l'interface | 2 017 sur 2 017 : 2 015 au passage complet, 2 simulations incomplètes corrigées puis rejouées |
| Navigateur, réponses simulées | 840 réussis, 18 ignorés (ils exigent une vraie session), 0 échec |
| Toutes les routes à 320, 390, 768 et 1440 px | 4 sur 4 |
| Vraie API et vraie base : Achats, Fournisseurs, Clients, Ventes, Trésorerie, Grand livre | 31 parcours réussis |
| Java et PostgreSQL | une quarantaine de classes vertes sur ce lot ; aucun code Java ni SQL modifié depuis |

Quatre parcours lisaient l'ancienne mise en page et un cinquième un texte traduit depuis : leurs repères ont été adaptés,
les contrôles de montants sont inchangés. La suite Java complète sera rejouée par la CI à l'ouverture de la PR.

## 6. Limites connues

- Contrôle d'intégrité et préparation de clôture dépassent 2 s à 100 000 écritures (§ 3).
- En anglais, les écrans Clients affichent encore le bandeau « écran non traduit ». Quelques textes restent en français seul :
  retenues à la source, reprise des dettes, cours et réévaluation des devises.
- Changer la date d'une facture ne recalcule pas son échéance.
- Le référentiel SYSCOHADA et les règles de TVA attendent la validation de l'expert-comptable.
- `demonstration` et les parcours du nuage ne sont pas rejoués : le nuage n'a pas V497 à V499.

## 7. Présenter

Démonstration : http://127.0.0.1:8197, société « Sahel Équipements SARL (démonstration) ».

1. Comptes clients → Transactions : ouvrir une facture, puis filtrer la colonne « Client ».
2. Comptes clients → Analyse d'âge : le total est comparé aux comptes 411 et 4191, écart nul.
3. Comptes clients → Transactions → Lots : un lot, plusieurs factures, comptes débités et crédités.
4. Grand livre → Transactions → Livres auxiliaires : transférer les factures en attente.
5. Grand livre → Rapports : balance générale, grand livre, bilan.
6. Grand livre → Contrôle : concordance des livres, intégrité, piste d'audit.

## 8. Vérification finale avec tous les modules (27/12/2026)

Version réunie : cette branche et `main` avec Maintenance WM-5, WM-7 et WM-8 (V506). Base neuve, vraie API, tous les parcours.

| Vérification | Résultat |
|---|---|
| CI de la version réunie (Java complet, navigateur, client web, image) | 4 sur 4 |
| Parcours sur la vraie base | 121 réussis sur 128 |
| Écritures nées dans les modules | toutes équilibrées, avec des lignes et une origine connue |
| Factures, règlements, stocks, paie, notes de frais, amortissements | aucune pièce sans son écriture, hors cas prévus ci-dessous |
| Montant de la facture et de son écriture | identiques, clients et fournisseurs |
| Intégrité du grand livre | 7 contrôles sur 7 |

Modules qui ont écrit pendant l'essai : Clients, Ventes, Fournisseurs, Achats et import, Stocks, Trésorerie, Immobilisations, Paie,
Notes de frais, Maintenance. Budget et Projets lisent le grand livre et ont leurs propres parcours, réussis.

**Sans écriture, et c'est voulu :** un transfert entre deux dépôts de même nature ; une dette reprise, dont le solde vient de l'à-nouveau.
Tant que cet à-nouveau n'est pas saisi, la concordance Fournisseurs affiche l'écart (190 000,50 dans l'essai).

**Les sept parcours non réussis ne touchent pas le Grand livre :**

- 121, 130, 136, 137, 138 : écrans Maintenance et Arrêts. Trois cherchent encore l'ancien libellé « Code * » ; 130 suppose une société
  sans salarié ; 121 attend un parent verrouillé, à trancher par la session Maintenance ;
- 127 : contraste insuffisant sur deux éléments du planning Maintenance ;
- 134 : le service de sauvegarde n'était pas démarré sur la pile d'essai.

Un parcours Ventes (142) prenait le premier client venu, étranger et plafonné. Il choisit maintenant un client en devise de la société.
