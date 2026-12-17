# VS-01 — livraison technique initiale

Date : 13 décembre 2026. Périmètre : sites communs et préparation des nomenclatures en brouillon.

## Autorisations
L'utilisateur a demandé de commencer puis de compléter l'implémentation. Il a choisi explicitement de créer un référentiel commun minimal de sites. Cela autorise ce travail local ; aucune mise en production n'est effectuée. Les statuts NOT_GRANTED des documents de cadrage décrivent leur état historique et ne remplacent pas cette instruction ultérieure. Les sources originales non récupérées restent une réserve.

## Fichiers livrés
- V204 et sa migration Supabase jumelle : core_sites, nomenclatures, composants, historique et clés de reprise ; accès par RPC contrôlée, droits, périmètre société, quantités décimales et concurrence.
- ProductionController : même contrat RPC exposé via Java.
- ProductionEngineering.tsx : création de sites, préparation et modification des brouillons, nouvelles révisions, historique, erreurs explicites et lecture paginée.
- Catalogue de modules, contrôle d'accès et navigation : entrée Production accessible après activation par le circuit existant.

## Vérifications réellement réalisées
- TypeScript : compilation sans émission réussie.
- Reconstruction PostgreSQL locale isolée : migrations historiques jusqu'à V203 appliquées en transactions ; V204 appliquée après correction du code de permission core.sites_manage.
- Contrôle de parité des migrations : 162 paires jusqu'à V204 vérifiées avant la correction ; correction identique apportée aux deux copies.

La première tentative de reconstruction sans transaction par migration échouait sur une table temporaire V128 ; ce défaut du lanceur a été corrigé. Aucune migration historique modifiée.

## Critère de passage à l'étape suivante
Cette livraison technique ne constitue pas l'acceptation de VS-01. Les parcours applicatifs, les contrôles négatifs de permissions et la concurrence doivent encore être exercés. L'API Java n'a pas été compilée dans cette passe. Aucun déploiement sur une base métier.

Ensuite : compléter l'approbation et sa séparation des rôles, la validité des versions, les liens explicites vers les révisions enfants, la détection des cycles multiniveaux et l'explosion de contrôle ; couvrir les cas golden ; procéder à la revue métier. La nomenclature actuelle reste volontairement au statut brouillon et n'est pas consommable par un moteur MRP.
