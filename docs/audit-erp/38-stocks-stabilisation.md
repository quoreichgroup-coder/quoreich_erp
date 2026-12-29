# Stocks — revue de stabilisation du 29 novembre 2026

## État de livraison

Le lot **V166 est déployé localement**, après autorisation explicite du propriétaire le 29 novembre 2026. Le frontend est disponible sur `http://localhost:8081` et l’API sur `http://localhost:8093`. La jumelle Supabase est préparée ; cette opération concerne l’installation locale. Aucun commit ni push n’a été effectué.

Les vérifications utilisent des bases PostgreSQL jetables et un frontend de recette séparé. Elles valident les comportements applicatifs décrits ici ; elles ne constituent ni une certification comptable ni une recette sur les données du client.

**Revue complémentaire du 30 novembre 2026 :** la recette du propriétaire a révélé des écarts dans le catalogue, l'import et les parcours de saisie. Ils sont détaillés dans [la fiche 39](39-stocks-catalogue-parcours-et-references.md), avec comparaison aux références SAP, Sage X3 et Odoo. Le déploiement technique de V166 reste acquis ; le module requiert cette stabilisation fonctionnelle avant de pouvoir être déclaré prêt pour le MVP.

## Corrections métier et données

| Déclencheur | Comportement corrigé |
|---|---|
| Sortie depuis un dépôt moins approvisionné que le stock global | Contrôle du disponible dans le dépôt demandé. Une sortie sans dépôt vérifie le reliquat réellement non affecté. Le réglage de stock négatif reste applicable aux ajustements. |
| Comptage historique d’un seul dépôt | L’écart se calcule contre le stock du dépôt, sans remplacer le stock global de l’article. |
| Transfert entre dépôts | Contrôle du stock source, conservation des coûts et de l’ancienneté des couches, référence commune réelle pour les deux mouvements. Le transfert ne crée pas de stock négatif fictif, même si les ajustements négatifs sont autorisés. |
| Réception concurrente d’un ajustement ou d’une livraison | Verrouillage du périmètre avant lecture du coût ; la sortie utilise le coût actualisé. |
| Frais d’approche capitalisés | Mise à jour des couches de réception encore présentes et du coût moyen. Un retour fournisseur sort au coût de stock frais inclus ; les lignes de retour et l’avoir conservent leur prix fournisseur. |
| Livraison client | Choix explicite du dépôt par ligne. À défaut : dépôt de l’article, réglage de la société, seul dépôt suffisamment approvisionné, puis reliquat non affecté suffisant. Plusieurs dépôts admissibles sans défaut imposent un choix. Un utilisateur Ventes peut consulter cette liste sans obtenir les droits Stocks. |
| Retour fournisseur | Reprise du dépôt de la réception d’origine et contrôle de son disponible. |
| Modification d’un dépôt de transit | L’API conserve et expose son type et son pays. |
| Stock partiellement affecté à des dépôts | La valorisation conserve le reliquat non affecté. Le périmètre des articles actifs est cohérent entre vues comparées. |
| Changement de société ou liste dépassant une page | Clés de cache et lectures limitées à la société sélectionnée ; pages épuisées avant agrégation/export. Les erreurs et paginations qui n’avancent plus sont signalées. |
| Réception, livraison, retour, import, ajustement ou inventaire validé | Invalidation commune des vues de stock, valorisation, rotation, vieillissement et analyses ; les écrans déjà consultés ne gardent pas les anciens chiffres. |

Les nouveaux helpers SQL sont privés. Les wrappers publics d’activation des modules et les droits existants sont conservés. Les anciennes migrations appliquées ne sont pas réécrites.

## Clôture et valorisation

La nouvelle clôture reconstitue la situation à la fin du mois demandé à partir des mouvements opérationnels et des frais enregistrés. Elle ne photographie plus le stock courant pour un mois passé. Un mouvement opérationnel validé reste pris en compte même si son écriture attend le passage au Grand livre.

Le nouvel instantané conserve `currency`, `basis`, `as_of` et `lines`. Les anciens instantanés restent inchangés ; en l’absence de devise ou de base figée, l’écran et le document indiquent un **historique à vérifier**, sans leur attribuer la devise actuelle de la société.

La clôture refuse un historique incomplet ou non rapproché : ouverture inexpliquée, anciennes couches non traçables, transfert ancien non apparié, frais impossibles à attribuer, stock historiquement négatif ou ordre des événements ambigu. En FIFO, deux entrées simultanées à coûts ou provenances différents sont également refusées lorsque leur ordre ne peut pas être établi. Ce contrôle s’applique même si toutes les couches ont été consommées depuis le mois demandé.

