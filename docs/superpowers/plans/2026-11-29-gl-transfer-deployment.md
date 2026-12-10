# Déploiement local du passage au Grand livre V165

**Autorisation :** demande explicite du propriétaire « deploy » après livraison du moteur V165, de l'API et du frontend. Autorise la sauvegarde, la courte interruption de l'API locale, l'application de V165 et la publication du frontend existant sur 8081. Remplace la contrainte de non-déploiement du plan de stabilisation pour cette opération. Aucun déploiement Supabase ni commit/push demandé.

**Périmètre :** installation locale actuelle V164, API 8093, frontend 8081. Conteneurs et identités conservés.

- [x] Vérifier les sources testées, empaqueter l'API et compiler le frontend pour l'API locale.
- [x] Sauvegarder base, API, données d'identité et frontend ; restaurer sur réseau Docker interne.
- [x] Appliquer uniquement V165 sur la copie ; comparer les empreintes et tester le parcours HTTP de transfert.
- [x] Répéter une restauration V164 puis la réapplication V165 sur cette copie.
- [x] Arrêter l'API, effectuer une sauvegarde finale cohérente, appliquer V165 et publier API/frontend.
- [x] Vérifier données, identités, santé, fichiers publiés et accès ; nettoyer les services temporaires.

**Récupération :** conserver les sauvegardes privées dans le répertoire ignoré `output/gl-transfer-deployment-*`. Toute panne de bascule se traite en arrêtant l'API, restaurant la base V164, le JAR et le frontend précédents, puis redémarrant les services conservés. Aucune suppression ni recréation des conteneurs réels.

**Preuves de stabilisation :** 911 tests unitaires, 49 scénarios API/SQL distincts, deux parcours navigateur sur quatre largeurs, revue indépendante sans constat important. Ne pas imprimer ou versionner les sauvegardes, variables privées ni clés de signature.

**Livraison :** `output/gl-transfer-deployment-current.json` et `output/local-deployment-current.json` indiquent
le répertoire privé des preuves/sauvegardes. Seule V165 appliquée ; 280 empreintes de tables et quatre fichiers
d'identité conservés. 41 contrôles HTTP sur copie ; restauration V164/réapplication V165 validée ; API saine,
342 fichiers frontend vérifiés, 13 ressources d'entrée servies et aucune erreur navigateur. Installation réelle
conservée dans ses conteneurs d'origine, frontend redémarré sur 8081. Aucun commit/push/Supabase.
