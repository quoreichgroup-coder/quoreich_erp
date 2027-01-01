# Tutoriel Fournisseurs et Grand livre

English version: [tutorial-payables.en.md](tutorial-payables.en.md).

Pour le comptable. Chaque étape se fait à l'écran. Les montants sont des exemples ; aucun taux légal n'est proposé.
Parcours automatisé équivalent : `tests/e2e/parcours/152-lots-saisie-fournisseurs.spec.ts`.

## 1. Saisir un lot de factures

1. Ouvrir **Comptes fournisseurs → Transactions → Lots**, puis **Nouveau lot**. Donner un nom clair : « Transports de décembre ».
2. **Nouvelle facture dans ce lot** : fournisseur, numéro, date, lignes. Recommencer pour chaque facture.
   Une facture saisie ailleurs va dans le lot automatique de son mois. Elle peut changer de lot tant qu'elle n'est pas soumise.
3. **Voir les comptes** montre les comptes qui seront débités et crédités. **Écritures du lot** montre tout le lot et le total par compte.
4. **Vérifier le lot** : rien n'est enregistré. Chaque facture refusée affiche son motif.
5. **Soumettre le lot** : les factures correctes partent en approbation. Les autres restent en brouillon dans le lot.

Un brouillon ou une facture soumise ne change ni la dette, ni la TVA, ni le grand livre.

## 2. Approuver

Une autre personne que l'auteur ouvre le lot, sélectionne les factures, puis **Approuver le niveau en cours**.
L'écriture est créée à la dernière approbation. Dans **Grand livre → Transactions**, elle cite son lot de saisie.

Une personne qui a modifié la facture ne l'approuve pas non plus. L'administrateur règle cette règle dans
**Paramètres → Approbation → Qui ne peut pas approuver une pièce**.

**Facture soumise par erreur.** Son auteur choisit **Rappeler en brouillon**, la corrige, puis la soumet à nouveau.
Les accords déjà donnés sont perdus. Le même bouton existe sur les demandes d'achat et les commandes.

**Écart avec la commande ou la réception.** La soumission est refusée. Deux solutions :

1. Corriger la facture.
2. Une autre personne, habilitée au rapprochement à 3 voies, ouvre la facture et choisit **Accepter l'écart**. Le motif est obligatoire.
   L'auteur soumet ensuite la facture. Si la facture est modifiée, l'acceptation tombe.

**Approbateur absent.** Dans l'onglet **Approbations**, choisir **Déléguer des approbations** : remplaçant, pièces, dates, motif.
Le remplaçant approuve au nom de l'absent, et la décision garde les deux noms. Il n'obtient aucun autre droit : ni saisie, ni paiement.
Un administrateur peut déléguer pour un approbateur déjà absent. **Retirer** arrête la délégation aussitôt.
La durée maximale se règle dans **Paramètres → Approbation**.

**Compte bancaire du fournisseur.** La fiche montre seulement les quatre derniers caractères. **Afficher** montre le compte complet
aux personnes qui paient ou qui valident les coordonnées. **Modifier** demande toujours le nouveau compte complet.

## 3. Date de facture et date comptable

- La **date de facture** fixe l'échéance et l'âge de la dette.
- La **date comptable** fixe la période. Par défaut, c'est la date de facture.
- Si la période est close, l'écriture prend le premier jour ouvert. L'écran l'annonce avant l'approbation.

## 4. Avoirs

| Cas | Où | Effet |
|---|---|---|
| Remise ou erreur sur une facture | Panneau de la facture → **Créer un avoir** | Crédite les comptes de la facture, au prorata. La répartition se modifie ligne par ligne. |
| Marchandise renvoyée | Approvisionnement → Réceptions → **Retour** | Le stock suit, puis l'avoir se comptabilise. |
| Ristourne sans facture | Onglet **Avoirs** → **Avoir sans facture** | Compte et motif obligatoires. |

Un avoir ne porte jamais une date antérieure à la date comptable de sa facture.

## 5. Utiliser une avance ou le solde d'un avoir

- **Imputer** : panneau d'une facture approuvée du même fournisseur, bloc des crédits disponibles. Le montant est modifiable.
- **Rembourser** : bouton **Rembourser** de l'avoir ou de l'avance. L'argent entre dans le compte de trésorerie choisi.
- Un paiement fait avant la facture se saisit comme **avance fournisseur**, pas comme règlement.

### Payer une facture en plusieurs fois

