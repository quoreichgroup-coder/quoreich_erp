# Pièces à réunir pour préparer Gate A — W0

Date : 10 décembre 2026. Cette liste complète le rapport W0 autorisé. Elle n’est pas une grille d’approbation et ne modifie aucun statut du manifeste.

## Résultat de la lecture

Le dossier Framework apporte maintenant la séquence générale candidate : **Gate A explicite avant EXEC-000 (audit en lecture seule); Gate B explicite après l’audit et l’établissement d’une baseline technique, avant EXEC-001 (implémentation)**. Une Gate n’accorde donc pas à elle seule l’exécution suivante. QBMG sépare PR, qualification, fusion, release et déploiement et interdit le push direct vers les branches protégées.

La source disponible est `docs/impove/Framework/QERP_SGF_MASTER_PACKAGE_V1.0_R06`, déclarée `PARTIAL_CANDIDATE`; son manifeste conserve Gate A `PENDING`, Gate B `NOT_ASSESSED`, EXEC-000/001 `NOT_AUTHORIZED`, merge et production `NOT_AUTHORIZED`. Elle renvoie à un MASTER programme complet absent et dit explicitement que ses synthèses ne se substituent pas aux originaux. Elle ne fournit pas, pour Fixed Assets, les critères détaillés d’acceptation de Gate A, le décideur habilité, la preuve opposable de Gate, ni l’autorisation EXEC correspondante. `GATE_A_SUBMISSION.md` Fixed Assets reste **NON SOUMIS**.

Le manifeste classe la clôture stratégique `COMPLETE` et la documentation `PARTIAL`. Les comptes annoncés sont 30 décisions, 5 940 conditions, 1 240 réserves, 100 fonctions et 60 lots; aucun texte original de condition ou réserve n’est exporté. Il n’est donc pas possible de prouver la couverture par simple comparaison avec les nombres.

## Pièces source attendues

| Pièce à obtenir | État dans le paquet | Usage pour le dossier |
|---|---|---|
| MASTER programme complet, MASTER-01 à MASTER-14 et manifeste normatif | SGF R06 indique qu’ils restent à récupérer; `MASTER_RECONCILIATION.md` signale des anomalies | Autorité finale, portée, définitions canoniques et critères de Gates. |
| SGF `MASTER_SPECIFICATION.md`, `PROGRAM_MANIFEST.yaml` et registres originaux complets | Spécification et manifeste R06 disponibles comme candidats partiels; 1 740 conditions et 173 réserves signalées manquantes; SGF-01 à SGF-10 originales bloquées | Reuse First, Protected Core, preuves, rôles, gates; les règles complètes restent à réconcilier avec MASTER. |
| QBMG source originale / révision normative et inventaire des protections serveur | QBMG R06 approuvé présent; 5 réserves listées, notamment topologie, reviewers, CODEOWNERS et stratégies à confirmer | Règles Git générales utilisables comme garde-fous; ne prouve pas quelles branches de Fixed Assets sont protégées ni n’autorise une opération. |
| D-FA-001 à D-FA-030, texte original et approbation associée | Registre synthétique; couverture dit `ORIGINAL_TEXT_NOT_EXPORTED` | Confirmer portée décidée, conditions, exceptions, date, approbateur et version. |
| 5 940 conditions et 1 240 réserves originales | 0 ligne originale livrée | Réconcilier chaque condition/réserve aux décisions, fonctions, critères et lots sans en inventer. |
| Catalogue original ORR/UARR/PRR/MRR/MPRR | Non fourni | Reconstituer exigences et réserves spécialisées mentionnées dans SOURCE_GAPS. |
| 20 directives UI, 30 surfaces, 56 KPI, 60 rapports, 25 suites, 65 critères originaux | Totaux annoncés, textes absents | Vérifier la couverture UI, métier, sécurité et recette. |
| Contrats EAM, Production, Downtime, Budget, Projects, Finance, IAM, AP, AR, Stocks | Non livrés comme pièces contractuelles | Définir propriétaires, API, événements, invariants et changements nécessitant coordination. |
| Preuves des approbations stratégiques | Le registre dit « validation conversationnelle »; paquet sans journal complet | Lier chaque décision à la preuve, date, auteur et périmètre approuvé. |
| Critères détaillés et autorité d’approbation des Gates Fixed Assets | Séquence générique trouvée; règles complètes de décision et preuve formelle absentes | Identifier décideur habilité, critères, format de soumission et résultat opposable selon MASTER. |
| Autorisations EXEC-000/001 et délégations | Statut SGF R06 `NOT_AUTHORIZED` | Définir exactement les actions, branches et environnements accordés, par qui et jusqu’à quand. |

## Contrôles de préparation déjà produits

- [W0_AUDIT_ECARTS.md](W0_AUDIT_ECARTS.md) : constats techniques observés, limites et risques.
- [W0_MATRICE_ECARTS.csv](W0_MATRICE_ECARTS.csv) : les 100 identifiants du catalogue, avec constat, preuve, classification d’audit et statut d’exécution W0.
- [SOURCE_GAPS.md](SOURCE_GAPS.md) et `SOURCE_COVERAGE.csv` : état partiel et absence des textes originaux.
- [GATE_A_SUBMISSION.md](GATE_A_SUBMISSION.md) : dossier actuel marqué non soumis.

Ces pièces sont préparatoires. Elles ne démontrent pas la couverture des exigences originales et ne changent pas les statuts `Gate A=PENDING`, `Gate B=NOT_ASSESSED`, `EXEC-000/001=NOT_AUTHORIZED`. La règle de séquence SGF précise l’ordre général, mais la baseline partielle ne permet pas de déclarer Gate A satisfaite ni de poursuivre EXEC-000/001.

## Paquet à assembler quand les sources seront disponibles

1. Index des sources avec identifiant, version, propriétaire, date d’effet, empreinte et autorité d’approbation.
2. Registres originaux des décisions, conditions, réserves, critères et preuves, conservés sans réécriture; totaux recalculés à partir des lignes sources.
3. Réconciliation exigence → décision → condition/réserve → fonction → lot → critère → test/preuve, avec statut `PASSED`, `FAILED`, `SKIPPED` ou `BLOCKED` et lien vers l’artefact.
4. Écarts ouverts, conflits, dépendances intermodules, décisions attendues et impacts de changement.
5. Relevé vérifié du SHA, de la branche, de la baseline V209, des migrations et des installations au moment où la gouvernance autorisera ce contrôle.
6. Soumission au décideur et selon la procédure désignés par MASTER/SGF/QBMG. Enregistrer son résultat sans le déduire ni l’auto-ouvrir.

Les critères détaillés et l’autorité de décision restent **bloqués par l’absence de MASTER et de sources originales complètes**. Cette liste ne recommande pas d’ouvrir Gate A et n’autorise aucun lot W1–W7.
