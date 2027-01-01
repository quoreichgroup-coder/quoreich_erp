# 87. Recette du module Achats et Comptes fournisseurs

31 décembre 2026. Demande du propriétaire : rejouer tous les parcours des lots 1 à 10, contrôler les écrans, chercher les règles figées et les saisies inutiles, corriger.
Ce document rapporte des essais. **L'acceptation du module reste une décision du propriétaire.**

## Ce qui a été contrôlé

| Contrôle | Portée |
|---|---|
| Parcours réels | Base PostgreSQL, API Java et écran réels ; deux comptes, un auteur et un approbateur |
| Tour des écrans (parcours 174) | 13 pages, tous les onglets, première pièce de chaque liste ; 390, 768 et 1366 px ; français et anglais ; 474 captures |
| Essais d'écran simulés | Fichiers Achats, Comptes fournisseurs, demandes de prix, retours, réapprovisionnement |
| Essais de base et d'API | Schéma, isolation des sociétés, gardes de module, contrat de l'API, portail et nouveaux réglages |

Le tour échoue si un écran déborde, si deux commandes se recouvrent, si un texte est coupé ou écrasé, si un champ n'a pas de libellé, si une cible fait moins de 44 px au téléphone, ou si le navigateur ou le serveur signale une erreur.

## Résultats

| Essai | Résultat au 31/12/2026 |
|---|---|
| Parcours réels du module | tous réussis |
| Tour des écrans | 6 sur 6, aucun constat |
| Essais d'écran simulés | 221, tous réussis (2 corrigés puis rejoués) |
| Suite unitaire complète | 2 316 réussis |

## Défauts trouvés et corrigés

### Calcul et comportement
| Défaut | Correction |
|---|---|
| « Reste à payer » de la liste des factures comptait les brouillons et les factures non approuvées | Seules les factures approuvées comptent, comme au tableau de bord |
| Sur site, retirer un frais, une règle de frais ou une commande d'un dossier d'import affichait une erreur alors que le retrait était fait | Le client accepte une réponse sans corps |
| Délais d'achat négatifs quand demande et commande sont du même jour | Un délai commence à zéro |
| Le journal des achats montrait le titre du niveau à la place de la personne ; celui des factures montrait un identifiant et un détail en anglais | Nom de la personne et libellé de l'écriture |
| Transitaire, transport et Incoterm d'un dossier d'import ne se modifiaient plus après sa création | Modifiables dans l'onglet Résumé |

### Réglages qui étaient figés
| Avant | Maintenant |
|---|---|
| Taux de douane lisibles seulement en base | Réglables par société ; la référence reste intacte |
| Types de frais d'approche sans écran | Libellé, nature, répartition, inclusion dans le coût du stock |
| Nombre d'offres minimum, validité et deuxième personne d'une demande de prix sans écran | Carte « Demandes de prix » |
| Textes des courriels du portail écrits dans le code | Huit textes réglables, lien personnel obligatoire |
| Seuils 90 % et 70 % du paiement à temps écrits dans le code | Réglables dans Comptes fournisseurs → Paramètres |
| Codes de transport et dernier numéro d'expédition sans écran | Réglables avec les achats internationaux |

### Saisies évitées
- Pays, devise, Incoterm et compte de retenue se choisissent dans une liste.
- Dépôt par défaut, conditions du fournisseur, validité d'une offre, devise du catalogue et code TVA du compte sont proposés.
- Une ligne libre de demande de prix peut reprendre un article.
- Un seuil d'approbation se modifie sans être supprimé puis recréé.

### Lecture
- Sigles PR, PO, GR, 3WM et SLA remplacés par des mots.
- Contrôle des achats : listes standard, avec le numéro et le fournisseur de la pièce à approuver.
- Texte réduit à une lettre par ligne dans les demandes en approbation et dans le guide au téléphone.
- Graphiques : noms qui se recouvraient, axes sans unité.
- Délégations terminées repliées. Onglet « Devise » sans réglage retiré.

## Points qui ne sont pas des défauts
- **Écart de 380 001 XOF entre la balance âgée et le compte 401 du jeu d'essai** : il vient des dettes reprises dont le solde d'ouverture n'est pas passé au grand livre de cette société. L'écran l'affiche et l'explique.
- **« Membre de la société »** : les comptes d'essai n'ont pas de nom.
- **Numéro d'expédition avec XXX** : le dossier est ouvert avant de connaître le transitaire ou le transport. Un numéro donné ne change pas.

## Ce qui n'est pas prouvé
- Aucun courriel réel envoyé ; boîte de courriel d'essai.
- Fonctions nuage `supplier-portal` et `shipment-tracking` jamais exécutées dans le nuage.
- Aucun vrai connaissement suivi, aucune vraie banque.
- Taux de douane non confirmés par un transitaire. Compte d'escompte et TVA de l'escompte non confirmés par un comptable.
- Parcours 100, 108 et 109 (projets, paie) : ils échouent sur cette base faute de salariés. Hors du module.

## Réglages présents en base et sans effet
`sla_warning`, `sla_critical`, `early_payment_discount_pct`, `discount_window_days`, `ap_notification_rules`, `ap_numbering_series`. Aucun écran ne les montre. À retirer dans un lot technique, sur accord.
