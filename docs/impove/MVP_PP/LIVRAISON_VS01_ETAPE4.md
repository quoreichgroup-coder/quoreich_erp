# Livraison locale VS-01 — 14 décembre 2026

Travail réalisé à la demande de poursuivre jusqu'à 01 h GMT. La branche `main` et le cloud ne sont pas modifiés. Les bases jetables contiennent uniquement des données synthétiques.

## Aperçu utilisateur

- Frontend : **http://localhost:8088/production**.
- Données de base : **http://localhost:8088/production/master-data**.
- API Java 25 : `127.0.0.1:8098` ; PostgreSQL 18.6 : `127.0.0.1:55438`, base `qerp_pp_test`.
- Préparateur : `preparateur@pp.test` ; approbateur indépendant : `approbateur@pp.test`.
- Mot de passe de démonstration pour les deux comptes : `DemoPP2026!`.

Le navigateur utilise l'identité locale et l'API locale. Les requêtes PP de cet aperçu ne vont pas au cloud. Le stockage PostgreSQL est jetable : arrêter le conteneur efface ses données.

## Navigation conforme au standard

Le module Production utilise `standard("/production")`, comme les modules existants : Tableau de bord, Transactions, Données de base, Rapports, Contrôle, Paramètres. Les six routes existent et sont protégées par activation et permissions.

| Entrée | Contenu disponible dans VS-01 |
| --- | --- |
| Tableau de bord | Compteurs réels par état et accès aux tâches |
| Transactions | Onglet de validation des nomenclatures ; documents soumis par défaut |
| Données de base | Onglets Nomenclatures et Sites de production |
| Rapports | Sélection de révision et calcul exact des besoins composants |
| Contrôle | Consultation des structures, provenances et décisions historiques |
| Paramètres | Règles de gestion et autorisations actuelles ; liens Core selon les droits |

Les onglets utilisent le composant partagé `Tabs` et le paramètre URL `tab`. Aucun onglet d'ordre de fabrication, de MRP ou de Gantt fictif n'est ajouté. Production apparaît aussi sur l'accueil de l'entreprise via sa déclaration normale de module.

## Corrections et règles livrées

- Une révision ne peut provenir que de la dernière version approuvée sans successeur. Le serveur refuse les branches implicites et les révisions de brouillons.
- Une modification de quantité de base conserve les identifiants de lignes et leurs références enfants lorsque les composants ne changent pas. Les changements de lignes liées exigent un retrait explicite des liens.
- Les calculs portent le document, sa version, la date et la quantité exactes. Une version attendue périmée est refusée. Totaux et contributions proviennent d'une seule matérialisation du graphe.
- Les résultats sont retirés quand la date, la quantité ou le brouillon change. Une réponse tardive ne réapparaît pas sur un brouillon modifié ; les champs de l'éditeur sont désactivés pendant une opération de structure.
- Les chemins détaillés sont rendus à la demande, par groupes de 100. Le serveur limite le graphe à 32 niveaux et 10 000 contributions ; une limite dépassée produit un refus explicite.
- Les listes serveur utilisent un curseur ordonné. Toutes les pages sont lues avant filtrage et comptage ; l'affichage est ensuite limité par groupes de 100. Les filtres sont conservés par entreprise, compte et vue.
- Les articles historiques restent lisibles lorsque leur unité devient inactive ; ils restent indisponibles pour les nouvelles références.
- La validation est un dialogue contrôlé du design system, avec retour de focus. Les motifs, conflits et succès sont annoncés ; les conflits d'état PP renvoient HTTP 409 avec leur cause.
- Les données de source, de remplacement et les acteurs sont affichés. Les identifiants d'acteurs et les instantanés serveur restent l'autorité de l'audit ; le nom affiché peut être le nom actuel du profil.

## Décision utilisateur : remplacement contrôlé