**Limite comptable existante :** les sorties et écritures de mouvements sont au **CMP**. Le FIFO concerne les couches, les états comparatifs et la valorisation des clôtures ; ce lot ne livre pas un moteur de comptabilisation permanente au coût FIFO. Une recette demandant une concordance comptable FIFO nécessite un lot complémentaire. La méthode de l’article est prioritaire pour ses états ; le réglage société reste un défaut et ne transforme pas les articles déjà paramétrés.

## Écrans, parcours et design system

- Tableau de bord, données de base, transactions, contrôle, rapports et paramètres contrôlés à **320, 390, 768 et 1440 px**, avec leurs onglets.
- Indicateurs et listes du tableau de bord limités au même dépôt ; mouvements du mois arrêtés à aujourd’hui ; transfert identifié compté une seule fois.
- Devise de la société pour les vues courantes, devise figée pour les clôtures. Les quantités et coûts fractionnaires restent lisibles.
- Suppression des totaux mélangeant des unités incompatibles dans les rapports. Les bons et détails de clôture totalisent les quantités par unité.
- Contrôles, tableaux, boutons et dialogues existants réutilisés ; retour du focus aux boutons ayant ouvert les dialogues. Débordement des paramètres comptables à 320 px corrigé.
- Erreurs de lecture explicites, récupération manuelle, aucune relance automatique des lectures Stocks corrigées. Articles et dépôts peuvent être rechargés sans abandonner le formulaire.
- Exports et impressions de sélection soumis au droit d’export. La clôture exporte le même jeu filtré que l’écran, avant pagination ; l’annulation ne télécharge aucun fichier et ne journalise pas un succès.
- Le bouton de préparation d’achat ouvre le parcours Achats existant. Les paramètres Stocks intègrent le panneau commun de simulation et passage au Grand livre.

Parcours conservé dans les écrans actuels : **articles et dépôts → réception/livraison depuis la pièce métier → suivi des mouvements → inventaire physique et contrôle → clôture et éditions**. Le passage au Grand livre suit le réglage de la société et du module.

## Documents

Les bons de mouvement conservent unité, devise, quantité signée, coût, valeur et références de mouvement/source/écriture. Le titre « Bon de transfert » nécessite les deux mouvements réellement appariés ; les anciens mouvements sans référence ne sont pas regroupés par supposition.

Les feuilles de comptage/recomptage et classeurs identifient le dépôt et la campagne et conservent le comptage à l’aveugle. Le détail de clôture permet CSV et aperçu/impression PDF dans la devise figée.

Deux documents ont été téléchargés puis rendus et relus visuellement : bon de transfert EUR sur une page A4 paysage et clôture USD de 60 lignes sur trois pages A4 paysage. En-têtes répétés, tableau, décimales, totaux par unité, signatures et pagination restent dans leurs zones. Les données utilisées sont fictives.

## Vérifications

| Vérification | Résultat et portée |
|---|---|
| Suite unitaire frontend complète | **938/938**, 172 fichiers. |
| API/SQL élargis : Stocks, sécurité, imports, retours, société, schéma, calendrier et contrat | **67/67** avant le dernier garde d’ambiguïté FIFO. |
| Revalidation finale après ce garde | **37/37**, dont **23/23 InventoryIntegrityIT**, schéma, clôture/calendrier, comptabilisation et retours. Le cas ambigu a d’abord été reproduit en échec. |
| Contrat OpenAPI final | **3/3** ; client TypeScript régénéré et contrôle de correspondance vert. |
| Navigateur : six pages × quatre largeurs et six scénarios de données/droits/documents | **30/30**. |
| Parcours de campagne, exports, reprise d’export et annulation existants | **8/8**. |
| Typage, compilation frontend, lint ciblé | Typage et compilation verts ; lint **sans erreur**, 173 avertissements dans le périmètre étendu vérifié. |
| Migrations jumelles | **149 paires V16 à V166**, même contenu et ordre. |
| Contrôles i18n et design system | Verts dans leur périmètre existant. Les écrans Stocks restent majoritairement en français ; ce lot n’étend pas le pilote de traduction. |
| Relecture indépendante | Points importants corrigés puis relus ; aucun point important ouvert sur les chemins examinés. |

Les résultats détaillés, archives de sources de test, traces navigateur et PDF fictifs se trouvent dans `output/stocks-final-review/` (ignoré par Git). La suite unitaire complète et les tests serveur n’ont pas été exécutés sur les données réelles.

