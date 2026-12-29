# Guide utilisateur : ordres de fabrication

Version anglaise : [user-guide-production-orders.en.md](user-guide-production-orders.en.md). Réception métier : [production-reception-metier.md](production-reception-metier.md). Préparation des nomenclatures, gammes et versions : [guide Production](../impove/MVP_PP/GUIDE_UTILISATEUR_PRODUCTION.md).

## Droits

| Action | Droit |
|---|---|
| Consulter les ordres | un droit Production |
| Créer, modifier, convertir, lancer, annuler | `production.order` |
| Déclarer la production, sortir, retourner, confirmer, entrer, annuler une entrée | `production.execute` |
| Fin technique et son annulation, clôture, en-cours | `production.close` |
| Exporter les listes | `production.export` |

Trois rôles standard existent. Attribuez-les dans **Paramètres → Rôles et autorisations**.

| Rôle | Il peut | Il ne peut pas |
|---|---|---|
| Opérateur de production | consulter, déclarer la production | créer, clôturer, exporter |
| Planificateur de production | préparer les fiches, créer et lancer les ordres, publier le plan, exporter | approuver, déclarer, clôturer |
| Responsable de production | tout le cycle, dont l'approbation et la clôture | changer les paramètres |

Le paramétrage reste à l'administrateur.

## Le tableau de bord

- Chaque chiffre ouvre la liste des mêmes lignes : à lancer, en cours, en retard, composants manquants, à clôturer, fiches à valider.
- **En-cours de fabrication à ce jour** dit aussi si le dernier mois fini est comptabilisé.
- **Ordres en retard** donne le retard en jours et ouvre chaque fiche.
- Le graphe compare les ordres finis à temps et en retard sur six mois. Un ordre sans date de besoin n'y est pas jugé.

## Les onglets des Transactions

**Ordres**, **Planification** (prévisions, programme directeur, conversion), **Approbations** et **Comptabilisation** (en-cours et transfert au grand livre).

## Terminer un ordre simple en deux gestes

1. Ouvrez l'ordre dans **Production → Transactions → Ordres**, puis **Lancer**.
2. **Déclarer la production.** La quantité restante, les minutes prévues, la sortie des composants et l'entrée du produit sont proposées. Corrigez ce qui diffère, puis **Enregistrer la production**.

Tout est enregistré ensemble. Si une partie est refusée, rien n'est enregistré. Le bouton reste bloqué quand un composant manque, et l'écran nomme ce composant.

Pour une production partielle, réduisez la quantité bonne. Une déclaration termine toutes les opérations. Pour déclarer en plusieurs fois, utilisez **Confirmer une opération**.

## La liste et la fiche

- Les boutons **À faire**, **À clôturer**, **En retard** et **Composants manquants** filtrent la liste. La recherche porte sur le numéro et l'article.
- Cochez plusieurs ordres créés pour les **Lancer** ensemble. L'export prend les ordres cochés, sinon toute la liste filtrée.
- Un clic ouvre la fiche à côté de la liste. L'étape suivante est le premier bouton. Les autres actions sont dans **Plus d'actions**. Au téléphone, ces boutons restent en bas de l'écran.
- **Aperçu PDF** et **Exporter** donnent la fiche d'atelier, avec des cases vides pour ce qui n'est pas saisi.
- L'onglet **Pièces jointes** reçoit les plans et photos. Un ordre clôturé ou annulé n'accepte plus de suppression libre.

## Le cycle complet

1. **Créer.** **Production → Transactions → Ordres → Nouvel ordre**, ou **Planification → Programme directeur à convertir** pour convertir un ou plusieurs besoins.
2. **Lancer.** Les taux horaires et le coût prévu sont figés. Les composants non sortis sont réservés pour l'ordre.
   Avant le lancement, **Modifier** change la quantité, les dates et les dépôts.
3. **Tout sortir** prend le reste de chaque composant. **Sortir des composants** permet de corriger les quantités et de choisir un lot.
4. **Confirmer une opération** : les minutes, la quantité bonne et le rebut de chaque opération. Avec la consommation automatique, la dernière opération sort les composants des pièces bonnes et du rebut. Exemple : 90 bonnes et 10 au rebut sortent les composants de 100 pièces.
5. **Entrer en stock** le produit fini, en une ou plusieurs fois, au coût prévu unitaire.
   **Annuler l'entrée**, dans l'onglet Mouvements, ressort le produit avec un motif.
