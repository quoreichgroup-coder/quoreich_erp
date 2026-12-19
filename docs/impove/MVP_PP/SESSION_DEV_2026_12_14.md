# Session Production du 14 décembre 2026

## Autorisation et périmètre

Demande utilisateur : poursuivre le développement jusqu’à 05 h GMT, par étapes, dans les environnements jetables. Conserver Java 25, le standard des six menus du Navbar et les données de démonstration. Aucun déploiement cloud ni fusion sur `main`.

Décision utilisateur reçue à 03 h 36 GMT : **« Rattacher explicitement des postes Maintenance existants aux sites de production. »** Le socle VS-02 réutilise donc `eam_work_centers`, `eam_calendars` et `core_sites`. Il ne crée pas un nouveau registre de ressources SIS et ne copie pas les gammes Maintenance.

## Référence et adaptation

[SAP Learning — Work Center and Routing](https://learning.sap.com/courses/applying-business-processes-in-production-planning-and-manufacturing-operations/work-center-and-routing_c518340f-3688-4656-b74b-81372ed62925), relu le 14 décembre : une opération référence un poste ; la gamme porte l’ordre des opérations et les temps de préparation et d’exécution. La création des postes précède les gammes.

Adaptation QERP : les postes existent dans Maintenance. Production enregistre uniquement leur rattachement explicite à un site et une photographie des données validées. Les identifiants, noms, horaires, effectifs et calendriers restent gérés par Maintenance. Les tarifs horaires ne sont pas exposés par ce contrat. Un changement de source invalide son utilisation jusqu’à revalidation explicite. La disponibilité reste `UNKNOWN` : ni capacité libre ni créneau réservable ne sont déduits des seules heures par jour.

## VS-02, étape 1 : rattachement des ressources

- Migration V281 et jumelle Supabase ; action RPC `production_resources`, routes Java `/api/v1/production/resources/{action}`.
- Permission distincte `production.resources_manage`, attribuée aux administrateurs système. Un lecteur Production voit les rattachements mais ne peut ni les modifier ni consulter le catalogue des postes non rattachés.
- Un poste possède au plus un rattachement par entreprise. Le changement de site et la réactivation exigent la version courante du rattachement et les versions Maintenance affichées. Les ressources d’une autre entreprise et les calendriers inactifs sont refusés.
- Historique avant/après, acteur, version et rejeu idempotent. Désactivation conservant l’identité et les preuves. RLS activée et accès direct aux tables refusé.
- Onglet standard **Données de base → Postes de production**, URL `?tab=resources`, sans nouvelle entrée Navbar.

Qualification initiale : 22 contrôles PostgreSQL spécifiques, en plus des 72 contrôles VS-01 ; 4 tests du composant et 4 tests de la page existante passent. Les migrations sont appliquées d’abord à `qerp_pp_qualification` ; la démonstration n’est pas réinitialisée.

## VS-02, étape 2 : gammes discrètes en brouillon

V282, corrigée et reconstruite avant application à la démonstration, fournit les gammes reprises depuis une nomenclature approuvée. Article/site/unité/base et provenance sont hérités côté serveur ; le numéro de gamme et l’ordre 10/20/30 des opérations sont attribués côté serveur. Les temps sont des minutes exactes : préparation fixe par lot et exécution proportionnelle à la base. V283 corrige le curseur de liste découvert dans le navigateur. Les opérations conservent la source du poste et exigent une acceptation explicite après revalidation du rattachement.

Les vues de rapport et de contrôle sont en lecture seule, même pour le préparateur. Une réponse tardive de calcul est écartée si une actualisation a invalidé la ressource. Les vues et onglets possèdent chacun leur état pour qu’un formulaire non enregistré ne soit pas réutilisé comme rapport.

Le parcours navigateur de qualification a créé le poste dans Maintenance, l’a rattaché au site, a créé une gamme et a obtenu 230 minutes pour 100 unités. Les onglets ont été actionnés au clavier ; le paramètre d’URL non lié à l’onglet est conservé. Contrôles visuels sur ordinateur et à 390 px, avec défilement des onglets localisé et sans débordement horizontal global.

## Consolidation VS-01 et récupération

Le navigateur a exécuté les deux soumissions/approbations indépendantes de la nomenclature parente, puis a vérifié dans Contrôle que la révision 1 se termine au 1er juin 2027, garde sa composition et expose la remplaçante ainsi que l’acteur. V284 ajoute les bornes de validité communes des enfants au document lu et les propose avant soumission. La validation serveur existante reste autoritaire.

Le message de configuration indisponible masquait aussi une session API refusée dans le garde d’accès. Les réponses 401 offrent désormais un lien de reconnexion ; les autres échecs conservent une reprise explicite. Le changement direct de compte vide les caches de société et de données ; le renouvellement du même compte ne les vide pas. Une réponse d’initialisation tardive ne rétablit pas une ancienne identité.

## Qualification consolidée

- Reconstruction finale vide : 233 migrations (`main` épinglé `3c2197fb` + PP V271–V284) ; 129 contrôles PostgreSQL réussis.
- 7 scénarios de concurrence VS-01 et 5 VS-02 réussis, dont une modification Maintenance attendant la transaction de validation PP puis signalant la dérive.
- 20 scénarios HTTP réussis sur cette reconstruction ; les données restent synthétiques et limitées à la qualification.
- Java 25 : 63 tests, 0 échec/erreur, 1 ignoré ; OpenAPI 517 chemins, génération des types et contrôle de parité réussis.
- Frontend ciblé : 96 tests réussis sur 15 fichiers. TypeScript et 175 paires de migrations identiques passent.
- I18N : sept fichiers supplémentaires dans le périmètre pilote, dont le fil d’Ariane partagé et les six fichiers de pages/composants PP ; aucun texte/locale en dur signalé par le lint ciblé. Les six vues et leurs onglets sont déclarés traduits, sans inclure les futurs écrans candidats. Le bandeau de page non traduite a disparu du contrôle navigateur anglais.
- Démonstration 8088/8098 préservée, avec ses quatre révisions de nomenclature, et enrichie par ajout idempotent du poste et de la gamme de démonstration.
- Contrôle de disponibilité après reconstruction : les deux frontends répondent, les deux API sont `UP`, la démonstration garde ses 4 révisions, la qualification contient ses 3 nomenclatures de départ, et chacune dispose d’un poste rattaché et d’une gamme de démonstration. Maintenance est activée localement dans les deux sociétés de démonstration.

## Suite ordonnée

Le dossier de prise en main et les preuves sont regroupés dans [LIVRAISON_VS02_ETAPES1_2.md](LIVRAISON_VS02_ETAPES1_2.md). Le point d’entrée utilisateur reste `http://localhost:8088/production/master-data?tab=routings` ; les serveurs de démonstration et de qualification sont conservés en fonctionnement.

Synthèse technique vérifiée automatiquement dans `.tmp_pp_test/final-verification.json`, à partir des manifestes et journaux réels : 233 migrations, 129 contrôles SQL, 96 tests frontend, 63 tests Java dont un ignoré, 12 scénarios de concurrence, 20 scénarios HTTP, TypeScript et lint ciblé réussis. La structure CSV des 14 parcours et des 6 contrôles transverses a été conservée ; seuls les statuts locaux VS-01/VS-02 ont été actualisés. Les changements applicatifs restent dans la branche de travail, sans commit ou déploiement revendiqué par cette session.

La règle d’approbation et de remplacement des périodes des gammes a fait l’objet d’une question métier distincte ; aucune réponse n’est reçue à ce point de session. La soumission/approbation, les révisions des gammes puis la version productive restent les étapes suivantes. Les recettes de procédé, capacités, ordonnancement et OF ne sont pas déclarés livrés par ce socle. Les exigences MASTER/STR manquantes ne sont pas inventées.

Clôture de la session : **14 décembre 2026, 05 h 00 GMT**. Aperçus laissés disponibles ; démonstration préservée ; aucun changement à `main` ni déploiement cloud.
