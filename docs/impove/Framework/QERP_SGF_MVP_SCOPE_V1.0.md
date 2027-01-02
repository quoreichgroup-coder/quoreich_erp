# QERP SPEC GOVERNANCE FRAMEWORK — MVP SCOPE V1.0

**QUOREICH GROUP SARL — Intelligence Beyond Boundaries**  
**ID : QERP-SGF-MVP-001 | Date : 2026-12-10 | Statut : DOCUMENTARY_CANDIDATE / NOT_AUTHORIZED**

## 1. Objet et autorité

Améliorer le framework source QERP par incréments, sans refonte systématique. MASTER prévaut; SGF-01 à SGF-16 et D-SGF-015-A01 (QBMG) restent applicables. Reuse First — Extend Where Needed, Protected Core, source de vérité unique, indépendance des contrôles, architecture React/Java/PostgreSQL existante préservée. Le présent périmètre est une proposition de préparation, non une nouvelle décision ni une autorisation. Les priorités ci-dessous sont locales au MVP, pas des changements de roadmap MASTER.

## 2. Sources et constat réel

Lecture statique de l'archive documentaire `qerp.zip` et du package `QERP_SGF_MASTER_PACKAGE_V1.0.zip` (registre des décisions, conditions, réserves, manifeste, politique QBMG, roadmap, réconciliation et instructions agents). Aucun dépôt distant, base de données ou pipeline exécuté. Cette lecture documentaire ne constitue pas EXEC-000 ni une certification du code déployé.

| Source / symbole | Constat observable | Traitement candidat |
|---|---|---|
| `qerp/tools/specs.py`: load_yaml, dump_yaml, load_manifest, save_manifest | Gestion YAML et manifests | KEEP puis EXTEND pour schémas SGF |
| `_load_repos`, `feature_repos`, `cmd_repos` | Dépôts issus de `context/manifest.yaml` (team), fallback DEFAULT_REPOS | ADAPT : registre déclaratif, absence de source critique = refus, pas de fallback permissif |
| `check_can_start`, `prerequisites`, `downstream`, `next_steps` | Phases et prérequis existants | EXTEND : références MASTER/Gates sans remplacer le cycle historique |
| `cmd_approve`, `required_approvers`, `missing_approvers` | Approbation par rôle déclaré et identité résolue via configuration | ADAPT : preuve d'identité indépendante; argument --by insuffisant |
| `cmd_question`, `cmd_decision`, `journal`, `cmd_status` | Questions, décisions, journal, état | EXTEND : provenance, identifiants, révisions et preuves |
| `validate_contract`, `cmd_validate`, `index_is_current` | Validation contrats, manifests et index | KEEP/EXTEND : références, périmètres et compatibilité |
| `ensure_on_main`, `cmd_publish`, `cmd_pull` | Synchronisation centrée sur branche principale; publication avec git add -A et push origin BRANCH | REPLACE le chemin de publication incompatible, conserver façade CLI si possible; adapter synchronisation |
| `accepted_contracts_changed`, `files_with_conflict_markers` | Protection des contrats acceptés et détection de conflits | KEEP/EXTEND : contrôle indépendant et diff autorisé |
| `.github/workflows/validate.yml` | PR et push main/master; Ubuntu, Python 3.12, validation et unittest | ADAPT : contrôles obligatoires indépendants, permissions minimales, protection serveur |
| `tools/tests/test_conflict_markers.py`, `test_questions.py` | Tests existants identifiés | KEEP/EXTEND; résultats non mesurés |
| `agents/{admin,backend,pro,web}/` | Profils, starters Claude, skills feature/approve/status; hooks pro | ADAPT : instructions canoniques, permissions, portabilité; ne pas assimiler les profils aux modules métier |
| `features/*/manifest.yaml`, `context/manifest.yaml`, `chantiers/` | Organisation documentaire et features historiques | KEEP/ADAPT par migration non destructive |
| QDMR, QERC, QMOP, QEEG, QBMG | Spécifications stratégiques; implémentation complète non démontrée | EXTEND ou CREATE après audit autorisé |