1. **Paramètres → Paiements → Conditions de paiement** : créez la condition, par exemple 30 % à 0 jour et 70 % à 60 jours.
2. Choisissez-la sur la fiche du fournisseur. Les nouvelles factures la reprennent.
3. La facture montre ses échéances. Un règlement partiel solde la plus ancienne d'abord.

« 30 % à la commande » se saisit comme avance fournisseur.

### Payer plusieurs fournisseurs en une fois

Ouvrez **Transactions → Paiements groupés**.

1. **Préparer un paiement groupé** : date limite des échéances, date d'exécution, compte bancaire.
2. Vérifiez les factures à payer. Les factures écartées indiquent leur raison. Vous pouvez en écarter une, ou changer son montant.
3. **Soumettre à l'approbation**. Une autre personne approuve ou renvoie.
4. **Créer le fichier bancaire**, puis envoyez-le à la banque. Sans modèle de banque, imprimez l'ordre de virement et marquez-le transmis.
5. Quand la banque répond, indiquez **Payé** ou **Rejeté** pour chaque virement, ou lisez son fichier. L'écriture naît à ce moment.

Une facture rejetée redevient payable. Le modèle de fichier de chaque banque se règle dans **Paramètres → Paiements**.

L'escompte est éteint au départ. Votre comptable choisit d'abord son compte et le traitement de la TVA.

## 6. Clôturer le mois

La préparation de clôture du grand livre signale les factures en brouillon et celles en attente d'approbation.
Par défaut, c'est un avertissement. **Paramètres → Factures non traitées à la clôture** permet de l'ignorer, d'informer ou de bloquer.
Le même réglage existe côté Clients.

Pour laisser une facture hors du mois, lui donner une date comptable du mois suivant.

## 7. Contrôler

1. **Rapports → Balance âgée** : le total doit égaler le compte fournisseurs. Une part « en attente de transfert » est montrée à part.
2. **Grand livre → Contrôle → Concordance des livres** : lignes Fournisseurs et Avances fournisseurs, écart nul attendu.
3. **Rapports → Retenues à la source** : montants prélevés à déclarer.

## 8. Solder une commande livrée en partie

Le fournisseur ne livrera pas le reste. Ouvrez **Approvisionnement → Transactions → Suivi des livraisons**.

1. Sur la commande, choisissez **Solder le reliquat**.
2. Décochez les lignes encore attendues, s'il y en a.
3. Indiquez le motif, puis validez.

Le reste sort du suivi, du stock prévu et du budget engagé. Ce qui est reçu reste à facturer. Le motif s'affiche dans le détail de la commande.

Le fournisseur livre finalement ? Dans **Commandes fournisseurs**, choisissez **Rouvrir le reliquat**, puis réceptionnez.

Rien n'a été reçu ? Annulez la commande au lieu de la solder.

## 9. Retrouver une pièce et suivre un import

Ouvrez **Approvisionnement → Transactions**.

1. Choisissez l'onglet, puis tapez un numéro ou un nom dans la recherche. Les accents ne comptent pas.
2. Cliquez sur la ligne : la pièce s'ouvre à droite. Copiez l'adresse de la page pour y revenir ou l'envoyer à un collègue.

Pour un import, ouvrez l'onglet **Dossiers d'import**.

1. Cliquez sur un compteur, par exemple **En retard** ou **À dédouaner** : la liste ne montre que ces dossiers.
2. Ouvrez un dossier. L'étape en cours et la prochaine action sont en haut.
3. Enregistrez le départ et l'arrivée dans **Suivi**, les frais dans **Coûts et douane**.
4. Glissez le connaissement ou la facture dans **Documents**, puis cliquez sur **Joindre**.

« Estimé » ou « Prévu » sous une date de départ signifie que le départ réel n'est pas encore enregistré.

## 10. Consulter un fournisseur

Ouvrez **Fournisseurs**, puis cliquez sur une ligne. La fiche s'ouvre à droite : solde dû, commandes, imports, factures, règlements, prix et documents.

Cliquez sur un numéro pour ouvrir la pièce. **Modifier la fiche** ouvre la saisie.

## 11. Estimer le coût rendu avant de commander

1. Dans la commande d'import, choisissez le fournisseur et saisissez les lignes.
2. Cliquez sur **Estimer le coût rendu**.
3. Lisez le détail des frais et le coût unitaire rendu. Si l'estimation est incomplète, l'écran nomme ce qui manque.

