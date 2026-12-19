# VS-02 — postes rattachés et gammes en brouillon

14 décembre 2026. Cette livraison poursuit VS-01, dans l’ordre Engineering. Elle ne constitue pas encore la livraison complète de VS-02.

## Parcours disponible

Dans **Production → Données de base**, les quatre onglets utilisent les composants standards et des URL persistantes : Nomenclatures, Sites de production, Postes de production, Gammes en brouillon. **Rapports → Temps des gammes** réutilise le calcul enregistré en lecture seule ; **Contrôle** regroupe les historiques des révisions, gammes et postes. Les six entrées du Navbar restent inchangées.

1. Créer ou sélectionner un poste dans **Maintenance → Données de base → Postes de travail**. Maintenance reste propriétaire du poste, des horaires, de l’effectif et du calendrier.
2. Dans **Postes de production**, sélectionner ce poste et son site, examiner les valeurs héritées, puis valider le rattachement. Aucun nouvel identifiant de ressource commune n’est créé. La permission `production.resources_manage` contrôle cette action.
3. Dans **Gammes en brouillon**, créer une gamme depuis une nomenclature approuvée. L’article, le site, l’unité, la quantité de base et la référence de la source sont repris par le serveur. Le nom est proposé à partir du produit ; le numéro de gamme est attribué à l’enregistrement.
4. Décrire les opérations, choisir leurs postes validés du même site et saisir leurs temps. Les opérations suivent l’ordre affiché ; les numéros 10, 20, 30… sont attribués par le serveur. Des boutons permettent de changer cet ordre.
5. Enregistrer puis calculer les temps pour une quantité. Une préparation fixe est comptée une fois par opération et lot ; l’exécution est proportionnelle à la quantité divisée par la base héritée. Les minutes restent exactes sous forme de fractions.

Une source Maintenance modifiée ou un poste déplacé/désactivé invalide son utilisation. Le rattachement doit être revalidé puis sa nouvelle version explicitement acceptée dans l’opération avant enregistrement. Les historiques conservent les anciennes photographies et leurs acteurs. L’estimation est bloquée tant que la provenance n’est plus valide.

## Aperçu et données de démonstration

