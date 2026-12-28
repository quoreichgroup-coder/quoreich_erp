# 70. Numérotation des comptes généraux : audit et plan

**État : décisions N1 à N6 acceptées par le propriétaire le 27/12/2026. Lots A à E écrits (V530 à V533), branche `module/numerotation-comptes`, pas en production.**

## 1. La question

Dans l'exemple APEC fourni par le propriétaire, le compte SYSCOHADA `2442` porte le numéro `24420000` dans Sage. Le rapprochement communiqué indique que ses 45 comptes suivent cette règle : racine comptable, complétée de zéros à droite jusqu'à 8 chiffres. Le fichier d'origine n'a pas été relu ici.

## 2. Pourquoi, et est-ce normal ?

Oui. La racine donne le sens comptable, les zéros gardent de la place pour les subdivisions (`24420001`, `24420002`…). Tous les numéros ont la même longueur : le tri, la saisie et les bornes « du compte… au compte… » restent réguliers.

| Source lue | Ce qu'elle dit |
|---|---|
| AUDCIF, article 18 | Comptes numérotés sur deux chiffres ou plus, codification décimale. Le plan de l'entité doit être assez détaillé pour ses opérations. Aucune longueur de 8 n'est imposée. |
| Sage 100 Comptabilité v16, manuel de référence | Longueur fixe de 3 à 13 caractères, ou flottante. Le modèle standard est à 8 caractères. La longueur ne se modifie plus après la création du premier compte. |
| Sage 300 2023, guide General Ledger | Autre modèle : le numéro se compose de segments (compte, département, région…). 10 segments au plus, 45 caractères en édition Premium. Pas de complément à 8 chiffres décrit. |

Les 8 chiffres sont donc une convention de Sage 100, non une obligation légale. QERP remplace les segments de Sage 300 par ses axes analytiques (V19) : rien à ajouter de ce côté.

## 3. Ce que QERP fait déjà

Essais du 27/12/2026, en lecture seule, sur la base de démonstration (V499) :

| Point | Résultat |
|---|---|
| Codes stockés en texte | Oui |
| Racine reconnue | Oui, `24420000` → `2442` (V264) |
| Rattachement au référentiel | 15 comptes essayés, 14 rattachés à leur compte ; `20000000` seulement à la classe 2 |
| Hiérarchie | `24420000` est bien le parent de `24420001` |
| Import d'un plan complété de zéros | Oui (V264) ; les rôles 411, 521… passent aux comptes importés de même racine |
| Contrôle numéro, intitulé, nature | Oui, dix règles par référentiel, réglables par société (V64) |
| Correspondance entre deux plans | Oui (V66, V69), avec modèle Excel et validation |

## 4. Ce qui manque

| # | Constat | Conséquence |
|---|---|---|
| N-a | Aucune longueur de compte par société. | `2442`, `244200` et `24420000` peuvent coexister pour le même compte. |
| N-b | Aucun complément automatique à la saisie. | L'utilisateur tape les zéros lui-même. |
| N-c | Un référentiel appliqué crée des comptes courts (`411`, `4431`). La démonstration a 30 comptes à 3 chiffres et 8 à 4. | Une société habituée à Sage 100 ne retrouve pas ses numéros. |
| N-d | Le budget rattache les sous-comptes par début de code exact. | **Défaut :** un budget sur `24420000` ne couvre pas `24420001`. Même chose dans le réalisé. |
| N-e | Aucun outil pour passer un plan existant à 8 chiffres sans reclasser les soldes. | Un compte mouvementé a son code figé. |
| N-f | Aucun numéro proposé pour un sous-compte. | Subdivisions faites à la main. |

## 5. Le cas des intitulés APEC

Les écarts cités ne viennent pas des 8 chiffres. Les intitulés APEC correspondent au référentiel SYSCOHADA de QERP : `624` entretien et réparations, `422` personnel, `661` rémunérations. Les anciens intitulés Sage (transports, comité social et économique, intérêts) ressemblent au plan comptable français. Hypothèse à vérifier : le dossier Sage a été créé avec le modèle français. QERP doit donc contrôler l'intitulé et la nature, pas seulement le numéro.

## 6. Décisions acceptées

