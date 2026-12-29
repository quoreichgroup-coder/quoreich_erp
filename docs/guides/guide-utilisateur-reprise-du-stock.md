# Reprendre le stock de départ

À faire une fois, quand la société quitte son ancien logiciel. Droit requis : « Reprendre le stock de départ par fichier ».

## Avant de commencer

1. Créez les articles et les dépôts dans Stocks → Données de base.
2. Choisissez avec le comptable la contrepartie, dans Stocks → Paramètres → Comptabilité :
   - **aucun compte**, si la valeur du stock figure déjà dans les soldes repris au grand livre. QERP ne passe aucune écriture ;
   - **un compte de bilan**, sinon. QERP passe une seule écriture : comptes de stock au débit, ce compte au crédit.
3. Vérifiez que la période du stock est ouverte à la date de reprise.

## Reprendre le fichier

1. Ouvrez Stocks → Transactions → « Stock de départ ».
2. Cliquez sur « Modèle (Excel) » et remplissez une ligne par article et par dépôt. Donnez le coût unitaire **ou** la valeur.
3. Vérifiez la date. QERP propose le lendemain des soldes du grand livre.
4. Cliquez sur « Choisir le fichier ». Rien n'est encore enregistré.
5. S'il y a des erreurs, QERP les liste avec leur numéro de ligne. Corrigez le fichier et choisissez-le de nouveau.
6. Comparez la colonne « Repris » avec la colonne « Grand livre ». Un écart se règle avec le comptable avant de continuer.
7. Cliquez sur « Reprendre … article(s) ».

## Questions fréquentes

- **J'ai envoyé deux fois le même fichier.** Aucun effet : les lignes déjà reprises sont ignorées.
- **Une ligne est refusée car l'article a déjà du stock.** Utilisez un ajustement ou un inventaire.
- **Je me suis trompé.** Annulez le lot avec un motif, puis reprenez le fichier corrigé. Ce n'est plus possible si un article
  du lot a bougé : corrigez alors par un ajustement.
- **Le même article a deux coûts dans deux dépôts.** QERP retient un seul coût moyen pour l'article. Le total reste celui du fichier.
- **J'ai plus de 2 000 lignes.** Découpez le fichier, sans mettre un même article dans deux fichiers.
