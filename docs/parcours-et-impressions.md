# Parcours métier et impressions QERP

Le guidage fait partie des écrans existants. Il n’ajoute pas d’assistant séparé ni de validation métier parallèle.

## Guidage des pièces

Le bloc « Parcours de la pièce » affiche le statut, la prochaine étape et, si les droits le permettent, l’action existante. Il reste hors du contenu imprimé.

| Situation | Comportement |
| --- | --- |
| Demande d’achat approuvée | Proposer sa conversion avec l’action existante. |
| Demande convertie | Ouvrir la commande si elle appartient à la liste déjà autorisée. |
| Commande réceptionnable | Préparer la réception avec la commande et le fournisseur ; garder le calcul existant du restant et les quantités saisies. |
| Livraison facturée | Ouvrir la facture préparée dans la liste autorisée ; son statut brouillon reste explicite avant émission. |
| Facture fournisseur rejetée | Rendre sa correction accessible depuis son détail. |
| Pièce annulée, terminée ou utilisateur sans droit | Expliquer la situation sans proposer une progression interdite. |

Une référence reçue dans l’URL ne déclenche pas de recherche élargie par identifiant. Les pièces liées sont résolues dans les listes déjà chargées pour la société et les droits courants. Les décisions d’approbation, la séparation des tâches, les crédits, les quantités et les montants restent contrôlés par les traitements existants.

## Document à l’écran

Les détails gardent trois zones : **En-tête** (identité et références), **Lignes** (tableau avec défilement local si nécessaire), **Pied** (totaux). Le guidage et les commandes d’export sont en dehors de ces zones.

L’action principale **Aperçu et impression** capture le contenu visible au clic. Une modification ultérieure des données de l’écran ne remplace pas silencieusement le document déjà ouvert. **Exporter** regroupe les formats disponibles. Le composant commun sert aussi aux pièces et rapports construits à la demande ; certains boutons spécialisés, notamment le bulletin de paie et la lettre de demande de prix, conservent leur téléchargement direct.

## Format du PDF local

- Papier A4, portrait par défaut ; paysage lorsque le modèle de la pièce le demande.
- Première page : identité de la société, titre, références, puis tableau.
- Pages suivantes : référence complète et identité compactes ; reprise des en-têtes de colonnes lorsque le tableau continue.
- Totaux et récapitulatif TVA séparés des lignes ; disposition côte à côte seulement si la largeur et la longueur le permettent.
- Observations, montant en lettres et coordonnées de règlement : retours à la ligne mesurés et continuation sur la page suivante.
- Signatures : cadres réservés, répartis en plusieurs rangées ou pages selon leur nombre et l’orientation.
- Pied : identité, référence, mention QERP et « Page n / N », avec espace réservé dans le corps.
- Brouillon : filigrane sur chaque page. Devises, taux, montants et mentions viennent du modèle métier ; le moteur de mise en page ne les recalcule pas.

Le moteur navigateur utilise les polices PDF intégrées existantes ; il n’embarque pas les polices variables du site. Les modèles archivés gardent leurs propres polices et styles publiés.

## Aperçu et archives

L’aperçu affiche un Blob PDF validé. L’iframe, le téléchargement et le lien d’ouverture pour impression partagent une seule URL. Fermer ou remplacer l’aperçu libère cette URL ; un chargement terminé après fermeture ne rouvre pas la fenêtre. Le focus revient au bouton d’origine.

Une erreur laisse une relance explicite. Sur un appareil sans lecteur PDF intégré, **Ouvrir pour imprimer** ou **Télécharger le PDF** restent accessibles.

Une archive prête est lue depuis son stockage existant, avec contrôle de l’en-tête PDF, de la taille maximale de 25 Mio et de l’empreinte SHA-256. L’API porte la session ; le stockage nuage utilise son URL signée courte. Aucun aperçu ne crée ni ne remplace une édition. Les anciens PDF gardent leurs octets et leur mise en page. Une nouvelle version du modèle doit être publiée et une nouvelle édition demandée pour changer un rendu archivé.

L’adaptateur Java demande `printBackground=true`, comme le worker nuage, afin de conserver les fonds du modèle. Ce changement nécessite le redémarrage ou le déploiement habituel de l’API ; une mise à jour du front ne remplace pas un service déjà lancé.

## Vérification

Les tests unitaires couvrent la pagination avec de vrais objets jsPDF, les taxes nombreuses, les totaux longs, l’intégrité des archives, les courses de chargement et le retour du focus. Les tests navigateur contrôlent les parcours guidés, les fichiers téléchargés et l’aperçu à 375 et 1280 px. Des PDF de 60 lignes avec observations longues et quatre signatures sont rendus en images en portrait et paysage pour vérifier visuellement chaque page.

Ces tests d’interface utilisent des données simulées. Ils ne remplacent pas une recette de bout en bout dans une société de test avec les droits, les modèles publiés, les migrations et le moteur PDF de l’installation cible.
