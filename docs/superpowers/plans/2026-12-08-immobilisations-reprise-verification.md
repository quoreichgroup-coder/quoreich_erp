# Immobilisations — reprise et cohérence du masquage

> **For agentic workers:** Use superpowers:executing-plans. Steps use checkbox syntax for tracking.

**Goal:** Vérifier le dernier lot livré et corriger les montants encore visibles dans l'interface avec `canViewSensitive = false`.

**Architecture:** Réutiliser `canDo(perms, "view_sensitive")`, `maskAmount` et les composants existants. Ne pas monter les graphiques ni les pourcentages financiers sans ce droit ; suspendre la lecture dédiée de l'historique. Ce correctif d'affichage ne constitue pas un durcissement des lectures SQL/API historiques.

**Tech Stack:** React, TypeScript, shadcn/Radix, Vitest, Playwright.

**Spec:** Contrat existant de `src/lib/fixed-assets-roles.ts` et masquage déjà appliqué par `AssetDepreciationPanel` ; maintien des parcours de la spécification du 5 décembre.

## Contraintes et coordination

- Continuer dans `module/stocks` avec les modifications préexistantes ; aucune réinitialisation, migration, publication ou bascule d'installation.
- V200–V203 et les deux déploiements sont terminés selon les preuves du 5 décembre ; ne pas rejouer les anciens scripts.
- La session RH `01a1d349-0b51-77a2-89a0-3d0a0d6beb80` réserve V210–V219 et poursuit son MVP. Aucun fichier Java/SQL/OpenAPI n'est nécessaire ici.
- Référence officielle consultée le 8 décembre : [ERPNext, permissions par rôle](https://docs.frappe.io/erpnext/role-based-permissions). Les champs, rapports et exports ont des autorisations distinctes. Adaptation QERP : conserver le catalogue existant et rendre son masquage cohérent dans toutes les représentations, sans copier les rôles ERPNext.

## Vérifications et correction

- [x] Retrouver les plans et preuves V203 ; vérifier le diff et coordonner avec la session RH.
- [x] Rejouer les 60 tests ciblés existants, le contrat API et les 161 jumelles.
- [x] Reproduire par tests les fuites d'affichage : KPI, registre, fiche, graphiques et progressions ; vérifier aussi le maintien des montants autorisés.
- [x] Corriger `FixedAssets.tsx`, `AssetsReporting.tsx` et la progression de `AssetsMasterData.tsx` ; conserver les identifiants et décomptes utiles en lecture seule. Message commun dans `AssetAmountsProtected.tsx`.
- [x] Rejouer les tests ciblés, types, lint et parcours responsive du module ; revue indépendante des changements de cette reprise.
- [x] Consigner les résultats et la limite de portée : masquage visuel, sans nouvelle garantie de confidentialité des réponses serveur.

## Journal

8 décembre : 13 fichiers / 60 tests réussis. Les essais dans le bac à sable échouent avant les tests sur la propriété Windows du cache natif SWC ; le lancement autorisé hors bac à sable réussit. Les scripts PowerShell npm sont bloqués par la politique locale, d'où l'usage de `npm.cmd`. Aucun changement de dépendance ni de configuration machine.

Quatre nouvelles régressions échouent avant correction sur les montants du tableau de bord, les graphiques, l'historique Reporting et la progression de la fiche. Elles passent après correction ; un cinquième test vérifie la suppression de graphiques déjà affichés après retrait du droit. La vérification TypeScript détecte aussi une option `exact` invalide dans un nouveau test Testing Library ; cette option est retirée avant le contrôle final réussi.

Résultats finaux : **13 fichiers / 65 tests ciblés réussis**, **12 parcours Chromium réussis** (320/390/768/1440 px), TypeScript application réussi, lint des sept fichiers de cette reprise sans erreur ni avertissement, diff sans erreur d'espacement. Le contrat OpenAPI et les 161 jumelles ont été vérifiés à la reprise ; aucun de ces fichiers n'a été modifié ici. La compilation de recette Vite est incluse dans la réussite Playwright. Captures mobiles de fiche annuelle et d'acquisition relues.

Revue indépendante en lecture seule : aucun constat important. Suggestion facultative conservée pour une prochaine couverture : retrait du droit alors qu'une fiche est ouverte ; le retrait du droit sur Reporting est couvert ici. Les tests ciblés et navigateur vérifient des données simulées ; aucune nouvelle recette métier connectée ni intégration Java n'est revendiquée.

Preuves : `tmp/assets-resume-20261208-{red,green,final-tests,types,lint,e2e}.log`, captures dans `output/playwright/assets-resume-20261208`. Publication autorisée le 8 décembre : variantes sur site et cloud connectée au projet Supabase déployées sur les installations locales [8081](http://localhost:8081) et [8091](http://localhost:8091). Budget de chacune : 278,3 Ko gzip (plafond inchangé). 751 fichiers source hors périmètre et 19 fichiers publics inchangés. Sauvegardes réalisées avant bascule, index publiés en dernier ; les 358 fichiers servis par port concordent avec leurs manifestes. API qerp-dev-api inchangée et saine ; aucune migration, modification de schéma ni donnée métier écrite. La suite Playwright préparatoire passe 12 parcours. La recette authentifiée en direct passe sur les deux installations : trois pages autorisées et trois pages masquées par variante, sans erreur HTTP ou JavaScript, sans requête d'historique financier en mode masqué et sans mutation métier. Les permissions restreintes ont été simulées côté navigateur ; la preuve porte sur le masquage visuel. Archives, empreintes et rapports dans `output/assets-mask-deployment-20261208T143452`. Aucun domaine public n'a été utilisé.
