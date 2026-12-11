# Immobilisations — dernière revue et migration des deux environnements

Autorisation : le propriétaire demande une dernière vérification, puis « tu migres sur les deux sites ». Cette instruction remplace la restriction initiale de non-déploiement du lot. Les accès de `C:\Users\Abdouramane\QERP-backups` sont autorisés pour cette migration ; aucune valeur n'est publiée dans les journaux.

- [x] Revue indépendante ; corriger les brouillons intersociétés, la durée de catégorie et les erreurs silencieuses, avec cinq régressions rouges puis vertes.
- [x] Prévol réel : V181/V182 occupées par la paie ; réserver V200/V201 et leurs jumelles Supabase pour les Immobilisations.
- [x] Préserver l'API en place : seul le contrôleur Immobilisations change ; réintégrer les ressources historiques V186–V188 déjà appliquées, sans modifier les autres classes.
- [x] Préserver les sources de l'interface installée : 735 fichiers hors lot et 19 fichiers publics inchangés ; actualiser uniquement le module et sa section du manuel.
- [x] Construire les deux interfaces ; types, huit parcours Chromium et budgets de démarrage validés, seuil conservé.
- [x] Sauvegarder l'installation locale et répéter V200/V201 sur une copie isolée ; vérifier les 295 tables par toutes leurs colonnes d'origine. Les nouvelles colonnes sont NULL sur les biens historiques.
- [x] Restaurer la sauvegarde sur la copie (V188), comparer les données et rejouer les migrations ; API de répétition saine et routes vérifiées.
- [x] Sauvegarde finale, migration et API/interface sur site ; vérifier les données, l'identité et les fichiers servis.
- [x] Sauvegarde Supabase, comparaison du registre, transaction V200/V201 avec contrôle des données, puis vérification des fonctions et des droits.
- [x] Publier l'interface nuage compatible et consigner les résultats, les sauvegardes et les éventuelles limites.

Artefacts privés, journaux et empreintes : `output/assets-deployment-20261205T001751`. Aucun reset, changement de branche, commit, fusion ou publication Git ne fait partie de cette opération. Les migrations non liées à ce lot et non encore appliquées restent hors périmètre.

## Contrôle final et correctif V202

- [x] Connexion E2E en lecture seule sur les installations réelles ; la première passe détecte deux erreurs PostgREST PGRST200 sur les cessions, dues à l'absence historique de FK vers la pièce comptable.
- [x] Ajouter V202 et sa jumelle, sans modifier V200/V201 déjà appliquées ; contrôler l'absence d'orphelins et de liens intersociétés, répéter sur une copie de V201 puis appliquer aux deux bases. Les 22 cessions cloud restent inchangées ; 328 tables sont comparées dans la transaction corrective.
- [x] Rejouer les huit tests de reconstruction du schéma, dont la régression qui exige la relation comptable des cessions : 8 réussis, aucune erreur. Le premier essai avait échoué avant migration parce que la base de bootstrap de la fixture jetable manquait ; cette configuration est corrigée et la relance réussit.
- [x] Rejouer les douze pages réelles après V202 : six pages par installation, dialogue fournisseur et plan existant ouverts ; zéro échec HTTP/réseau, console ou JavaScript, aucune écriture métier. Source calculée PostgREST, reporting, sources fournisseur et plans répondent 200.
- [x] Vérifier une dernière fois l'API saine, le JAR installé, ses huit fichiers d'origine et sa clé, les ressources HTTP des deux interfaces ; nettoyer les conteneurs de répétition et les configurations temporaires contenant des mots de passe.

État final : **V202 sur site et trois jumelles Immobilisations enregistrées dans Supabase**, interfaces existantes 8081/8091 mises à jour. Preuves finales : `final-verification.json`, `live-smoke/live-smoke-summary.json`, `local-v202-after.json`, `cloud-v202-after.json`, `identity-preservation.json` ; test de schéma dans `tmp/assets-schema202-green.log`.