[Gammes](http://localhost:8088/production/master-data?tab=routings) · [Postes](http://localhost:8088/production/master-data?tab=resources)

Compte préparateur : `preparateur@pp.test`, mot de passe `DemoPP2026!`. Compte approbateur VS-01 : `approbateur@pp.test`, même mot de passe.

Test rapide : ouvrir **Gammes en brouillon**, sélectionner `RTG-000001`, puis examiner la nomenclature source, la base héritée et le poste. Dans **Rapports → Temps des gammes**, sélectionner cette gamme, saisir `100` et calculer : l’exemple fourni donne **230 minutes** (30 fixes + 2 × 100 pour une base de 1). Les champs de préparation restent en lecture seule dans ce rapport. Dans **Contrôle**, consulter l’historique des postes et des gammes. Les règles et les droits de rattachement sont visibles dans **Paramètres**.

Le script `scripts/schema/seed-production-engineering-demo.py` active Maintenance dans la société synthétique, ajoute le poste `PP-ASSEMBLAGE`, son rattachement et la gamme `RTG-000001` si ces objets n’existent pas. Il ne modifie aucune nomenclature ni aucun poste, rattachement ou document existant. La gamme de démonstration porte 30 minutes de préparation et 2 minutes d’exécution pour une base de 1 : 100 unités donnent **230 minutes**. Les quatre révisions de nomenclature présentes dans la démonstration utilisateur ont été conservées.

## Contrats et qualification

- V281 : rattachements, photographies Maintenance, historique, permission distincte et rejeu idempotent.
- V282 : gammes discrètes en brouillon, opérations, héritage d’une source approuvée et calcul exact des temps.
- V283 : correction du contrat de pagination, liste vide et curseur strict. Les migrations appliquées possèdent leurs jumelles Supabase identiques.
- V284 : bornes de validité héritées des versions enfants, affichées et proposées avant soumission d’une nomenclature. Aucun changement silencieux des dates enregistrées.
- API Java 25 : `/api/v1/production/resources/{action}` et `/api/v1/production/routings/{action}`. Mêmes RPC et contrôles métier sur le transport Supabase.
- Reconstruction finale : **233 migrations** depuis `main` épinglé à `3c2197fb` et PP V271–V284, sur une base vide.
- Contrats PostgreSQL : **129 contrôles**, dont 22 pour les ressources, 30 pour les gammes et 5 pour les dates héritées ; transactions de test annulées.
- Concurrence : 7 scénarios VS-01 et **5 scénarios VS-02**, avec attentes de verrou observées. Un seul effet pour un rejeu ; refus explicite des éditeurs périmés. Une modification Maintenance concurrente attend la validation Production puis invalide sa provenance, sans interblocage.
- HTTP : **20 scénarios**, dont création du poste par l’API Maintenance, reprise de son identité, droits de lecture, calcul exact et acceptation explicite d’une source modifiée.
- Java : 63 tests, 0 échec, 0 erreur, 1 ignoré. TypeScript et synchronisation OpenAPI passent ; 517 chemins documentés.
- Frontend ciblé : **96 tests sur 15 fichiers**, incluant droits, navigation, lecture seule des rapports/contrôles, sources périmées, réponse de calcul tardive, récupération de session, changement de compte et déclaration des routes traduites.
- I18N : les six vues et leurs onglets livrés sont inscrits explicitement dans le registre des routes traduites. Les contrôles français/anglais et le lint des sept fichiers ajoutés au périmètre pilote passent ; le libellé accessible du fil d’Ariane est traduit. Les refus métier rédigés en SQL restent majoritairement français.
- Navigateur réel de qualification : activation Maintenance, création du poste, rattachement, création héritée de gamme, rapport indépendant 230, navigation clavier et affichage mobile sans débordement global à 390 px.

Le correctif V283 a été identifié par le contrôle navigateur et couvre désormais les listes vides ainsi que 106 gammes réparties sur deux pages. La qualification initiale de V282 a aussi révélé et corrigé un défaut de renommage. La reconstruction finale contient les quatre migrations V281–V284 et tous les scénarios SQL, HTTP et de concurrence passent sur cette reconstruction. La base de démonstration a reçu uniquement les nouvelles migrations.

## Récupération des sessions

Une session refusée par l’API n’est plus présentée comme une configuration d’entreprise indisponible : un lien **Se reconnecter** ouvre le formulaire. Un échec serveur conserve **Réessayer**, sans redirection automatique. Le navigateur a vérifié la reconnexion après révocation d’une session synthétique de qualification. Le cache des données est vidé lors d’un changement de compte, même sans déconnexion intermédiaire ; un renouvellement de jeton du même compte conserve le cache. Une ancienne réponse d’initialisation ne peut pas restaurer le compte précédent.

Les preuves visuelles sont dans `output/playwright/pp-session-recovery.png`, `pp-routing-report-desktop.png`, `pp-routing-report-mobile.png`, `pp-resources-mobile.png` et `pp-rules-english.png`. Les journaux courants sont sous `.tmp_pp_test/`, notamment `frontend-vs02-final.log`, `java-vs02.log`, `final-health.json` et les manifestes/rapports de qualification.

## Limites et étape suivante

La disponibilité est `UNKNOWN`. Les horaires et calendriers hérités ne prouvent pas une capacité libre. Pas de réservation, ordonnancement, coût, OF ni mouvement de stock dans cet incrément. Les temps décrivent une gamme discrète ; aucune recette de procédé ou règle minière n’est déduite de ce modèle.

La soumission/approbation, les révisions des gammes et les versions productives ne sont pas encore déclarées livrées. La règle d’approbation et de remplacement des périodes a été soumise à décision utilisateur le 14 décembre ; ce document sera complété après sa mise en œuvre et sa qualification.

`main` et le cloud n’ont reçu aucune de ces modifications. La branche de travail reste ancienne : toute livraison vers le cloud exigera sa réconciliation avec la référence amont. Les exigences originales MASTER/STR absentes ne sont pas remplacées par cette implémentation locale.
