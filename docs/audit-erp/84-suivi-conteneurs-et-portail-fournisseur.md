# 84. Suivi automatique des conteneurs et portail fournisseur

**État : 30/12/2026. Lot 9 (V656) dans main, lot 10 (V660) codé en local. Rien en production.** Périmètre MVP Achats et fournisseurs.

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

### Réalisé (V656)

La conception partait de ShipsGo seul. Le propriétaire a demandé une source non payante. Il n'existe pas de logiciel libre qui fournisse ces données : elles appartiennent aux compagnies. Le lot lit donc aussi les compagnies en direct, au format ouvert DCSA 2.2.

| Source | Accès | Coût connu au 30/12/2026 |
|---|---|---|
| Maersk | Clé et code secret, compte client | « Certaines API sont gratuites, d'autres payantes » ([Maersk](https://www.maersk.com/support/faqs/do-i-need-to-pay-to-use-your-api)). Le suivi n'est pas précisé |
| CMA CGM | Clé | Non confirmé |
| Hapag-Lloyd | Clé et code secret | Non confirmé |
| ShipsGo | Clé | 500 crédits pour 1 000 $, soit 2 $ par expédition. Trois crédits offerts, validité un an (capture du propriétaire). Accès API compris ou non : à confirmer |

| Point | Choix |
|---|---|
| Adresses | Table de référence `shipment_tracking_providers`, jamais saisies : une société ne peut pas faire appeler une adresse de son choix |
| Clés | `shipment_tracking_sources`, illisible par tout utilisateur. `shipment_tracking_options()` dit seulement si une clé est posée |
| Source d'un dossier | Celle de la compagnie du dossier, sinon ShipsGo, sinon la seule raccordée |
| Référence | Le connaissement, un seul crédit. Sans lui, un suivi par conteneur |
| Lecture | `shipment_tracking_claim` réserve, le serveur lit, `shipment_tracking_store` interprète. Java et la fonction `shipment-tracking` partagent donc les mêmes règles |
| Transbordement | Port final annoncé par la source, sinon un départ postérieur. L'arrivée démentie rend le dossier « en transit ». Vaut aussi pour la réception V134 |
| Estimation remplacée | L'ancienne ligne disparaît, `initial_eta` garde la première date annoncée |
| Clé refusée | La source se bloque jusqu'à une nouvelle clé : aucun appel inutile |
| Réception directe ShipsGo | Non retenue : la lecture périodique suffit, sur site comme dans le nuage |
| Une lecture à la fois | Bail d'un quart d'heure (`lease`) : deux serveurs ou deux clics n'inscrivent pas deux fois, une réponse tardive est ignorée |
| Relecture | Une étape connue n'est jamais réinsérée : une date corrigée à la main reste. Vaut aussi pour la réception V134 |
| Fin du suivi | Quand chaque conteneur annoncé est sorti et que plus rien n'est prévu |
| Transferts de transit automatiques (V132) | Faits au nom de la personne qui a demandé le suivi. Un dossier inscrit sans clic n'en déclenche pas |
| Connaissement | Saisi ou modifié dans l'onglet Suivi, tant que le suivi ne tourne pas. Un dossier ouvert par l'approbation de la commande n'avait aucun champ pour le recevoir |
| Réglages | `import_settings.tracking_refresh_hours` (6), `tracking_auto_start` (éteint) |

**Non vérifié :** aucune vraie clé n'a servi. Les formats viennent de la documentation publique ; les adresses de CMA CGM et de Hapag-Lloyd répondent « non autorisé » sans clé, celle de Maersk refuse l'appel. Le préfixe « MAEU » retiré du connaissement Maersk est une hypothèse. Un essai avec un vrai connaissement reste à faire.

**Mise en service :** sur site, rien à régler (`qerp.purchasing.tracking-enabled=false` arrête la lecture). Dans le nuage, publier la fonction `shipment-tracking`, poser `SHIPMENT_TRACKING_SECRET` et programmer un appel toutes les dix minutes ; sans planificateur, seul le bouton lit.

