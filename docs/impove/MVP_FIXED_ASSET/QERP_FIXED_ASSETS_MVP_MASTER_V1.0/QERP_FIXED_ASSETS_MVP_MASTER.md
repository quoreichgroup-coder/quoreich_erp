# QERP FIXED ASSETS MVP MASTER PACKAGE V1.0

Clôture stratégique COMPLETE; qualification documentaire PARTIAL. Les 30 décisions sont approuvées option C. Les totaux recalculés sont 5 940 conditions et 1 240 réserves. Les textes originaux ne sont pas intégralement exportés.

# QERP Fixed Assets MVP — instructions autonomes Codex
Version 1.0 | 9 décembre 2026 | QUOREICH GROUP SARL

## Statut et arrêt obligatoire
30 arbitrages approuvés, 5 940 conditions et 1 240 réserves annoncées. Baseline documentaire PARTIAL. Gate A PENDING, Gate B NOT_ASSESSED, EXEC-000 et EXEC-001 NOT_AUTHORIZED. Aucun développement, migration, test mutateur, commit, push, merge ou déploiement autorisé par ce fichier. Avant toute action, retrouver les textes normatifs MASTER, SGF, QBMG, AGENTS.md et les autorisations explicites. Si absents ou contradictoires, arrêter et signaler. Ne pas assimiler l'approbation stratégique à une autorisation. Préparer seulement un plan de lecture et une liste de pièces manquantes tant que les droits d'audit ne sont pas confirmés.

## Contexte et protection
Dépôt quoreichgroup-coder/quoreich_erp, branche module/immobilisations. Le rapport final du 9 décembre atteste historiquement le commit 3a4fe9b11057a048361f55950802e2ad49055026, non vérifié en direct ici. V209 protège le socle; ne pas présumer qu'il est la dernière migration globale. Le rapport indique site V203 et fonction V209 absente du Cloud, bascule non effectuée. Ne pas confondre code poussé et installation livrée. Les 11 tests Playwright simulés, 3 réels, 21 Java et 165 paires de migrations sont des résultats historiques rapportés, non réexécutés.

## Périmètre P0 candidat
- Registre, catégories, comptes SYSCOHADA, numérotation, fiches, composants à vérifier, documents, recherche et pagination serveur.
- Acquisition directe et AP V201, prévention doublons, allocation multi-actifs et frais accessoires à vérifier; AUC, capitalisation partielle/totale, mise en service.
- Reprise CSV V208 atomique 1–500 lignes à préserver; XLSX et Sage via exports à qualifier, reprise volumineuse contrôlée, mapping, rejets, soldes historiques sans double GL.
- Moteur PostgreSQL V75/V202 linéaire/dégressif, prorata, plafonds, arrondis, valeur résiduelle, plans et simulations, contrepassation motivée; révision durée/valeur résiduelle, dépréciations, dépenses ultérieures à vérifier.
- Mouvements V203/V207 append-only, garde Stocks V171/V209, inventaire, QR, codes-barres et écarts; cession AR V209, mise au rebut distincte, correction coordonnée et sortie partielle à vérifier.
- Transfert GL ASSETS, rapprochement, clôture, workflows, RBAC, RLS, SoD, audit, reporting et exports, performance, documentation et formation.
- P1/P2 conditionnels : unités produites, livres fiscaux/IFRS supplémentaires, réévaluation, reprise historique détaillée, migration différentielle, inventaire hors ligne, IA documentaire. Réconcilier avec décisions originales avant de modifier les priorités. Aucun nouveau moteur de maintenance, GL, IAM, production ou downtime; aucun nouveau Design System.

