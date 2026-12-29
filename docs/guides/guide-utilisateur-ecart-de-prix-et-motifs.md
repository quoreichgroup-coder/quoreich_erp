# Écart de prix des factures et motifs d'ajustement

Écran : Stocks → Paramètres → Comptabilité. Droit requis : « Modifier les paramètres de stock ».

## La facture n'a pas le prix de la commande

Choisissez une fois, avec votre comptable, où va la différence.

| Réglage | Effet |
|---|---|
| En charge (départ) | Le coût des articles reste celui de la commande. |
| Sur le stock encore présent | Le coût des articles encore en stock suit la facture. La part déjà sortie reste en charge. |

Exemple : 100 sacs commandés et reçus à 5 000, 40 déjà sortis. La facture arrive à 5 250.

- Écart total : 25 000.
- 60 sacs restants : 15 000 passent au stock. Leur coût devient 5 250.
- 40 sacs sortis : 10 000 restent en charge.

Vous n'avez rien à saisir. L'écriture se passe à l'approbation de la facture. Ouvrez la facture : la partie « Écart de prix » montre l'écart, la
part au stock, la part en charge et le numéro d'écriture.

## Les motifs d'ajustement

1. Cliquez « Ajouter un motif ».
2. Donnez un code et un libellé, par exemple `CASSE`, « Casse ».
3. Choisissez le sens : excédent, manquant, ou les deux.
4. Choisissez un compte si la casse doit aller ailleurs que dans la variation de stock. Voyez le numéro avec votre comptable.
5. Choisissez une section si vous suivez l'analytique.

Ensuite, dans Stocks → Transactions → « Ajustement de stock », choisissez le motif. L'écran montre le compte et la section qui serviront. Vous
pouvez choisir une autre section pour cet ajustement.

Trois réglages complètent la liste :

- **Motif de la liste obligatoire** : un ajustement sans motif de la liste est refusé.
- **Motif des écarts d'inventaire** : il s'applique seul à la validation d'un inventaire.
- **Motif des mises au rebut** : il s'applique seul à une mise au rebut.

## Questions fréquentes

- **La facture dit « Mois de stock clôturé : resté en charge ».** Le stock de ce mois ne change plus. La facture est bien passée, l'écart reste en charge.
- **« Plus rien en stock ».** Tout est déjà sorti : l'écart entier est une charge.
- **Le fournisseur corrige son prix.** Enregistrez son avoir. Le stock redescend, sans passer sous le prix de la commande.
- **Je ne trouve pas mon motif.** Il est inactif, ou ne vaut pas pour ce sens (excédent ou manquant).
- **Je veux supprimer un motif.** Désactivez-le : l'historique garde son nom.
