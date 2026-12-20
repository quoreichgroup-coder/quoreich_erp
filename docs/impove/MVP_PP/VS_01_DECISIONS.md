# VS-01 — décisions à prendre avant implémentation
Date : 2026-12-13. Aucune proposition ci-dessous n'est une décision déjà approuvée.
Les références de lignes sont des clés locales de revue, pas des identifiants du programme ou de SIS.

| Sujet | Proposition de travail | Ce qui manque pour décider |
|---|---|---|
| Sources normatives | Récupérer MASTER/EXEC et STR-PRD puis rapprocher VS-01 | Emplacement des originaux ou instruction explicite du responsable sur leur absence ; ne pas inventer leur contenu |
| Site de production | Utiliser l'identité canonique Core/SIS, avec dépôts associés séparément | Référentiel et propriétaire ; aucun contrat trouvé dans cette passe |
| Unités | Utiliser l'unité de base de l'article ; refuser les autres sans conversion validée | Règle conversions, unités indivisibles et arrondi final |
| Validité | Dates métier du site, intervalle début inclus / fin exclue | Validation métier et articulation avec versions productives |
| Versions enfants | Figer des références explicites ; exception si non applicables | Accord Engineering/Planning sur la sélection des versions |
| Alternatives | Une seule révision approuvée applicable par produit/site/date dans VS-01 | Confirmation du traitement P1 des alternatives |
| Approbation | Workflow Core, contenu soumis gelé, approbateur distinct du préparateur | Permissions et mécanisme Core qualifiés ; éventuelles délégations à définir |
| Numérotation | Serveur, par tenant, sans collision ; révision liée à identité stable | Extension Core adéquate ; les numéroteurs ventes ne prennent pas PP en l'état |
| Articles éligibles | Catalogue partagé ; produit fabriqué/mixte ; composants selon règle métier | Traitement des achats exceptionnels, non-stockés et services ; pas d'équivalence SAP automatique |
| Profils techniques | Contrat unique ; transports du déploiement existant à confirmer | Java seul ou Java et Supabase, avec stratégie de migrations |
| Autorisation | Gate B limitée aux tâches VS-01 explicitement acceptées | Gate B non accordée ; aucune migration, PoC ou test autorisé par cette conception |

## Contenu concret de la future demande Gate B
Périmètre proposé : nomenclatures matière versionnées, contrôle de cohérence, approbation, consultation hiérarchique et explosion explicative ; intégration aux référentiels et contrôles Core/Inventory approuvés.
Livrables : migrations après choix de version, backend/actions, contrat API, écrans Engineering, permissions/RLS, tests PostgreSQL et frontend, documentation et preuves.
Tests à autoriser sur environnement isolé : cas golden du fichier associé, concurrence/tenant, parcours d'approbation et non-régression ciblée. Aucun accès à une base réelle requis pour cette proposition.
Décisions préalables : toutes les lignes bloquantes ci-dessus ; lotisation finale à valider. Pas de délai inventé.
Hors autorisation proposée : MRP, OF, mouvements officiels, ordonnancement, Gantt/PoC, settlement, déploiement ou élargissement aux autres slices.
Accepter la conception seule ne vaut pas approbation de Gate B. Une dérogation aux sources manquantes, si décidée par le responsable, doit être explicite et conservée comme telle.

