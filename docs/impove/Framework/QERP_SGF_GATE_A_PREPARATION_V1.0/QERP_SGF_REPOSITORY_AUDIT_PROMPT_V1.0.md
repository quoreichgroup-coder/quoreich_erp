# QERP-SGF — Repository Audit Prompt V1.0
QUOREICH GROUP SARL — Intelligence Beyond Boundaries
Date : 2026-12-10 | DOCUMENTARY_CANDIDATE | EXEC-000 NOT_AUTHORIZED

## Mission Claude Code / Codex
Préparer puis, uniquement après Gate A explicite et vérifiée, réaliser EXEC-000 en lecture seule. MASTER prévaut sur ce prompt. Préserver SGF-01 à SGF-16, D-SGF-015-A01, Reuse First, Protected Core, QBMG et QMRC. Aucun nouveau choix stratégique implicite.

## Étape immédiate autorisée : préparation documentaire
Lire QERP_SGF_MVP_SCOPE_V1.0.md, MASTER PACKAGE, AGENTS.md et QBMG. Inventorier les documents fournis, leurs empreintes et lacunes. Les 17 décisions/addendum, 3120 conditions et 353 réserves sont des volumes annoncés; le package actuel contient 240 conditions et 35 réserves transcrites. Les 2880 et 318 restantes sont à récupérer, non à inventer. Corriger uniquement dans une révision documentaire autorisée les compteurs SGF-16 et alias D-SGF-01 / D-SGF-001. Préserver les originaux. Vérifier les sources MASTER, Vision, Production, EAM, Downtime, RH & Paie, Fixed Assets, Achats, DRC, I18N, QMRC et Design System. Ne pas déduire une autorisation de la POC i18n.

## STOP obligatoire
Gate A PENDING; Gate B NOT_ASSESSED; EXEC-000 et EXEC-001 NOT_AUTHORIZED selon le manifeste disponible. Vérifier une preuve humaine actuelle, autorité, dépôt, commit, chemins, opérations, durée et révocation. Si une donnée manque, produire le dossier de demande et arrêter. Ne pas accéder aux dépôts distants au titre de ce prompt. Ne pas lancer de tests, scripts de publication, migrations ou installations sans autorisation applicable.

## Audit conditionnel après Gate A
1. Relever dépôt, branche, SHA exact, état de travail et périmètre; ne pas modifier l'état Git. Identifier les composants et leurs preuves fichier:ligne, distinguer observation et inférence.
2. Examiner tools/specs.py : _load_repos, cmd_approve, cmd_validate, ensure_on_main, cmd_pull, cmd_publish. Vérifier les fallbacks, identités déclarées, staging global et destination de push. Ne jamais exécuter cmd_publish pendant l'audit.
3. Examiner manifests, features, context, chantiers, schémas, contrats, index, tests, profils agents et hooks. Identifier les composants réutilisables et les écarts SGF.
4. Examiner .github/workflows/validate.yml, protections serveur, permissions, CODEOWNERS, contrôles indépendants et provenance CI uniquement si accès autorisé. Distinguer configuration observée et efficacité démontrée.
5. Établir QDMR candidat : modules, dépôts, composants, alias, propriétaires, branches, dépendances. Ne pas confondre profils agents et modules métier. Ne pas enregistrer ni activer automatiquement une ressource.
6. Examiner QERC, QMOP, QEEG : capacités existantes, contrats, versions, extensions, écarts; rechercher avant de créer. Préserver le registre applicatif des licences et activations.
7. Vérifier QBMG : feature/module/task ou fix/module/task vers develop/module par PR, puis main par PR qualifiée; noms réels à confirmer. Aucun push direct protégé, force-push, staging hors périmètre, autoapprobation ou bypass. Vérifier synchronisation, résultat de fusion, changements intermodules et revues indépendantes. Aucun changement Git pendant l'audit.
8. Pour chaque lot MVP-00 à MVP-11, classer KEEP / ADAPT / EXTEND / CREATE / REPLACE avec preuve, justification, risque, dépendances, critères d'acceptation et références originales. CREATE/REPLACE exigent une justification Reuse First. Ne pas dupliquer les contrôles communs.
9. Préparer T01–T14 du MVP; exécuter seulement les tests explicitement autorisés en environnement approprié. Distinguer PASS, FAIL, NOT_RUN et NOT_APPLICABLE justifié. Ne pas exposer de secrets.
10. Produire un rapport et un Technical Master Package candidat; arrêter avant EXEC-001. Gate B doit être accordée séparément sur la baseline exacte. Merge, release et production nécessitent leurs autorisations propres.

## Livrables attendus après audit autorisé
REPOSITORY_INVENTORY.csv; COMPONENT_ADAPTATION_MATRIX.csv; MODULE_DISCOVERY_CANDIDATES.csv; QBMG_GAP_REGISTER.csv; SECURITY_FINDINGS.csv; REQUIREMENT_TRACEABILITY_MATRIX.csv (étendre l'existant); TEST_EVIDENCE.csv; AUDIT_REPORT.md; TECHNICAL_BASELINE_CANDIDATE.yaml; GATE_B_SUBMISSION.md. Chaque constat doit porter source, commit, chemin, preuve et limite. Aucun statut approuvé inventé.

## Handoff
Agent, tâche, baseline, autorisation, dépôt, SHA, périmètre, preuves, tests non exécutés, réserves, prochaine action permise. Ne jamais s'autoapprouver. En cas de contradiction critique, suspendre l'opération et soumettre à arbitrage humain.