Les classifications sont des hypothèses de travail fondées sur les fichiers observés, pas des ordres de modification. Le framework source contient des conventions propres à ses applications historiques; ne pas les transposer automatiquement à QERP.

## 3. Réconciliation documentaire et anomalies

Le package contient 17 entrées de décisions/addendum, total annoncé recompté : 3 120 conditions et 353 réserves. Les CSV originaux contiennent 240 conditions et 35 réserves (SGF-16 et QBMG); il manque donc 2 880 et 318 dans le package. Le registre SOURCE_RECOVERY_REGISTER.csv indique à tort zéro transcription pour SGF-16 : corriger dans une future révision documentaire, sans écraser l'original. Les identifiants D-SGF-01 à D-SGF-16 du registre sont des variantes des identifiants conversationnels D-SGF-001 à D-SGF-016 : établir une table d'alias, sans renumérotation destructive. Les textes visibles de SGF-10 à SGF-15 dans la conversation constituent des sources à récupérer; ne pas les qualifier de définitivement perdus. Les chiffres annoncés ne sont pas des nombres d'exigences uniques.

Sources à récupérer/vérifier : textes et preuves d'approbation SGF-01 à SGF-15 non intégralement transcrits; MASTER complet et statut actuel des Gates; Vision 2026–2030; Production, EAM, Downtime, RH & Paie, Fixed Assets, Achats et autres programmes; Design System, DRC, I18N, QMRC; révisions et topologie des dépôts, propriétaires, protections Git et CI réelles. MASTER-02, MASTER-10 et DRC-ADDENDUM-005 restent des anomalies signalées dans MASTER_RECONCILIATION.md, à vérifier sur originaux. Aucun arbitrage implicite. La POC i18n limitée ne s'étend pas au SGF.

## 4. Verrous MASTER — non négociables

| Opération | État documentaire de référence |
|---|---|
| Gate A | PENDING |
| Gate B | NOT_ASSESSED |
| EXEC-000 | NOT_AUTHORIZED |
| EXEC-001 | NOT_AUTHORIZED |
| Merge / release / production / GA | NOT_AUTHORIZED ou autorisation distincte non établie |

Avant toute opération, vérifier l'autorité, le périmètre, la baseline exacte, la durée et la révocation éventuelle. Refus par défaut si inconnu. Gate A explicite avant EXEC-000; Gate B explicite après audit et baseline technique avant EXEC-001. Aucune approbation stratégique, manifest, case cochée, score, branche ou résultat CI ne vaut autorisation. Aucune modification de code, création de branche distante, push, merge, migration, activation CI ou déploiement par ce document.

## 5. Backlog MVP candidat — une responsabilité par lot