6. **Fin technique**, puis **Clôturer**. Avant la clôture, **Annuler la fin technique** relance l'ordre, avec un motif. L'écart entre le coût réel et la valeur entrée va au stock pour les pièces de cet ordre encore présentes, dans tous les dépôts. Le reste demeure en charges.

La date de clôture ne précède ni le dernier fait de l'ordre, ni le dernier mouvement de stock du produit.

L'annulation demande un motif. Elle est refusée dès qu'un composant est sorti ou qu'une opération est confirmée.

## Disponibilité au lancement

Le contrôle suit **Stocks → Paramètres → Traitement → Contrôle de disponibilité** : arrêté, avertir ou bloquer.

## Réapprovisionnement

Un ordre lancé compte dans le stock prévisionnel. Un ordre seulement créé ne compte pas.

- Les composants encore à sortir sont réservés au dépôt de sortie.
- La quantité encore à entrer est attendue au dépôt d'entrée, rebut confirmé déduit. Elle est en retard quand la date de fin est passée.
- **Stocks → Données de base → Réapprovisionnement** affiche « dont 6 en fabrication » sous la quantité attendue.
- La **fin technique** ou l'annulation retire l'ordre du calcul.
- Ne réservez pas à la main les composants d'un ordre lancé : ils compteraient deux fois.

**Approvisionnement → Paramètres → Contrôles et suivi** permet d'arrêter ce calcul. Il est activé par défaut. QERP ne propose pas encore d'ordres de fabrication.

## Composant sans coût moyen

Un composant jamais entré en stock avec un prix compte pour 0. L'ordre l'affiche avant le lancement. Entrez-le en stock avec son prix, puis lancez.

**Production → Paramètres → Composant sans coût moyen au lancement** fixe la règle : ne pas contrôler, avertir (par défaut) ou bloquer le lancement.

- **Lancé malgré l'avertissement.** Le coût prévu reste figé. Le produit entre en stock sous-évalué jusqu'à la clôture de l'ordre.
- **Composant sorti à un coût de 0.** Le coût réel est lui aussi sous-évalué. L'ordre le signale, même clôturé.

## Contrôles des saisies

- **Heures de travail.** Cochez **Saisir les heures de début et de fin** pour situer le travail, à l'heure du site. Les minutes se calculent, et vous pouvez en retirer une pause. Seules les minutes comptent dans le coût.
  **Production → Paramètres → Exiger les heures de début et de fin** les rend obligatoires. Ce réglage est arrêté par défaut. Une confirmation enregistrée sans heures ne se complète pas : contre-passez-la, puis ressaisissez-la.
- **Date.** Une date future est refusée. Un mois dont les Stocks sont clôturés est refusé, même pour des minutes seules.
- **Quantité.** Une opération ne traite pas plus que les pièces bonnes de l'opération précédente. La dernière ne dépasse pas l'ordre et sa tolérance.
- **Contre-passation.** Commencez par la dernière opération. Elle annule aussi les composants sortis et le produit entré par cette confirmation.
- **Entrée automatique.** **Production → Paramètres → Entrée automatique du produit fini** coche l'entrée d'avance à la confirmation finale. Ce réglage est arrêté par défaut.

**Production → Paramètres** range les règles par carte. Chaque carte demande un motif et s'enregistre seule. Quitter la page avec une saisie en cours demande confirmation.

**Production → Paramètres** permet d'accepter les dates futures et d'arrêter le contrôle des quantités.

## Fin de mois

1. Clôturez les ordres terminés.
2. Dans l'onglet **Comptabilisation**, choisissez le mois, puis **Comptabiliser l'en-cours**. L'écriture est datée du dernier jour et contre-passée le lendemain.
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

- Un ordre lancé ne se modifie pas.
- La liste montre les 500 ordres les plus récents et l'annonce. Utilisez la recherche pour trouver un ordre plus ancien.