Le 13 décembre, l'utilisateur a choisi : « l'approbation de la nouvelle révision clôt la période de l'ancienne, avec historique ».

V277 applique cette décision dans une seule transaction. L'approbation peut raccourcir la période de sa propre version source, sans changer ses composants ni ses quantités. Un événement `supersede` conserve avant, après et identité de la remplaçante. La date de fin de la source est exclusive et égale au début de la nouvelle version. La reprise de la requête d'approbation rend la même réponse.

La décision ne permet pas de remplacer une nomenclature sans lien de source, de réécrire une période antérieure, de contourner la séparation des tâches ou d'invalider un parent soumis/approuvé dépendant de l'ancienne période. Dans ce dernier cas, toute l'approbation est refusée et la clôture est annulée. La coordination simultanée de plusieurs versions parentes/enfants reste à concevoir avec VS-02.

## Qualification exécutée

Une seconde base, `qerp_pp_qualification`, est utilisée pour les reconstructions et scénarios concurrents ; elle est distincte de la démonstration utilisateur. Le frontend de recette est sur 8089 et son API sur 8099.

| Vérification | Résultat |
| --- | --- |
| Reconstruction depuis `main` `3c2197fb` et PP V271–V280 | 229 fichiers appliqués sur une base vide |
| Contrats PostgreSQL | 72 contrôles réussis, transactions de scénarios annulées |
| Concurrence PostgreSQL | 7 scénarios réussis, attentes de verrous observées côté serveur |
| API HTTP avec identité locale | 13 scénarios réussis |
| Java 25, suite unitaire | 62 tests, 0 échec, 0 erreur, 1 ignoré |
| Frontend ciblé | 66 tests réussis sur 10 fichiers |
| Navigateur réel | Connexion, six entrées standard, onglets, calcul exact 1400, modification de base donnant 700, liens enfants conservés et base restaurée à 1 |

Complément du 14 décembre, session jusqu’à 05 h : le navigateur de qualification a maintenant exécuté soumission, approbation par un compte distinct, création de la révision remplaçante et approbation avec clôture au 1er juin 2027. Contrôle affiche la composition conservée, l’ancienne période clôturée, la remplaçante et l’acteur du remplacement. V284 propose et expose aussi les limites héritées des enfants avant soumission. Le dossier [VS-02, étapes 1 et 2](LIVRAISON_VS02_ETAPES1_2.md) et le journal de session portent les résultats courants. L’acceptation métier indépendante reste à faire.

Les manifestes et preuves brutes sont dans `.tmp_pp_test/manifest.json`, `.tmp_pp_test/qerp_pp_qualification/manifest.json`, les journaux SQL associés, `concurrency.json`, `http.json`, `java-unit-full.log` et `production-final-frontend-tests.log`.

## Scripts et limites de livraison

- `test-production-isolated.py` : reconstruction sur base vide ou ajout explicite de migrations PP nouvelles ; refus des empreintes modifiées et des numéros incompatibles.
- `test-production-concurrency.py` : uniquement la base de qualification sur 55438.
- `test-production-http.py` : uniquement l'API de qualification sur 8099.
- `start-production-test-api.ps1 -Qualification` : instance de qualification ; sans ce paramètre, démonstration sur 8098.
- `seed-production-demo.py --qualification` : données de recette ; sans le paramètre, démonstration utilisateur.

Les migrations V271–V280 et leurs jumelles sont locales. La branche de travail reste antérieure à `main` ; les migrations de référence manquantes sont lues depuis une archive du commit épinglé par le constructeur de base jetable. Aucun déploiement global ne doit être lancé depuis cette ancienne branche sans réconciliation. La qualification ne vaut pas autorisation de déploiement.

VS-02, MRP, ordres, réservations, mouvements officiels, Gantt, coûts et intégrations MES ne sont pas livrés par cette tranche. Les erreurs rédigées en SQL restent principalement françaises, même si les écrans sont traduits en français et anglais.