L'estimation n'est pas enregistrée. Le dossier d'import calcule ensuite le coût réel.

## 12. Suivre les alertes

La cloche signale une commande en retard, une expédition en retard, une pièce obligatoire manquante et une facture à payer. Cliquez sur l'alerte pour ouvrir la pièce. Elle se ferme quand la cause disparaît.

Réglages : **Approvisionnement → Paramètres → Contrôles et suivi**, et **Comptes fournisseurs → Paramètres**. Un délai vide coupe l'alerte.

## 13. Acheter en cartons, stocker en pièces

1. **Stocks → Données de base** : ouvrez l'article, ajoutez l'unité « Carton » avec son nombre de pièces.
2. **Approvisionnement → Données de base** : choisissez l'**Unité du fournisseur** et saisissez le prix du carton.
3. Dans la commande, choisissez l'article. L'unité et le prix du carton sont repris. L'équivalent en pièces s'affiche.
4. À la réception, comptez en cartons ou en pièces, au choix.
5. La facture reprend les cartons et le prix du carton. Le total est celui du fournisseur.

## 14. Classer un import en douane

1. Ouvrez le dossier d'import, onglet **Coûts et douane**.
2. Choisissez la catégorie de chaque article. L'écran nomme les articles non classés.
3. Cliquez sur **Ajouter les droits estimés au dossier**. Ils restent estimés et n'entrent pas dans le stock.
4. À la quittance, cliquez sur **Saisir le réel** et tapez le total payé.

## 15. Envoyer la commande au fournisseur

1. Une fois : **Approvisionnement → Paramètres → Courriel**, activez l'envoi et donnez l'adresse qui reçoit les réponses.
2. Ouvrez la commande approuvée, puis **Préparer l'envoi**. Le PDF est créé s'il manque.
3. Relisez le destinataire et le texte, puis cliquez sur **Envoyer**.

L'historique reste sous la commande. Un envoi « incertain » est peut-être parti : demandez au fournisseur avant de recommencer.

## 16. Signer un contrat avec un fournisseur

1. **Approvisionnement → Transactions → Contrats**, puis **Nouveau contrat**.
2. Choisissez le fournisseur, la période et les lignes avec leur prix. La quantité prévue et le montant plafond sont facultatifs.
3. **Soumettre**. Une autre personne approuve.
4. Dans une commande, le prix du contrat est repris. Au-delà du contrat, la commande l'indique.
5. Pour changer un prix ou une quantité : **Préparer un avenant**, avec un motif. Il est approuvé à son tour.

La fiche du contrat montre ce qui est commandé et ce qui reste.

## 17. Lire la note d'un fournisseur

1. **Comptes fournisseurs → Données de base** : ouvrez le fournisseur, onglet **Évaluation**.
2. Chaque critère dit d'où vient son chiffre. Aucune note n'est donnée sous trois réceptions.
3. Donnez votre avis de 1 à 5 si vous le souhaitez.

Un retour demande maintenant sa cause. Seuls un défaut et une erreur de livraison baissent la note.

## 18. Suivre un conteneur sans ressaisie

Une fois, dans **Approvisionnement → Paramètres → Achats internationaux**, raccordez une source : Maersk, CMA CGM, Hapag-Lloyd ou ShipsGo. Chaque ligne indique où obtenir la clé d'accès. La clé n'est plus jamais affichée.

1. Ouvrez le dossier d'import, onglet **Suivi**. Saisissez le connaissement, ou les numéros de conteneur, puis **Enregistrer les numéros**.
2. Cliquez sur **Suivre automatiquement**. QERP choisit la source d'après la compagnie du dossier.
3. Les étapes et l'arrivée prévue se mettent à jour seules, toutes les six heures. **Lire maintenant** force une lecture.
4. **Arrêter le suivi** garde les étapes déjà reçues.

| État affiché | Que faire |
|---|---|
| Référence inconnue | Vérifier le numéro. QERP réessaie seul |
| Crédit épuisé | Recharger le compte ShipsGo, puis relancer |
| Clé refusée | Remplacer la clé dans les paramètres |
| Source injoignable | Rien. QERP réessaie seul |

ShipsGo débite un crédit par connaissement suivi, ou par conteneur sans connaissement. Les lectures suivantes sont gratuites. L'option **Suivre chaque nouveau dossier sans clic** est éteinte au départ.

