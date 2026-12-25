# QBMG — politique approuvée

Branche de travail feature/<module>/<task> ou fix/<module>/<task> → PR vers develop/<module> → qualification → PR vers main protégée → approbation humaine et CI indépendante → fusion autorisée → resynchronisation. Aucun push direct vers main ni vers branche module protégée. Les branches intermodules temporaires nécessitent qualification coordonnée. Fusion, release et déploiement distincts. Les noms sont candidats jusqu’à vérification des dépôts.

- QBMG-C001 : Définir une branche principale protégée par dépôt.
- QBMG-C002 : Définir une branche de développement par module et dépôt concerné.
- QBMG-C003 : Enregistrer les branches dans les manifests.
- QBMG-C004 : Découvrir dynamiquement les branches des modules.
- QBMG-C005 : Définir les conventions de nommage.
- QBMG-C006 : Créer des branches temporaires par tâche.
- QBMG-C007 : Associer chaque branche de travail à une tâche identifiable.
- QBMG-C008 : Prévoir les branches d'intégration intermodules.
- QBMG-C009 : Prévoir les branches de release lorsque nécessaires.
- QBMG-C010 : Intégrer la politique Git au protocole QMOP.
- QBMG-C011 : Vérifier la branche avant toute modification.
- QBMG-C012 : Vérifier les autorisations applicables avant toute opération d'écriture.
- QBMG-C013 : Vérifier le périmètre des fichiers modifiés.
- QBMG-C014 : Préserver les changements des autres contributeurs.
- QBMG-C015 : Interdire les commits de fichiers hors périmètre.
- QBMG-C016 : Interdire les push directs vers main.
- QBMG-C017 : Protéger les branches d'intégration des modules.
- QBMG-C018 : Interdire les force push sur les branches protégées.
- QBMG-C019 : Associer les commits aux tâches et décisions applicables.
- QBMG-C020 : Journaliser les opérations Git sensibles.
- QBMG-C021 : Exiger une Pull Request pour intégrer une branche protégée.
- QBMG-C022 : Vérifier les modifications par rapport au périmètre autorisé.
- QBMG-C023 : Exiger les contrôles CI applicables.
- QBMG-C024 : Exiger les tests de non-régression applicables.
- QBMG-C025 : Exiger les contrôles de compatibilité intermodules.
- QBMG-C026 : Exiger les revues humaines applicables.
- QBMG-C027 : Invalider les approbations devenues obsolètes après modification significative.
- QBMG-C028 : Interdire l'auto-approbation des agents IA.
- QBMG-C029 : Bloquer la fusion lorsque les contrôles obligatoires échouent.
- QBMG-C030 : Vérifier le résultat de fusion avant intégration définitive.
- QBMG-C031 : Synchroniser régulièrement les branches des modules.
- QBMG-C032 : Détecter les divergences et conflits anticipés.
- QBMG-C033 : Coordonner les modifications intermodules.
- QBMG-C034 : Préserver la cohérence de la branche principale.
- QBMG-C035 : Encadrer les procédures de correction urgente.
- QBMG-C036 : Protéger les règles Git par des contrôles indépendants.
- QBMG-C037 : Appliquer les mêmes politiques aux humains, Claude Code et Codex.
- QBMG-C038 : Distinguer fusion, release et déploiement.
- QBMG-C039 : Tester les tentatives de contournement des protections.
- QBMG-C040 : Interdire tout contournement de Gate A et Gate B par les opérations Git.

## Réserves
- QBMG-RT001 : Inventorier les dépôts QERP, leurs branches et leurs protections existantes.
- QBMG-RT002 : Vérifier les possibilités de protection offertes par l'hébergement Git utilisé.
- QBMG-RT003 : Définir les responsables de revue, le nombre d'approbations et les règles CODEOWNERS.
- QBMG-RT004 : Qualifier les stratégies de merge, de synchronisation, de correction urgente et de coordination multidépôts.
- QBMG-RT005 : La validation de cet addendum n'autorise aucune création de branche distante, modification des protections ou ouverture des Gates.