| # | Question | Proposition |
|---|---|---|
| N1 | Longueur | Réglage par société : fixe de 3 à 13 caractères, ou libre. 8 proposé aux nouvelles sociétés ; les sociétés existantes restent en longueur libre tant qu'elles n'ont pas choisi. |
| N2 | Saisie | L'utilisateur tape `2442`, QERP enregistre `24420000`. Même règle à l'import, à la recherche et à la création par un référentiel. Un code trop long est refusé. |
| N3 | Caractères | Chiffres seulement par défaut ; lettres permises par réglage. |
| N4 | Plan existant | Opération « Compléter les numéros » : simulation, liste des conflits (`101` et `1010` donnent tous deux `10100000`), puis application par une deuxième personne. Le compte reste le même : aucune écriture créée, aucun solde déplacé. L'ancien numéro est gardé dans l'historique. |
| N5 | Sous-comptes | Bouton « Créer un sous-compte » qui propose le prochain numéro libre (`24420001`). Numéro modifiable avant enregistrement. |
| N6 | Contrôles | Nature incohérente avec le référentiel : erreur. Intitulé différent : avertissement. Deux comptes de même racine : avertissement. Tous réglables. |

Particularité de N4 : Sage 100 interdit tout changement de longueur après le premier compte. QERP le permettrait seulement par cette opération contrôlée, et seulement pour allonger.

## 7. Lots

| Lot | Contenu |
|---|---|
| A. Défaut budget | N-d : budget, disponible et réalisé utilisent la même règle de hiérarchie que le plan comptable. Tous les autres rattachements par début de code sont passés en revue. |
| B. Réglage et saisie | N1, N2, N3 en base, sur tous les chemins ; jumelle Supabase ; écran dans Paramètres → Comptabilisation. |
| C. Plan existant | N4 : simulation, conflits, application, historique. |
| D. Écrans | N5, racine et compte du référentiel affichés à côté du numéro, N6. |
| E. Preuves | Tests Java et d'écran, parcours réel d'une société à 8 chiffres : import, facture, paiement, budget, états SYSCOHADA. Tutoriel. |

## 8. Points d'attention

- Les états, notes annexes, flux de trésorerie et rôles se fondent sur la racine : ils doivent donner les mêmes montants avant et après. C'est le contrôle principal du lot C.
- Migrations à partir de V530 (V520 à V529 réservés par la Maintenance), branche séparée après la fusion de la PR Trésorerie.
- Production : aucun numéro réel ne change sans accord nommé.
- À confirmer par l'expert-comptable : le changement de numéro d'un compte déjà mouvementé (N4).

## 9. Ce qui est fait

| Lot | Résultat |
|---|---|
| A | V530 : le budget, l'engagé, le disponible, le détail d'une ligne et la concordance suivent les comptes parents, même à longueur égale. Une ligne sur `60510000` couvre `60510001` et `60511000`. |
| B | V531 : longueur par société, zéros automatiques en base sur tous les chemins (saisie, référentiel, import du plan, écritures, soldes d'ouverture, budget, correspondances, retenues, paie). |
| C | V532 : simulation, anomalies, application par une deuxième personne. |
| D | V533 : prochain numéro de sous-compte, compte du référentiel affiché, avertissement « Comptes de même racine ». |
| E | `NumerotationDesComptesIT`, tests d'écran, deux parcours sur site, [tutoriel](../guides/tutoriel-numerotation-des-comptes.md). |

Règles retenues pendant le développement :

- Les comptes de regroupement et les comptes désactivés gardent leur numéro. Sage 100 exempte aussi les comptes de totalisation de la longueur fixe.
- Un compte terminé par un seul zéro ne regroupe pas ses voisins : `60510010` ne couvre pas `60510011`, sauf parent choisi à la main.
- Un numéro complété de zéros représente son compte du référentiel le plus précis : au plan français, 120 (bénéfice) ne regroupe pas 129 (perte).
- L'application d'un complément s'arrête si la couverture d'une ligne de budget changerait.
- Les règles analytiques restent des débuts de numéro : écrire `605`.
- La règle de la deuxième personne est celle de la migration du plan.

Contrôle principal : une société à 8 caractères donne les mêmes montants que le cas à numéros courts du tutoriel du grand livre (résultat 2 395 000, bilan 7 503 000, trésorerie 7 403 000).

Reste à faire : confirmation de N4 par l'expert-comptable, comptage en lecture seule avant toute mise en production.

Essai de mise à niveau (27/12/2026) : copie de la base de démonstration (38 comptes, 26 écritures, 25 factures), passée de V501 à V533. Comptes, écritures, soldes, bilan et compte de résultat identiques. Puis passage des 38 comptes à 8 chiffres : seuls les numéros changent.