Un arrêt dans un port intermédiaire s'affiche **Transbordement** : le dossier reste en transit.

## 19. Laisser le fournisseur répondre lui-même

Une fois, dans **Approvisionnement → Paramètres → Portail fournisseur** : ouvrez le portail et vérifiez son adresse Internet. Elle doit s'ouvrir depuis l'extérieur de la société.

1. **Inviter** : fiche du fournisseur, **Accès au portail**, puis **Inviter le fournisseur**. Le message part à l'adresse de la fiche.
2. **Demander un prix** : dans la demande envoyée, **Prévenir par courriel**. L'offre arrive seule dans le comparatif.
3. **Traiter une réponse** : **Transactions → Réponses des fournisseurs**. Acceptez, ou refusez avec un motif que le fournisseur lira.
4. **Traiter une facture** : **Comptes fournisseurs → Transactions → Factures déposées**, puis **Créer le brouillon de facture**. Rien n'est comptabilisé à ce stade.

Le fournisseur ouvre son lien, reçoit un code par courriel et entre. Il n'a ni compte ni mot de passe. Il ne voit que ses pièces.

| Situation | Que faire |
|---|---|
| Lien égaré | **Renvoyer l'invitation** |
| Adresse de la fiche changée | Réinviter : l'ancien lien ne fonctionne plus |
| Fin de la relation | **Fermer l'accès** : les visites en cours s'arrêtent aussi |

Un changement de compte bancaire ne passe jamais par le portail. Appelez le fournisseur, puis suivez le double contrôle.

## 20. Régler les achats une fois pour toutes

| Besoin | Où |
|---|---|
| Taux de douane confirmés par votre transitaire | **Approvisionnement → Paramètres → Achats internationaux → Taux de douane par pays** |
| Répartition du fret, de l'assurance, du transit | même onglet, **Types de frais d'approche** |
| Dernier numéro d'expédition déjà utilisé et codes des transports | même onglet, **Codes du mode de transport** |
| Nombre d'offres minimum et validité proposée | **Contrôles et suivi → Demandes de prix** |
| Textes des invitations du portail | **Portail fournisseur → Textes des courriels** |
| Couleurs du rapport « Performance fournisseurs » | **Comptes fournisseurs → Paramètres → Général** |

Un taux de la société remplace le taux de référence. Retirez-le : la référence s'applique de nouveau.
Un texte de courriel vide redonne le texte standard. Le mot `{lien}` doit rester dans le message.

Pays, devise et Incoterm se choisissent dans une liste. Le dépôt par défaut, les conditions du fournisseur et le code TVA habituel du compte sont proposés : corrigez seulement ce qui change.

## 21. Frais d'import et clôture du mois

**Réglages, une fois** : **Approvisionnement → Paramètres → Contrôles et suivi**.

| Réglage | Au départ | Effet |
|---|---|---|
| Clôture : réceptions non facturées | Avertir | Montre la marchandise reçue dont l'achat manque aux charges |
| Clôture : frais d'import non répartis | Avertir | Montre les dossiers dont des frais facturés attendent |
| Cours des réceptions en devise | Jour de réception | Valeur du stock et des factures non parvenues |

Demandez à votre comptable de confirmer le cours choisi avant la première réception en devise.

**Dans un dossier d'import**, onglet **Coûts et douane** :

1. Un frais marqué **sans facture** a été saisi à la main. Le stock augmentera, mais aucune charge n'existe encore.
2. Quand la facture du transitaire arrive, QERP demande s'il s'agit du même frais. **Oui, garder la facture** remplace la saisie. La répartition attend votre réponse.
3. Un avoir du transitaire réduit le frais tout seul, tant que le dossier n'est pas réparti.
4. **Répartir** : la date ne peut pas précéder la dernière réception.
5. Une facture ou un avoir arrivé après apparaît sous **Factures et avoirs arrivés après la répartition**. Cliquez sur **Répartir le complément**. La part encore en stock entre au coût, le reste demeure en charge.
6. Clore un dossier avec des frais non répartis demande un motif. **Rouvrir le dossier** reste possible.

**Section obligatoire** : une facture sans la section exigée est refusée à la soumission, avec le numéro de ligne. Une réception n'est jamais bloquée : elle apparaît dans **Grand livre → Contrôle → Anomalies**.

**Voir l'écriture** : ouvrez une réception, un retour ou un dossier d'import. La liste **Écritures comptables** mène à chaque pièce.