## Règles métier et sécurité
Conserver l'identité patrimoniale, l'origine AP/AR et les valeurs historiques. Une ligne AP déjà comptabilisée ne doit pas créer une seconde écriture d'achat. V209 : vente depuis ligne AR comptabilisée de quantité un, compte explicite de produit, sans avoir; produit et créance restent dans AR, sortie du coût/cumul/VNC et dotation éventuelle dans FA. Refuser annulation isolée et sortie avant restitution de garde Stocks. Aucun lien historique inventé. Calculs officiels serveur, décimaux exacts et arrondis approuvés; simulation sans écriture; périodes fermées protégées; écritures équilibrées, idempotence et absence de double effet; corrections par processus autorisés. Rapprocher par société, livre, devise, compte, période. Pas de zéro fictif pour valeur inconnue. Préserver assets.manage, assets.depreciate, assets.dispose, assets.settings, assets.view_sensitive (catalogue à vérifier). Tester autorisations négatives, isolation tenant, masquage serveur et exports, séparation préparateur/approbateur. Administrateur technique sans privilège financier implicite.

## UI et architecture
Respecter docs/design-system.md : bleu #0062DB, orange #FF8A51, Playfair Display, Montserrat, shadcn/Radix/Tailwind, PageHeader, AppLogo, appConfirm/appPrompt/appAlert, thèmes clair/sombre/appareil, FR/EN, 320/390/768/1440 px, cibles tactiles 44 px et champs mobiles 16 px selon standard; vérifier les conventions réelles. Six espaces : dashboard, registre, transactions, contrôle, rapports, paramètres. Réutiliser les composants intermodules; pas de nouvelle charte. React/TypeScript/Vite, React Query, Java 25/Spring Boot/OpenAPI, PostgreSQL, Supabase Cloud et Java On-Premises; migrations jumelles Flyway/Supabase, jamais modifier une migration appliquée. GitHub Actions/Docker existants. Vérifier design:check, api:check, db:check-twins et suites applicables après autorisation.

## Propriété intermodules
Finance possède GL/comptes/périodes; AP et AR possèdent factures; Stocks possède garde; EAM possède équipements/maintenance; Production possède quantités validées; Downtime possède arrêts; Budget et Projects possèdent autorisations/coûts; IAM possède identités. Utiliser contrats et références, pas de copie concurrente ni modification intermodule non coordonnée. QBMG : branche module autorisée, pas de push direct main, PR et revues/CI, pas de force push protégé ni auto-approbation IA; fusion, release et déploiement distincts.

## Démarrage conditionnel et recette
Après autorisation normative de l'audit, relever SHA, état Git, migrations, pages/hooks, Java, SQL/RPC, RLS, contrats, tests, dépendances et preuves. Classer PRESERVE/VERIFY/FIX/ENHANCE/EXTEND/BUILD/REUSE/DEFER avec preuve; VERIFY ne devient BUILD que si absence démontrée. Réconcilier les sources originales et les priorités; produire matrice exigence→preuve→lot→test, sans duplication. W0 audit, W1 sécurité, W2 acquisition/reprise/AUC, W3 amortissement/valorisation, W4 inventaire/sorties, W5 GL/intégrations, W6 UI/performance, W7 qualification. Soumettre le dossier et attendre les autorisations; ne jamais auto-ouvrir un Gate.
Recette : golden dataset indépendant, tests SQL/Java/UI, parité Cloud–On-Premises, non-régression V209, isolation et concurrence, zéro écart financier inexpliqué, aucun double effet, imports atomiques et reprise, restauration testée, UAT, formation, cutover et autorisations. CAP-01 1 000, CAP-02 10 000, CAP-03 100 000 actifs : objectifs P0 à benchmarker; CAP-04 1 million P1, CAP-05 10 millions post-MVP. Aucun SLA garanti. P0 ignoré ≠ réussi. Rapporter PASSED/FAILED/SKIPPED/BLOCKED avec preuves.

## Sortie attendue de la préparation
Rapport d'audit, inventaire de sources manquantes, matrice des écarts, backlog justifié, risques, dépendances, critères d'acceptation et dossier de soumission. Ne pas écrire dans le dépôt sans autorisation. Ce document est une synthèse opérationnelle, non un substitut aux décisions originales.

## Registres
Consulter DECISION_REGISTER.csv, SOURCE_COVERAGE.csv, FEATURE_CATALOGUE.csv, IMPLEMENTATION_BACKLOG.csv, IMPLEMENTATION_ROADMAP.yaml, GOVERNANCE_MANIFEST.json et SOURCE_GAPS.md. Les trois audits fournis sont conservés dans sources/.
