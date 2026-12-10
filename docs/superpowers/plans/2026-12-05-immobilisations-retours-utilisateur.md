# Immobilisations — corrections après essai utilisateur

Spec : `../specs/2026-12-05-immobilisations-retours-utilisateur-design.md`.

- [x] Comptes : tester les listes avec comptes utilisables/regroupements/absence ; diagnostic lisible et accès au plan comptable.
- [x] Localisations : RPC de choix et mutation protégée, intégration création/fiche/filtre, conservation des anciennes valeurs et du suivi matériel Stocks.
- [x] Suivi : composant mensuel/annuel réutilisé dans les deux fiches, valeurs enregistrées et prévues séparées ; tests de regroupement et d'erreurs.
- [x] Responsive : reproduire les débordements puis vérifier formulaires et fiches à 320/390/768/1440 px, clavier et focus.
- [x] Vérifier SQL/API, composants, types, lint, contrat et jumelles ; revue indépendante.
- [x] Assembler en préservant les autres modules, sauvegarder et déployer les deux installations ; recette authentifiée et bilan.

## Livraison terminée

V203 et sa jumelle sont appliquées aux deux bases le 5 décembre 2026. API locale saine sur 8093, interfaces publiées sur 8081 et 8091. Les 735 sources hors lot, 19 fichiers publics, 296 tables locales et 332 tables vérifiées dans le nuage sont préservés ; 712 fichiers servis et les huit fichiers d'API, dont la clé de signature, sont vérifiés.

Vérifications : 37 tests ciblés puis six tests catégories après dernière correction responsive, 20 tests d'intégration finaux dont reconstruction et UPDATE direct protégé, 12 parcours Chromium sur l'assemblage à 320/390/768/1440, types app/node, lint, contrat et 161 jumelles. Les sept tests d'acquisition et le test comptable passent dans le premier lancement. La revue indépendante est résolue.

Recette connectée : 12 pages réelles, comptes utilisables dans les trois familles de chaque société E2E, 85 localisations existantes dans le nuage et cinq sur site, sélection réutilisée et focus restitué, plan annuel dans les deux fiches, aucun débordement à 320 px ni erreur HTTP serveur/JavaScript. Le garde d'écriture du script de recette bloque intentionnellement les deux initialisations de catégories de pièces jointes dans le nuage ; cette configuration annexe préexistante reste hors de son périmètre. Aucun enregistrement métier n'a été créé ou modifié par la recette. Les plans comptables incomplets restent à compléter par import, sans affectations automatiques arbitraires.

Preuves, sauvegardes et retour arrière compatible : `output/assets203-deployment-20261205T053926/final-verification.json`. Les points de reprise courants ciblent V203 ; les anciens scripts à version/PID figés ne doivent pas être relancés. Aucune publication Git.

## Historique de préparation et de reprise

Code préparé : diagnostic des familles de comptes avec regroupements/inactifs visibles mais désactivés ; liens vers import et plan existant ; sélection des localisations à la création et dans les deux fiches, filtres et exports cohérents ; mutation limitée à la localisation et contrôlée par société/droit/statut/suivi matériel ; panneau partagé mensuel/annuel civil ; fiches rétractables et grilles mobiles. Nouvelle paire V203 / `20261205130000_assets_locations.sql` préparée, non appliquée.

Contrôles exécutés : test des comptes RED avant modification (1 échec attendu / 5 succès) ; 9 tests du panneau/regroupement réussis par l'agent avant blocage ; TypeScript application et lint ciblé sans erreur ; contrat client OpenAPI cohérent ; 161 paires de migrations synchronisées. La compilation Java locale a échoué sur des dépendances inaccessibles dans le bac à sable ; aucun succès Java revendiqué pour V203.

Blocage externe : la revue automatique de l'autorisation du test Vitest des localisations a répondu « You've hit your usage limit » puis « The action was not executed because automatic approval review could not be completed ». Ce n'est pas un rejet de sûreté du code. Ne pas contourner la revue. Les tests fonctionnels récents, la reconstruction SQL, la recette navigateur et le déploiement restent à faire après rétablissement de l'exécution autorisée. Une demande de reprise a été adressée au propriétaire. Les deux installations existantes restent en V202 ; les sauvegardes et pointeurs de déploiement précédents sont conservés.

Reprise : lancer les tests ciblés comptes/localisations/panneau/hooks/deux pages, puis tests API `AssetsPlanIT`, `StocksCrmAssetsApiIT` et reconstruction du schéma incluant V203 sur une base isolée ; lancer `assets-followup-responsive.spec.ts` (320/390/768/1440) et relire les captures ; construire et vérifier le budget avec la base installée conservant RH/achats. Reprendre ensuite le circuit sauvegarde/préservation/bascule décrit dans le plan de déploiement, sans exécuter les anciens scripts de bascule contenant des identifiants/PID/version figés. Vérifier de nouveau l'historique réel et l'absence de conflit de numéro V203 avant toute migration.
