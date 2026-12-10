# Déploiement local Stocks V166

> Exécution : `superpowers:executing-plans`, vérifications `superpowers:verification-before-completion`.

**Objectif :** publier le lot Stocks validé sur l’installation locale, en conservant données, clés d’identité et parcours existants.

**Spécification :** `docs/audit-erp/38-stocks-stabilisation.md`, instruction de poursuite après proposition de déploiement.

**Architecture :** copie immuable des sources vérifiées, package API et frontend, sauvegarde puis répétition V165 → V166 et restauration sur une copie isolée. Migration seule via client Flyway borné, API remplacée dans son conteneur existant, frontend publié sur 8081 ; aucune mutation Git ni publication Supabase.

## Contraintes

- Base `qerp-dev-postgres`, API `qerp-dev-api`, port8093 et frontend8081 identifiés avant action.
- V166 seule : refuser toute autre migration en attente ou divergence de source.
- Sauvegardes privées dans `output/stocks-deployment-*`, aucune sortie de secrets.
- Copie de répétition sur réseau Docker interne, services externes et tâches différées désactivés.
- Préserver les migrations appliquées, les empreintes des tables métier et les fichiers d’identité originaux.
- Aucun reset, stash, changement de branche, commit ou push du checkout partagé.
- Recette métier client et éventuelle comptabilisation FIFO restent distinctes de cette livraison CMP.

## Étapes

- [x] Vérifier état et sources, figer le manifeste, construire les deux artefacts.
- [x] Sauvegarder V165, restaurer sur copie isolée ; appliquer V166 et vérifier les données.
- [x] Exécuter les parcours HTTP Stocks sur données fictives dans la copie ; restaurer et rejouer la migration.
- [x] Contrôler le pré-vol réel, mettre l’API en maintenance, sauvegarder à nouveau, migrer puis publier les artefacts compatibles.
- [x] Vérifier version, données, identité, API, CORS, assets et navigateur ; nettoyer uniquement les ressources de répétition créées.
- [x] Mettre à jour la fiche38, le README et les pointeurs de déploiement avec les preuves finales.

## Résultat

Autorisation explicite reçue du propriétaire (« oui »), puis bascule locale effectuée : V166 seule, 284 empreintes et quatre fichiers d’identité préservés, 345 fichiers frontend et 13 assets d’entrée vérifiés. API saine et page de connexion sans erreur JavaScript. Ressources isolées et fichiers temporaires de configuration nettoyés. Pointeur local de déploiement en V166 ; recette client restante. Voir fiche38 pour les preuves et le périmètre CMP/FIFO.
