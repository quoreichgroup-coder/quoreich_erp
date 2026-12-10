# Parcours métier simples et impressions QERP

## Demande et décisions

L’utilisateur demande de poursuivre la recette, de rendre le BP (Business Process) simple et de soigner les documents imprimés ou prévisualisés : en-tête, contenu et pied de page. Il a choisi le **guidage dans les écrans actuels**, plutôt qu’un assistant séparé. La charte QERP et les conventions responsive restent celles déjà validées.

Approches considérées : guider les pièces et relier leurs étapes existantes ; créer un assistant séparé ; reconstruire les workflows. Le premier choix réduit les recherches et les ressaisies en réutilisant les validations actuelles. L’assistant ajouterait des écrans ; une reconstruction des workflows n’est pas nécessaire pour cette demande.

## Parcours

Les premiers parcours complets sont achats → réception → facture fournisseur → règlement et devis → commande client → livraison → facture client → encaissement. Dans le détail, un bloc léger indique le statut, la prochaine action et les pièces associées. Les libellés sont métier : « Créer la commande fournisseur/client », « Valider la réception », « Préparer la facture », « Émettre la facture ». Une facture préparée n’est pas présentée comme émise.

Les accès directs ouvrent une pièce uniquement à partir des lectures déjà autorisées. La réception d’une commande peut reprendre sa sélection dans le formulaire existant. Les validations, quantités restantes, devises, taux, approbations et séparations des tâches restent contrôlés par les mécanismes existants. Aucune progression antérieure n’est présentée comme accomplie quand une facture a été créée directement.

## Document et aperçu

Le même PDF sert à l’aperçu, à l’ouverture pour impression et au téléchargement. La génération retourne un Blob sans imposer un téléchargement. Le téléchargement actuel reste compatible pour les appelants existants. L’aperçu est une fenêtre responsive avec chargement, erreur explicite, relance, téléchargement et ouverture pour impression ; les URL temporaires sont libérées et le focus rendu à l’initiateur.

Les documents locaux suivent le moteur commun : A4 portrait par défaut, paysage lorsque le type de pièce le prévoit. L’en-tête porte l’identité de la société émettrice, le type et la référence du document, les dates et le tiers. Le tableau reprend ses en-têtes sur chaque page. Les pages suivantes gardent une identification compacte. Les totaux et la TVA restent dans leur devise et leurs valeurs fournies ; les mentions, le montant en lettres et les signatures suivent dans des blocs dont la hauteur est réellement mesurée.

Le pied de page et la pagination sont réservés sur toutes les pages. Les notes longues et les séries de signatures peuvent passer à la page suivante ; aucun contenu n’est tronqué pour tenir sur une page. Les libellés ou montants longs se replient. Les états vides ont un libellé explicite. Le brouillon reste marqué sur toutes ses pages.

Les archives prêtes sont prévisualisées à partir de leurs octets vérifiés et conservés. Leur empreinte, leur instantané et leur modèle publié restent la preuve de l’édition. La création d’un aperçu ne crée pas une édition ni un remplacement. L’API Java et le rendu nuage utilisent explicitement le même réglage de fond d’impression.

## Validation et livraison

Tests de parcours pour états, droits, navigation liée, réception préremplie et facture brouillon ; tests de gestion des Blob, erreurs, fermeture et focus. Rendus PDF réels sur pièces vides/courtes/longues, longues identités/notes, taxes, signatures, devises, portrait et paysage. Relecture des pages rendues en image, puis tests ciblés, TypeScript, lint, i18n et compilation.

Les travaux déjà présents dans le workspace sont conservés. Les commits sont explicites et vérifiés, sans staging global des audits utilisateur ou des travaux backend encore distincts. L’aperçu local conserve son API. La livraison décrit les parcours et les familles d’impression effectivement validés.