| ID / priorité | Capacité et traitement | Dépendances | Critère d'acceptation candidat | Sources |
|---|---|---|---|---|
| MVP-00 P0 | Inventaire, récupération, provenance et alias; EXTEND | Sources originales | Comptages distincts, lacunes explicites, SHA-256, aucun texte inventé | SGF-01/02/03/11/16 |
| MVP-01 P0 | Registres et manifests versionnés; EXTEND | 00 | Schéma, identifiants uniques, références valides, import idempotent, index reproductible | SGF-03/06/09 |
| MVP-02 P0 | Autorisations, baselines, décisions et preuves; ADAPT/EXTEND | 01 | Autorisation absente, expirée, révoquée, hors périmètre ou non authentifiée refusée | SGF-04/07/10 |
| MVP-03 P0 | QBMG et publication sûre; ADAPT/REPLACE | 01/02 | Push direct protégé refusé, diff hors périmètre refusé, PR et revue indépendantes | QBMG-C001–040 |
| MVP-04 P0 | CI indépendante et sécurité; EXTEND | 02/03 | Validateur de confiance non modifiable par auteur contrôlé, secrets protégés, échec bloquant | SGF-10 |
| MVP-05 P1 | QDMR minimal; EXTEND/CREATE selon audit | 01/02 | Nouveau module déclaré sans changement du moteur, collision détectée, découverte non normative | SGF-12 |
| MVP-06 P1 | Cycle de vie et dépendances; EXTEND | 01/05 | Prérequis manquant bloque, graphe et impacts traçables, statuts séparés | SGF-05/08 |
| MVP-07 P1 | Claude Code/Codex et handoff; ADAPT | 02/03/05 | Même politique canonique, reprise sur révision exacte, aucune autoapprobation | SGF-07 |
| MVP-08 P1 | Preuves et qualification; EXTEND | 02–07 | Rapport par contrôle/révision, tests non exécutés explicitement signalés | SGF-10/16 |
| MVP-09 P2 | QERC minimal et QRDP; EXTEND/CREATE | 05/06 | Recherche de capacités, producteurs/consommateurs, justification CREATE, contrats référencés | SGF-14 |
| MVP-10 P2 | QMOP documentaire; EXTEND/CREATE | 05/09 | Intake, profil, réutilisation, MVP candidat et dossiers Gates sans autorisation automatique | SGF-13 |
| MVP-11 P2 | QEEG minimal; EXTEND/CREATE | 01/06/09 | Versions distinctes, rupture signalée, impact et réévaluation des autorisations | SGF-15 |

P0/P1 constituent le premier incrément candidat; P2 est progressif. Tout contrôle critique nécessaire à une opération est requis avant celle-ci, même si initialement classé P2. P3 hors premier MVP : recherche sémantique avancée, orchestration multiagents autonome, scores de maturité automatisés, compositions complexes, dashboards avancés. Aucun développement des modules ERP métier ni refonte de leurs moteurs dans ce chantier.

## 6. QBMG — politique obligatoire

Par dépôt et module, résoudre les branches via manifest approuvé (ne pas coder en dur). Convention candidate : `feature/<module>/<task>` ou `fix/<module>/<task>` → PR → `develop/<module>` → qualification → PR → `main` (ou branche principale réelle vérifiée). Aucun push direct sur les deux branches protégées; aucun force-push, suppression ou bypass non autorisé. Les branches de tâche sont isolées. Vérifier état local, révision de base, fichiers autorisés et changements étrangers avant staging explicite. Ne jamais utiliser git add -A sans contrôle. Ne pas écraser les travaux d'autrui. Synchroniser régulièrement via procédure autorisée; vérifier le résultat de fusion avec la cible actualisée. Invalider les revues obsolètes. Pour changements intermodules, coordonner les PR et tests sur composition candidate; pas de fusion partielle incompatible. Hotfix soumis aux mêmes restrictions non dérogeables. Nombre de reviewers, CODEOWNERS, merge strategy et règles serveur restent à confirmer. Les 40 conditions QBMG et cinq réserves restent dans leur registre original; ce résumé ne les remplace pas.

## 7. Registres et interfaces minimales

Réutiliser les chemins existants avant d'adopter l'arborescence cible SGF-16. Une source normative par objet; index générés non normatifs. Manifests candidats : module (identité stable, alias, domaine, propriétaires, dépôts, branches, contrats, dépendances, politiques); repository (identité, révision, chemins autorisés); capability (producteur, consommateurs, contrat, preuve); authorization (référence à preuve humaine, baseline, portée, expiration/révocation); task (module, dépôt, diff autorisé, dépendances, critères); evidence (contrôle, version, commit, résultat, provenance). Aucun secret ni statut d'autorisation autoattribué. Les champs inconnus restent explicites. Découverte statique des manifests et métadonnées autorisées; résultats candidats séparés du registre approuvé. Pas de gestion concurrente des licences ou activations applicatives.

