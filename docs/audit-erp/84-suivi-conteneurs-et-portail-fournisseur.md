# 84. Suivi automatique des conteneurs et portail fournisseur

**État : 30/12/2026. Conception des lots 9 et 10. Aucun code écrit.** Périmètre MVP Achats et fournisseurs.

## Lot 9 : suivi automatique des conteneurs

### Constat

| Sujet | Aujourd'hui |
|---|---|
| Réception des événements | Existe (V134) : adresse propre à la société, format DCSA |
| Demande de suivi | Aucune. L'utilisateur doit inscrire chaque connaissement chez le prestataire, à la main |
| Prestataire réel | Aucun ne peut être lu : ShipsGo n'envoie pas le format DCSA |
| Serveur sur site | Non joignable depuis Internet, il ne peut rien recevoir |
| Transbordement | **Défaut** : une arrivée à un port intermédiaire marque le dossier « arrivé » (`dcsa_event_code`, `shipment_event_effects`) |
| Événement sans dossier | Compté, puis perdu |

### Prestataires comparés

| | ShipsGo | Terminal49 | Compagnie (Maersk) |
|---|---|---|---|
| Couverture visée | Plusieurs compagnies | Surtout l'Amérique du Nord pour les données de terminal | Une seule compagnie |
| Prix | 1 crédit par expédition créée ; une page du site cite aussi des frais annuels d'API | Gratuit jusqu'à 10 conteneurs, mais sans lecture ni envoi automatique | Non confirmé |
| Lecture après inscription | Oui | Offre payante | Oui, clé liée au code client |
| Signature des envois | HMAC-SHA256 | HMAC | Sans objet |

Sources : [ShipsGo, document de l'API](https://api.shipsgo.com/docs/v2), [ShipsGo, API conteneurs](https://shipsgo.com/ocean/container-tracking-api), [Terminal49, comparaison avec ShipsGo](https://terminal49.com/docs/migrate/shipsgo.md), [Maersk, démarrage](https://developer.maersk.com/support/getting-started-api). La page de prix de ShipsGo n'a pas pu être lue : le montant est à confirmer avant l'abonnement. La couverture des ports de Dakar, Abidjan, Lomé, Téma et Cotonou est à vérifier avec un vrai connaissement.

### Proposition

1. **Inscription.** Un dossier d'import avec connaissement ou conteneur propose « Suivre automatiquement ». Un bouton, car chaque inscription coûte un crédit. Réglage pour inscrire sans bouton, éteint à la livraison.
2. **Lecture périodique** par le serveur, toutes les six heures et réglable. Elle marche aussi sur site. Dans le nuage, la réception directe s'ajoute, signature vérifiée.
3. **Traduction** des mouvements du prestataire vers les étapes QERP. Une arrivée ailleurs qu'au port final devient « Transbordement ». La même règle corrige le format DCSA.
4. **Arrivée prévue** : la date change, l'ancienne reste visible. L'alerte de retard existante (V624) la reprend.
5. **États lisibles** sur le dossier : inscrit, suivi, introuvable chez la compagnie, crédit épuisé, clé refusée. Jamais d'échec silencieux.
6. **Clé du prestataire** : jamais relue par un utilisateur, comme aujourd'hui.

Le suivi à la main et par fichier reste disponible. Sans abonnement, rien ne change.

## Lot 10 : portail fournisseur

### Constat

- Le fournisseur reçoit sa commande par courriel (V652). Il répond par courriel, l'acheteur ressaisit tout.
- Les fonctions internes existent : accusé de réception (V56), offre de prix (V139), pièces jointes (V138).
- Un compte QERP donné à un fournisseur ne convient pas : il lirait les données ouvertes à tout membre de la société.

### Référence SAP

SAP Business Network envoie la commande par courriel avec un bouton qui ouvre la pièce. Le compte standard est gratuit : confirmation, avis d'expédition, facture. Source : [SAP, fonctions des comptes fournisseurs](https://www.sap.com/sea/products/business-network/suppliers/features.html).

### Proposition

1. **Lien sécurisé par fournisseur, sans mot de passe.** Le lien du courriel ouvre une page, puis un code à usage unique part à l'adresse de la fiche fournisseur. Lien daté et révocable.
2. **Accès étroit.** Le fournisseur ne lit aucune table. Quelques fonctions fermées lui rendent ses seules pièces, jamais un prix concurrent ni un stock.
3. **Ce qu'il peut faire :**

| Action | Effet dans QERP |
|---|---|
| Voir ses commandes et les imprimer | Lecture |
| Confirmer, proposer une autre date | Proposition : l'acheteur accepte ou refuse |
| Répondre à une demande de prix | Offre enregistrée, marquée « saisie par le fournisseur » |
| Annoncer une expédition | Transporteur, connaissement, conteneur : remplit le suivi du lot 9 |
| Déposer sa facture | Fichier et montants en file d'attente. Un comptable crée la facture |
| Voir l'état de ses factures | Reçue, approuvée, payée, date prévue |

4. **Coordonnées bancaires : non modifiables par le portail.** Un faux changement de compte détournerait un paiement. Le changement garde le double contrôle (V56).
5. **Français et anglais**, téléphone compris.
6. **Éteint à la livraison**, activé par société puis par fournisseur.

### Dépendances du propriétaire

| Besoin | Lot |
|---|---|
| Compte ShipsGo et un vrai connaissement pour l'essai réel | 9 |
| Adresse Internet en HTTPS pour le portail, surtout sur site | 10 |
| Mot de passe d'application de la boîte d'envoi (déjà demandé au lot 7) | 10 |

## Ordre

Lot 9 d'abord : il est plus court et le lot 10 s'appuie sur lui. Numéros réservés : V656 à V659 pour le lot 9, V660 à V665 pour le lot 10.
