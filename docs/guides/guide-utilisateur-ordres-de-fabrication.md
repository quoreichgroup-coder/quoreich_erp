# Guide utilisateur : ordres de fabrication

Version anglaise : [user-guide-production-orders.en.md](user-guide-production-orders.en.md). Préparation des nomenclatures, gammes et versions : [guide Production](../impove/MVP_PP/GUIDE_UTILISATEUR_PRODUCTION.md).

## Droits

| Action | Droit |
|---|---|
| Consulter les ordres | un droit Production |
| Créer, convertir, lancer, annuler | `production.order` |
| Sortir, retourner, confirmer, entrer | `production.execute` |
| Fin technique, clôture, en-cours | `production.close` |

Seul l'administrateur reçoit ces droits d'office. Pour les autres, créez un rôle dans **Paramètres → Rôles et autorisations**.

## Le cycle d'un ordre

1. **Créer.** **Production → Transactions → Ordres de fabrication → Nouvel ordre**, ou l'onglet **Programme directeur à convertir** pour convertir un ou plusieurs besoins.
2. **Lancer.** Les taux horaires et le coût prévu sont figés. Les composants non sortis sont réservés pour l'ordre.
3. **Sortir** les composants. Saisissez la quantité de chaque ligne.
4. **Confirmer** les minutes, la quantité bonne et le rebut de chaque opération. Avec la consommation automatique, la dernière opération sort les composants des pièces bonnes et du rebut. Exemple : 90 bonnes et 10 au rebut sortent les composants de 100 pièces.
5. **Entrer en stock** le produit fini, en une ou plusieurs fois, au coût prévu unitaire.
6. **Fin technique**, puis **Clôturer**. L'écart entre le coût réel et la valeur entrée va au stock pour les pièces de cet ordre encore présentes, dans tous les dépôts. Le reste demeure en charges.

La date de clôture ne précède ni le dernier fait de l'ordre, ni le dernier mouvement de stock du produit.

L'annulation demande un motif. Elle est refusée dès qu'un composant est sorti ou qu'une opération est confirmée.

## Disponibilité au lancement

Le contrôle suit **Stocks → Paramètres → Traitement → Contrôle de disponibilité** : arrêté, avertir ou bloquer.

## Composant sans coût moyen

Un composant jamais entré en stock avec un prix compte pour 0. L'ordre l'affiche avant le lancement. Entrez-le en stock avec son prix, puis lancez.

**Production → Paramètres → Composant sans coût moyen au lancement** fixe la règle : ne pas contrôler, avertir (par défaut) ou bloquer le lancement.

- **Lancé malgré l'avertissement.** Le coût prévu reste figé. Le produit entre en stock sous-évalué jusqu'à la clôture de l'ordre.
- **Composant sorti à un coût de 0.** Le coût réel est lui aussi sous-évalué. L'ordre le signale, même clôturé.

## Contrôles des saisies

- **Date.** Une date future est refusée. Un mois dont les Stocks sont clôturés est refusé, même pour des minutes seules.
- **Quantité.** Une opération ne traite pas plus que les pièces bonnes de l'opération précédente. La dernière ne dépasse pas l'ordre et sa tolérance.
- **Contre-passation.** Commencez par la dernière opération.

**Production → Paramètres** permet d'accepter les dates futures et d'arrêter le contrôle des quantités.

## Fin de mois

1. Clôturez les ordres terminés.
2. Sous **Ordres de fabrication**, choisissez le mois dans **En-cours de fabrication**, puis **Comptabiliser l'en-cours**. L'écriture est datée du dernier jour et contre-passée le lendemain.
3. Si « À refaire » s'affiche, des faits du mois ont changé. **Annuler** avec un motif, puis comptabilisez de nouveau.
4. Clôturez les Stocks, puis le grand livre.

La clôture du grand livre signale les ordres à clôturer et l'en-cours manquant ou à refaire. Le niveau se règle dans **Production → Paramètres** : ne pas contrôler, informer, avertir ou bloquer.

## Lots

- **Sortie.** « Lot automatique » prend le lot qui périme le premier. Vous pouvez choisir un autre lot en stock.
- **Lot périmé choisi.** Il est refusé quand les Stocks sont réglés sur « Exclus de toutes les sorties ». Les autres réglages l'autorisent.
- **Retour.** Sans lot choisi, le composant rentre dans les lots sortis pour l'ordre, péremption la plus lointaine d'abord.
- **Entrée.** Saisissez un numéro de lot, ou laissez vide pour un numéro automatique.
- **Numéros de série.** Un produit suivi par numéro de série ne se fabrique pas encore.

**Rapports → Traçabilité des lots** montre les composants d'un lot, ou les lots où il a servi.

## Connexion coupée

Si une action échoue par coupure réseau, refaites la même saisie. QERP reconnaît la demande et ne la compte pas deux fois. Avant de recharger la page, contrôlez les mouvements de l'ordre : après un rechargement, la saisie devient une nouvelle demande.

## Limites connues

- Un ordre créé ne se modifie pas. Annulez-le et recréez-le.
- La liste montre les 200 ordres les plus récents.