Préserver la CLI `tools/specs.py` lorsque compatible; commandes candidates de consultation `module list/show`, `registry validate`, `discovery plan`, `capability search`, `onboarding status`, `compatibility check`. Les commandes d'écriture doivent être séparées et protégées; aucune exécution de métadonnées arbitraires. Les commandes ne sont pas déclarées implémentées.

## 8. Contrôles et tests d'acceptation

| Test candidat | Résultat attendu |
|---|---|
| T01 source manquante / alias / réimport | Lacune signalée, aucun doublon ni invention |
| T02 manifest invalide / collision / référence orpheline | Refus normatif |
| T03 Gate A/B absente, révoquée ou autre baseline | Opération concernée refusée |
| T04 approbation forgée via --by | Refus indépendant |
| T05 publication main/develop ou staging hors périmètre | Refus avant écriture distante |
| T06 auteur modifiant son validateur ou supprimant CI | Contrôle indépendant bloque |
| T07 PR modifiée après revue / cible avancée | Nouvelle vérification et revue applicable |
| T08 module fictif ajouté / renommé / supprimé du dépôt | Découverte sans autoactivation; identité historique préservée |
| T09 dépendance inconnue ou cycle critique | Anomalie et blocage applicable |
| T10 handoff Claude vers Codex | Même tâche, baseline, preuves et restrictions |
| T11 capacité existante adaptée | Réutilisation documentée; CREATE justifié sinon |
| T12 contrat incompatible / migration | Impact, transition et autorisation distincte requis |
| T13 régression CLI, contrats et questions | Comportements conformes historiques préservés |
| T14 index et archive | Reproductibilité et intégrité vérifiées |

Aucun de ces tests n'a été exécuté. Qualification QMRC et contrôles de sécurité indépendants obligatoires selon applicabilité. Critères de sortie : sources critiques récupérées ou réserves traitées par autorité, correspondances vérifiées, contrôles bloquants testés, aucune anomalie critique ouverte, preuve de qualification et acceptation humaine. Les seuils de performance et règles de revue restent à définir sur preuves.

## 9. Instructions de démarrage pour Claude Code et Codex

1. Lire MASTER, SGF, QBMG, AGENTS.md canonique et le présent fichier. Ne pas substituer ce résumé aux décisions originales.
2. En l'état, limiter le travail à la préparation documentaire autorisée : inventaire des sources fournies, écarts, questions, dossier Gate A. STOP avant audit EXEC-000 ou toute écriture dans les dépôts.
3. Après Gate A explicite seulement, auditer les révisions et chemins accordés; établir matrice KEEP/ADAPT/EXTEND/CREATE/REPLACE avec fichier, symbole, preuve, risque, dépendances et test. Ne pas modifier le code au titre de l'audit.
4. Soumettre le Technical Master Package et le périmètre MVP révisé, avec réserves et demandes d'arbitrage. Attendre Gate B explicite avant EXEC-001.
5. Après autorisation, exécuter une tâche à la fois selon QBMG, préserver Protected Core, vérifier les capacités existantes, produire tests et preuves réels, soumettre PR et revue humaine. Ne jamais s'autoapprouver ni modifier les protections pour passer un contrôle.
6. Handoff : task ID, module, dépôt, branche, commit, baseline, autorisation référencée, fichiers modifiés, tests exécutés/non exécutés, réserves, prochaine action permise. Ne pas inclure de secrets.

## 10. Traçabilité et décision suivante

Les IDs MVP et T sont des identifiants de planification candidats, pas des conditions historiques supplémentaires. Relier les conditions originales aux exigences canoniques puis aux contrôles et tests; conserver toutes les formulations sources et ne confirmer aucune équivalence ambiguë automatiquement. Réutiliser le registre canonique existant. Aucun nouveau décompte d'exigences uniques n'est certifié.

Prochaine livraison : dossier documentaire de préparation Gate A et prompt d'audit borné; soumettre à l'autorité MASTER. La validation de ce périmètre ne confère aucune permission technique.