## Déploiement local vérifié

La sauvegarde V165 a été restaurée sur une copie isolée, puis V166 appliquée et rejouée après restauration. **60 contrôles HTTP et métier** sur des utilisateurs et pièces fictifs ont vérifié les quantités, transferts FIFO, références comptables, dépôts Ventes, clôture historique, audit complet, droits et activation. Les reprises de l’API aux versions V165 et V166 ont également été répétées.

La bascule réelle a exécuté **une seule migration, V166**. Les 164 fichiers de migration déjà présents dans le JAR précédent sont inchangés ; seuls les contrôleurs Stocks et Ventes diffèrent dans les classes applicatives. Une nouvelle sauvegarde a été prise après arrêt de l’API, avant migration.

- **284 empreintes de tables** inchangées pendant la migration, y compris celles du schéma d’identité ; aucun scénario métier fictif exécuté dans la base réelle.
- **Quatre fichiers d’identité/données de l’API** conservés à l’identique ; conteneurs API et PostgreSQL existants conservés.
- API saine ; authentification, CORS, protections des helpers privés et gardes d’activation contrôlés en lecture seule.
- **345 fichiers frontend** conformes au package publié, **13 assets d’entrée** servis, page de connexion relue et aucune erreur JavaScript observée.
- Anciennes ressources frontend conservées pour les sessions ouvertes ; actualisation complète recommandée pour charger les nouveaux écrans.
- Copies de répétition, réseau interne et trois fichiers temporaires de configuration privée supprimés après vérification. Sauvegardes privées conservées dans `output/stocks-deployment-20261129T215544Z/`, ignoré par Git.

## Recette client restant à faire

1. Sur une installation de recette, activer Stocks et les modules de pièces nécessaires ; vérifier comptes de stock/variation/transit, unités, devise et dépôts. Choisir explicitement le périmètre comptable CMP du pilote.
2. Réceptionner un article, transférer une partie entre deux dépôts puis livrer depuis le dépôt choisi. Comparer le disponible et les écritures selon le réglage de passage au Grand livre.
3. Capitaliser des frais puis retourner une partie de la réception : vérifier séparément le coût de stock et le prix de l’avoir fournisseur.
4. Ouvrir une campagne, compter à l’aveugle, importer la feuille, contrôler/recompter puis valider ; vérifier les écarts et le retour aux mouvements.
5. Clôturer un mois passé avec des mouvements ultérieurs ; comparer le détail au stock de fin de mois attendu. Préparer une reprise d’historique si un garde refuse la clôture, sans inventer de couches ni de montants.
6. Relire les éditions avec les vraies mentions de l’entreprise ; vérifier les profils magasinier, responsable, contrôleur et Ventes seul.

Le déploiement local est terminé et ses vérifications techniques sont vertes sur le périmètre de ce lot. Les écarts de [la revue complémentaire 39](39-stocks-catalogue-parcours-et-references.md) restent à corriger, puis la recette ci-dessus doit être complétée par les nouveaux parcours et réalisée avec les responsables métier du client. Le frontend Stocks de ce lot doit rester associé à une API compatible V166.

## Mouvements antidatés (V553, 28/12/2026)

- Défaut : coût moyen et couches suivent l'ordre de saisie, mais la clôture mensuelle rejouait l'ordre des dates. Un mouvement antidaté qui croisait un changement de coût bloquait la clôture.
- `posting_seq` (`stock_movements`, `stock_revaluations`) et `import_files.allocation_seq` gardent le rang d'application, pris après le verrou de l'article. `inventory_month_end_replay` rejoue dans cet ordre.
- La valeur d'une fin de mois est la somme des variations de valeur des faits datés jusqu'à elle. Sans antidatage, le résultat est inchangé.
- Réglage `inventory_settings.backdated_movements` : `allow` (défaut) ou `block`.
- Une sortie qui rend négative la quantité ou la valeur d'une fin de mois passée est refusée à la saisie (QG015).
- Une sortie antidatée porte le coût du jour de la saisie dans le mois de sa date. En FIFO, la clôture retire la valeur des couches, alors que l'écriture reste au coût moyen, comme avant V553.
- Preuves : `InventoryIntegrityIT`, `ProductionIT`, parcours `74-mouvements-antidates` puis `73-recette-cloture-stocks`. Guides : `guide-utilisateur-mouvements-antidates.md` et `user-guide-backdated-stock-movements.en.md`.