Essais : `SuiviConteneursIT`, `shipment-auto-tracking.test.ts`, `achats-suivi-conteneurs.spec.ts`, parcours 171 (`E2E_SUIVI`, fausse source).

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

### Réalisé (V660)

**Ce que voit le fournisseur** (page `/portail`, sans compte) :

1. Il ouvre son lien personnel, puis demande un code à six chiffres. Le code part à l'adresse de sa fiche.
2. Il voit ses commandes approuvées, ses demandes de prix et ses factures. Rien d'autre.
3. Il confirme une date, remet ses prix, annonce une expédition ou dépose une facture.
4. Il lit la réponse de l'acheteur, avec le motif en cas de refus.

**Ce que fait l'acheteur** :

| Écran | Geste |
|---|---|
| Approvisionnement, Paramètres, « Portail fournisseur » | Ouvrir le portail, donner son adresse Internet, choisir ce que le fournisseur peut faire |
| Fiche fournisseur | Inviter, copier le lien, fermer l'accès, voir la dernière visite |
| Demande de prix envoyée | « Prévenir par courriel » : le fournisseur chiffre lui-même |
| Transactions, « Réponses des fournisseurs » | Accepter ou refuser avec un motif |
| Comptes fournisseurs, « Factures déposées » | Créer le brouillon de facture, fichier joint |

**Règles tenues** :

- Fermé à la livraison. Le portail s'ouvre par société, l'accès par fournisseur.
- Une confirmation sans changement de date ni message est enregistrée d'office. Ce réglage se coupe.
- Une autre date attend l'acheteur. Une facture déposée ne comptabilise rien.
- Si l'adresse de la fiche change, l'ancien lien cesse de fonctionner. Il faut réinviter.
- Fermer l'accès termine aussi les visites en cours.
- Les coordonnées bancaires ne sont ni demandées ni modifiables ici.
- Les refus montrés au fournisseur sont des clés traduites, jamais un message interne.

**Sécurité** (relecture séparée du 30/12/2026, cinq points corrigés) :

- Cinq essais par code, six codes par heure, vingt par jour. Après vingt codes faux, le lien est bloqué : il faut réinviter.
- Le fichier d'une facture n'est lu qu'après contrôle de la visite et de la taille annoncée.
- Les notes de l'acheteur et ses factures en brouillon ne sont jamais montrées.
- Le courriel de commande ne contient le lien que s'il part à l'adresse de la fiche. L'historique garde un repère, pas le lien.
- Liens fermés, codes et visites sont illisibles par tout utilisateur ; codes et visites sont hachés.

**Droits** : `procurement.portal` pour inviter ; `procurement.settings` pour régler. Chaque réponse demande le droit de son objet : suivi, import ou facture fournisseur.

**Mise en service dans le nuage** (sur accord) : V660, fonction `supplier-portal`, `scripts/schema/supabase-platform.sql` rejoué, secrets SMTP. Sur site : variables `QERP_SMTP_*` et une adresse HTTPS ouverte sur l'extérieur.

Essais : `PortailFournisseurIT`, `supplier-portal.test.ts`, `achats-portail-fournisseur.spec.ts`, parcours 173 (`E2E_BOITE`, fausse boîte de courriel ; `E2E_FILM=1` pour la vidéo).

### Dépendances du propriétaire

| Besoin | Lot |
|---|---|
| Compte ShipsGo et un vrai connaissement pour l'essai réel | 9 |
| Adresse Internet en HTTPS pour le portail, surtout sur site | 10 |
| Mot de passe d'application de la boîte d'envoi (déjà demandé au lot 7) | 10 |

## Ordre

Lot 9 d'abord : il est plus court et le lot 10 s'appuie sur lui. Numéros réservés : V656 à V659 pour le lot 9, V660 à V665 pour le lot 10.
