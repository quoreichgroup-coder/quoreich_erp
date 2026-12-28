# Stocks : mouvements antidatés

Un mouvement antidaté porte une date antérieure au dernier mouvement ou changement de coût de l'article. Exemple : une livraison du 28 novembre, saisie le 3 décembre.

## Choisir la règle
Ouvrez **Stocks → Paramètres → Traitement**, puis **Mouvements antidatés**. Le droit « Modifier les paramètres de stock » est requis.

- **Acceptés** (par défaut) : le mouvement est enregistré à sa date.
- **Refusés** : la date doit être celle du dernier mouvement ou changement de coût de l'article, ou une date suivante.

## Ce que fait QERP quand vous acceptez
- La sortie prend le coût moyen du jour de la saisie, pas celui de sa date.
- Les coûts et les écritures déjà passés ne changent pas.
- La quantité et la valeur du mois de sa date baissent, si ce mois est encore ouvert.
- La clôture mensuelle passe : elle suit l'ordre dans lequel les mouvements ont été saisis.

Exemple en coût moyen : 10 sacs à 10 000 en novembre, 10 sacs à 20 000 en décembre. Une vente de 4 sacs du 28 novembre, saisie en décembre, sort à 15 000. Le stock de fin novembre vaut 100 000 − 60 000 = 40 000 pour 6 sacs.

## Ce qui reste refusé
- Une date dans un mois clôturé.
- Une sortie qui rend négative la quantité d'une fin de mois passée.
- Une sortie qui rend négative la valeur d'une fin de mois passée, quand le coût a beaucoup augmenté depuis.

Dans ces cas, choisissez une date plus récente. Si le stock négatif est autorisé, la saisie passe, mais la clôture du mois reste refusée tant que le stock de fin de mois est négatif.
