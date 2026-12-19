# VS-01 — circuit de validation

13 décembre 2026. Suite de la préparation des brouillons.

Ajout de V205 et de sa jumelle Supabase : états brouillon, soumis, approuvé, rejeté ; dates de validité avec fin exclusive ; permission production.approve à attribuer par les rôles Core ; refus de décision par le créateur, le dernier éditeur, le soumissionnaire ou tout contributeur enregistré. Aucun droit d'approbation attribué automatiquement.

Les écritures concurrentes sont sérialisées par société. La version attendue est contrôlée, les décisions sont rejouables par clé de reprise et leurs instantanés conservés dans le journal. Le contenu soumis est gelé. Les chevauchements entre versions approuvées d'un même produit/site sont refusés. Le rejet et la reprise exigent un motif. Le formulaire de validation est accessible depuis la liste Production.

Vérifications exécutées : TypeScript sans émission ; parité des 163 migrations jusqu'à V205 ; application transactionnelle de V205 dans PostgreSQL isolé après V204, réussie. Serveur de vérification arrêté ensuite.

Limites : les scénarios fonctionnels négatifs et simultanés ne sont pas encore exécutés ; le circuit utilise les droits Core et le journal métier PP mais n'est pas encore relié aux instances de workflow Core. La traduction complète, les références de révision enfant et l'explosion multiniveau restent à réaliser. Cette étape ne vaut donc pas acceptation de VS-01 ni autorisation de mise en production.
