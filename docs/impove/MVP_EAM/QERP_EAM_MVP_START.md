# QERP EAM — Mandat de démarrage du MVP

**Version 1.0 | 09/12/2026 | EP-054 / EP-053 | EAM-EXEC-009**

## 1. Mission et autorité

Tu es l’agent Codex chargé de préparer puis, uniquement après autorisation explicite applicable, implémenter le MVP EAM dans `quoreichgroup-coder/quoreich_erp`. Il s’agit d’une extension de QERP, pas d’une refonte ni d’une GMAO indépendante. Préserver les 14 décisions D-EAM-001 à 014, leurs 800 conditions recensées, le MASTER PROGRAM, Production et Downtime. Les identifiants historiques restent inchangés.

**Gate A = NOT_GRANTED ; Gate B = NOT_GRANTED.** Le présent mandat ne lève aucune Gate. Commencer immédiatement par le lot 00 en lecture seule. Retrouver les définitions originales MASTER/STR/EXEC et respecter les restrictions les plus fortes. Aucune modification de code, migration, configuration, branche, commit, PR ou base réelle avant autorisation. Gate A ne vaut pas autorisation de coder ; Gate B explicite et périmètre autorisé nécessaires pour implémenter. Aucun déploiement sans autorisation applicable distincte. Produire les rapports hors dépôt ou dans un emplacement explicitement autorisé.

## 2. Sources obligatoires

Lire AGENTS.md et les instructions applicables, puis le dossier `QERP_EAM_EXEC_008_06` : `FINAL_REPOSITORY_AUDIT_PROMPT.md`, `GATE_A_READINESS.yaml`, `REPOSITORY_REUSE_REGISTER.csv`, `TECHNICAL_GAP_REGISTER.csv`, `INDUSTRIAL_BACKLOG_RECONCILIATION.csv`, `MASTER_EPIC_MAPPING.csv`, `CROSS_MODULE_DEPENDENCIES.yaml`, `REQUIREMENT_TRACEABILITY.csv` et tous les fichiers `BASELINE_V2.0/`. Récupérer les sources MASTER, Production et Downtime manquantes. Vérifier SHA courant (référence historique 7cbcd13b609d2bfc8388f6062c8fbdadfbccb800), migrations (V185 historiquement attendue), état git, contrats, permissions, composants et tests. Ne pas supposer que la baseline historique est encore actuelle.

## 3. Périmètre contractuel

Le MVP correspond aux 80 capacités P0 du registre fonctionnel. Les 13 P1, 10 P2 et 3 P3 sont différées sauf arbitrage explicite. Les tableaux suivants sont un index fidèle du CSV, pas de nouvelles exigences. Les priorités locales ne changent pas la priorité stratégique MASTER P2. Les 800 conditions restent dans leur registre original ; ne pas les remplacer par ces 80 capacités.

### FC-01 — Technical Object Management (8)

| ID original | Capacité P0 | Références partagées |
|---|---|---|
| FC-01-P0-01 | Emplacements fonctionnels | SHR-01;SHR-03;SHR-13 |
| FC-01-P0-02 | Hiérarchie des équipements | SHR-01;SHR-03;SHR-13 |
| FC-01-P0-03 | Fiche Asset 360° | SHR-01;SHR-03;SHR-13 |
| FC-01-P0-04 | Classification configurable | SHR-01;SHR-03;SHR-13 |
| FC-01-P0-05 | Caractéristiques techniques dynamiques | SHR-01;SHR-03;SHR-13 |
| FC-01-P0-06 | Importation des équipements | SHR-01;SHR-03;SHR-13 |
| FC-01-P0-07 | Identification QR | SHR-01;SHR-03;SHR-13 |
| FC-01-P0-08 | Gestion documentaire technique | SHR-01;SHR-03;SHR-13 |

### FC-02 — Asset Lifecycle Management (6)

| ID original | Capacité P0 | Références partagées |
|---|---|---|
| FC-02-P0-01 | Mise en service | SHR-01;SHR-07;SHR-09 |
| FC-02-P0-02 | Installation et démontage | SHR-01;SHR-07;SHR-09 |
| FC-02-P0-03 | Historique des affectations | SHR-01;SHR-07;SHR-09 |
| FC-02-P0-04 | Équipements mobiles | SHR-01;SHR-07;SHR-09 |
| FC-02-P0-05 | Association aux immobilisations | SHR-01;SHR-07;SHR-09 |
| FC-02-P0-06 | Déclassement contrôlé | SHR-01;SHR-07;SHR-09 |

### FC-03 — Maintenance Engineering (7)

| ID original | Capacité P0 | Références partagées |
|---|---|---|
| FC-03-P0-01 | Gammes génériques | SHR-04;SHR-07 |
| FC-03-P0-02 | Gammes spécifiques | SHR-04;SHR-07 |
| FC-03-P0-03 | Versionnement des gammes | SHR-04;SHR-07 |
| FC-03-P0-04 | Opérations et instructions | SHR-04;SHR-07 |
| FC-03-P0-05 | Nomenclatures techniques | SHR-04;SHR-07 |
| FC-03-P0-06 | Besoins en pièces et ressources | SHR-04;SHR-07 |
| FC-03-P0-07 | Génération automatique des opérations | SHR-04;SHR-07 |

### FC-04 — Work Management (9)

| ID original | Capacité P0 | Références partagées |
|---|---|---|
| FC-04-P0-01 | Notifications de maintenance | SHR-05;SHR-03;SHR-04;SHR-09 |
| FC-04-P0-02 | Qualification des anomalies | SHR-05;SHR-03;SHR-04;SHR-09 |
| FC-04-P0-03 | Ordres de maintenance | SHR-05;SHR-03;SHR-04;SHR-09 |
| FC-04-P0-04 | Création assistée des OT | SHR-05;SHR-03;SHR-04;SHR-09 |
| FC-04-P0-05 | Approbation et libération | SHR-05;SHR-03;SHR-04;SHR-09 |
| FC-04-P0-06 | Confirmations partielles et finales | SHR-05;SHR-03;SHR-04;SHR-09 |
| FC-04-P0-07 | Clôture technique | SHR-05;SHR-03;SHR-04;SHR-09 |
| FC-04-P0-08 | Clôture financière | SHR-05;SHR-03;SHR-04;SHR-09 |
| FC-04-P0-09 | Actions groupées essentielles | SHR-05;SHR-03;SHR-04;SHR-09 |

### FC-05 — Preventive Maintenance (7)

| ID original | Capacité P0 | Références partagées |
|---|---|---|
| FC-05-P0-01 | Plans calendaires | SHR-02 |
| FC-05-P0-02 | Plans basés sur compteurs | SHR-02 |
| FC-05-P0-03 | Stratégies et packages simples | SHR-02 |
| FC-05-P0-04 | Calcul des échéances | SHR-02 |
| FC-05-P0-05 | Génération automatique des appels | SHR-02 |
| FC-05-P0-06 | Prévention des doublons | SHR-02 |
| FC-05-P0-07 | Simulation des échéances | SHR-02 |

### FC-06 — Condition-Based Maintenance (6)

| ID original | Capacité P0 | Références partagées |
|---|---|---|
| FC-06-P0-01 | Points de mesure | SHR-03 |
| FC-06-P0-02 | Compteurs cumulatifs | SHR-03 |
| FC-06-P0-03 | Documents de mesure | SHR-03 |
| FC-06-P0-04 | Seuils configurables | SHR-03 |
| FC-06-P0-05 | Alertes simples | SHR-03 |
| FC-06-P0-06 | Checklists simples | SHR-03 |

### FC-07 — Planning & Scheduling (8)

| ID original | Capacité P0 | Références partagées |
|---|---|---|
| FC-07-P0-01 | Backlog de maintenance | SHR-02;SHR-04 |
| FC-07-P0-02 | Planning Workbench commun | SHR-02;SHR-04 |
| FC-07-P0-03 | Gantt de type SAP — lecture et édition simple | SHR-02;SHR-04 |
| FC-07-P0-04 | Calendriers industriels | SHR-02;SHR-04 |
| FC-07-P0-05 | Contrôle simple de capacité | SHR-02;SHR-04 |
| FC-07-P0-06 | Détection des conflits essentiels | SHR-02;SHR-04 |
| FC-07-P0-07 | Motifs de report configurables | SHR-02;SHR-04 |
| FC-07-P0-08 | Baseline approuvée minimale | SHR-02;SHR-04 |

### FC-08 — Maintenance Supply Chain (7)

| ID original | Capacité P0 | Références partagées |
|---|---|---|
| FC-08-P0-01 | Besoins en pièces | SHR-07;SHR-11 |
| FC-08-P0-02 | Contrôle de disponibilité | SHR-07;SHR-11 |
| FC-08-P0-03 | Réservations Stocks | SHR-07;SHR-11 |
| FC-08-P0-04 | Demandes d’achat | SHR-07;SHR-11 |
| FC-08-P0-05 | Sorties et retours de pièces | SHR-07;SHR-11 |
| FC-08-P0-06 | Prestations externes simples | SHR-07;SHR-11 |
| FC-08-P0-07 | Traitement des besoins résiduels | SHR-07;SHR-11 |

### FC-09 — Reliability Engineering (6)

| ID original | Capacité P0 | Références partagées |
|---|---|---|
| FC-09-P0-01 | Historique des défaillances | SHR-08;SHR-04 |
| FC-09-P0-02 | Catalogues de défauts | SHR-08;SHR-04 |
| FC-09-P0-03 | Qualification progressive | SHR-08;SHR-04 |
| FC-09-P0-04 | Pareto des défaillances | SHR-08;SHR-04 |
| FC-09-P0-05 | MTBF / MTTR si données admissibles | SHR-08;SHR-04 |
| FC-09-P0-06 | Criticité simple | SHR-08;SHR-04 |

### FC-10 — Maintenance Cost Management (6)

| ID original | Capacité P0 | Références partagées |
|---|---|---|
| FC-10-P0-01 | Coûts prévisionnels | SHR-09 |
| FC-10-P0-02 | Coûts réels | SHR-09 |
| FC-10-P0-03 | Coûts engagés | SHR-09 |
| FC-10-P0-04 | Imputations analytiques | SHR-09 |
| FC-10-P0-05 | Écarts prévisionnel-réel | SHR-09 |
| FC-10-P0-06 | Intégration Finance | SHR-09 |

### FC-11 — Shutdown & Turnaround (2)

| ID original | Capacité P0 | Références partagées |
|---|---|---|
| FC-11-P0-01 | Fenêtres d’arrêt planifiées | SHR-02;SHR-08 |
| FC-11-P0-02 | Regroupement simple des travaux | SHR-02;SHR-08 |

### FC-12 — Performance & Control (8)

| ID original | Capacité P0 | Références partagées |
|---|---|---|
| FC-12-P0-01 | Dashboard maintenance | SHR-08;SHR-09;SHR-10 |
| FC-12-P0-02 | Historique des interventions | SHR-08;SHR-09;SHR-10 |
| FC-12-P0-03 | Suivi des ordres | SHR-08;SHR-09;SHR-10 |
| FC-12-P0-04 | Conformité préventive | SHR-08;SHR-09;SHR-10 |
| FC-12-P0-05 | Backlog et charge | SHR-08;SHR-09;SHR-10 |
| FC-12-P0-06 | Analyse des coûts | SHR-08;SHR-09;SHR-10 |
| FC-12-P0-07 | Exports QERP | SHR-08;SHR-09;SHR-10 |
| FC-12-P0-08 | Disponibilité selon Time Model | SHR-08;SHR-09;SHR-10 |

## 4. Hors MVP — ne pas développer

| ID | Capacité différée |
|---|---|
| FC-01-P1-01 | Contrôle avancé de qualité des référentiels |
| FC-02-P1-01 | Composants réparables — cycle avancé |
| FC-02-P1-02 | Gestion avancée des garanties |
| FC-02-P2-01 | Analyse du coût total de possession |
| FC-03-P2-01 | Optimisation des gammes |
| FC-04-P1-01 | Ordres complexes multi-niveaux |
| FC-05-P1-01 | Stratégies multicompteurs complexes |
| FC-05-P3-01 | Optimisation dynamique des cycles |
| FC-06-P1-01 | Rondes d’inspection avancées |
| FC-06-P2-01 | Intégration SCADA / IoT |
| FC-06-P3-01 | Maintenance prédictive |
| FC-07-P1-01 | Comparaison graphique multiversion |
| FC-07-P2-01 | Ordonnancement automatique avancé |
| FC-08-P1-01 | Workflow NSR avancé |
| FC-08-P1-02 | Substitutions techniques avancées |
| FC-09-P1-01 | Bad Actor Analysis avancée |
| FC-09-P1-02 | RCA / 5 Why / Ishikawa |
| FC-09-P2-01 | AMDEC / RBD / Weibull |
| FC-09-P2-02 | RCM avancée |
| FC-10-P1-01 | Budgets maintenance avancés |
| FC-10-P2-01 | Optimisation du coût du cycle de vie |
| FC-11-P2-01 | Gestion complète des arrêts majeurs |
| FC-11-P2-02 | Chemin critique |
| FC-11-P2-03 | Gestion avancée des prestataires |
| FC-12-P1-01 | Reporting avancé multisite |
| FC-12-P3-01 | Analyses prédictives |

La PWA et la file persistante avancée sont également hors MVP (UI_UX.md). Ne pas créer de moteur Low-Code universel, de microservices ou de deuxième Design System sans justification et autorisation.

## 5. Mutualisation obligatoire

| Référence existante | Capacité | Propriétaire proposé dans la baseline |
|---|---|---|
| SHR-01 | Référentiels industriels | Core / EAM |
| SHR-02 | IPW | Plateforme industrielle |
| SHR-03 | IFE | Plateforme industrielle |
| SHR-04 | Configurable UX | Core |
| SHR-05 | IAM et workflow | Core |
| SHR-06 | Design System et i18n | Core |
| SHR-07 | Disponibilité matières | Stocks |
| SHR-08 | Time Model | Downtime |
| SHR-09 | Coûts | Finance |
| SHR-10 | NFR | Master Program |
| SHR-11 | Achats | Achats |
| SHR-12 | Personnel | RH |
| SHR-13 | Documents | Core |

Réconcilier chaque référence avec les tickets Production/Downtime avant création. Un propriétaire canonique, une implémentation, plusieurs références sources. Ne pas dupliquer IPW, IFE, calendriers, capacités, IAM, workflow, catalogues, besoins matériels ou Time Model. Stocks possède les mouvements et leur valorisation, Finance les écritures, Downtime les arrêts réels. EAM doit rester utilisable sans Production ; aucune transaction fictive si un module manque. Les prérequis de sécurité restent obligatoires.

## 6. Ordre de réalisation

Conserver les lots et dépendances du backlog original ci-dessous. Les regroupements IND restent candidats de rapprochement, pas de nouveaux tickets autorisés.

| Lot | Intitulé | Dépendances (suffixes de lots) | État baseline |
|---|---|---|---|
| EAM-LOT-00 | Audit & Reconciliation | — | PREPARATION_ONLY |
| EAM-LOT-01 | Industrial Foundation | 00 | BLOCKED_GATE_B |
| EAM-LOT-02 | Technical Object Management | 01 | BLOCKED_GATE_B |
| EAM-LOT-03 | Maintenance Engineering | 02 | BLOCKED_GATE_B |
| EAM-LOT-04 | Work Management | 02 | BLOCKED_GATE_B |
| EAM-LOT-05 | Preventive & Condition Maintenance | 03;04 | BLOCKED_GATE_B |
| EAM-LOT-06 | Industrial Planning Workbench | 04;05 | BLOCKED_GATE_B |
| EAM-LOT-07 | Maintenance Supply Chain | 04 | BLOCKED_GATE_B |
| EAM-LOT-08 | Industrial Field Execution | 06;07 | BLOCKED_GATE_B |
| EAM-LOT-09 | Cost & Reliability Management | 08 | BLOCKED_GATE_B |
| EAM-LOT-10 | Integrated Acceptance & Pilot | 09 | BLOCKED_GATE_B |

### Premier parcours vertical proposé : maintenance corrective

Après autorisation et réconciliation des dépendances : identifier un équipement existant, déclarer et qualifier une notification, créer un OT assisté, préparer opérations et besoins, approuver/libérer selon droits et prérequis, confirmer les travaux, clôturer techniquement, consulter l’historique Asset 360°. Utiliser les contrats Stocks/Achats autorisés pour les pièces ; ne pas simuler les transactions manquantes. Les gammes, le préventif, IPW, IFE, coûts et fiabilité restent dans le MVP complet : cette première tranche ne les retire pas. Soumettre tout changement de séquence ou de dépendance à validation.

## 7. Règles techniques et UX non négociables

- Réutiliser React/TypeScript, TanStack Query, React Hook Form/Zod, client HTTP, Design System et conventions SQL/Java existants après audit. Un comportement métier commun REST/RPC, migrations jumelles Flyway/Supabase, aucune modification d’une migration appliquée.
- Examiner V171 `inventory_equipment`, V180 activation Inventory/RLS et association patrimoniale unique. Préserver UUID, garde, historique et droits. Proposer une identité commune sécurisée sans dépendance commerciale Stocks ; ne pas imposer une nouvelle table ni assouplir RLS.
- Examiner V170/V180 pour intégrer les besoins OF/OT à la projection existante sans double comptage. Préserver la valorisation Stocks et les comptes paramétrables Finance (V105 et suivantes).
- Motifs prédéfinis administrables, filtrés par action/site/société, traduisibles, désactivables sans perte historique. Commentaire conditionnel pour exception. Aucun motif réel présélectionné sans constat. Préremplir les données héritées, proposer les créneaux compatibles, revalider côté serveur ; ne jamais inventer des mesures ou confirmations.
- Desktop : arbre, Gantt, capacité ; tablette : panneaux repliables ; mobile : cartes, agenda, scan QR avec alternative manuelle, Mes travaux, checklists et preuves. Respecter UI_UX.md : 44 px tactiles, champs 16 px, clavier/focus, thèmes, i18n, aucun débordement horizontal global. Pas de validation définitive hors ligne.
- Isolation multisociété, permissions serveur et RLS, SoD, concurrence optimiste, idempotence, audit, corrections traçables. Pas de clôture ou démarrage contournant les prérequis. Clôtures technique et financière distinctes.
- KPI sur données admissibles et Time Model canonique ; dénominateur nul ou source absente = non disponible. Ne pas additionner les durées OT pour calculer un arrêt réel.

## 8. Recette et critères de sortie

Réutiliser les identifiants UAT originaux, compléter les tests DB/BE/FE/INT/SEC après rapprochement. Tous les tests ci-dessous sont NOT_RUN ; exécuter uniquement dans un environnement autorisé. Tester les deux modes de déploiement, les refus, la concurrence et la non-régression.

| Test | Scénario | Résultat attendu |
|---|---|---|
| UAT-EAM-01 | Création équipement depuis classe | Caractéristiques et contexte dérivés; validation serveur |
| UAT-EAM-02 | Installation et démontage | Historique daté conservé sans chevauchement incompatible |
| UAT-EAM-03 | Notification smartphone | Anomalie enregistrée avec équipement et auteur |
| UAT-EAM-04 | OT depuis notification | Lien source et données héritées |
| UAT-EAM-05 | Préparation gamme | Opérations et pièces versionnées sans ressaisie |
| UAT-EAM-06 | Réservation et consommation | Mouvements Stocks uniques |
| UAT-EAM-07 | Besoin résiduel | Demande Achats liée sans doublon |
| UAT-EAM-08 | Maintenance calendaire | Échéance conforme au cycle |
| UAT-EAM-09 | Maintenance compteur | Appel unique selon relevé admissible |
| UAT-EAM-10 | Dépassement seuil | Alerte qualifiable, pas panne inventée |
| UAT-EAM-11 | Conflit Production–EAM | Conflit signalé et publication bloquée si nécessaire |
| UAT-EAM-12 | Replanification | Motif catalogue, créneau et audit |
| UAT-EAM-13 | Baseline | Version approuvée immuable |
| UAT-EAM-14 | Exécution mobile | Checklist et preuves liées |
| UAT-EAM-15 | Confirmation partielle/finale | Temps réels et transitions contrôlées |
| UAT-EAM-16 | Clôtures | Technique distincte de financière |
| UAT-EAM-17 | Coûts | Réconciliation avec transactions sources |
| UAT-EAM-18 | Downtime | Arrêt réel compté une fois |
| UAT-EAM-19 | KPI | Non disponible si données insuffisantes |
| UAT-EAM-20 | Multisociété | Accès croisé refusé |
| UAT-EAM-21 | SoD | Auto-approbation interdite refusée |
| UAT-EAM-22 | Concurrence/idempotence | Pas écrasement ni doublon |
| UAT-EAM-23 | Responsive/accessibilité | Parcours clavier/tactile sur tailles cibles |
| UAT-EAM-24 | Cloud/On-Premise | Parité métier vérifiée |
| UAT-EAM-25 | Non-régression | Suites existantes réussies |

Respecter NFR.yaml : cibles à calibrer (p95 API simple 300 ms, recherche actif 500 ms, registre OT 800 ms, Asset 360° 2 s, Gantt initial 3 s), WCAG 2.2 AA cible, profils de charge et continuité originaux. Ne pas présenter ces cibles comme des résultats mesurés. Vérifier build, lint, tests, design:check, i18n:check, api:check, db:check-twins, E2E et Maven selon les commandes réellement disponibles. Aucun défaut critique ou élevé bloquant les invariants ne peut être ignoré. Preuves SHA, environnement, résultat attendu/obtenu et rapport pour chaque test.

## 9. Première réponse attendue de Codex (maintenant)

1. Confirmer le SHA, les instructions et les sources accessibles ; signaler les sources manquantes.
2. Exécuter le mandat d’audit EXEC-008.06 en lecture seule ; compléter REU/GAP, les neuf blocages Gate A, les preuves et la traçabilité des 800 conditions.
3. Pour chacune des 80 capacités P0, indiquer EXISTING / EXTEND / NEW / VERIFY, propriétaire, référence canonique, dépendances, preuve fichier/ligne/SHA, tests et état. Ne pas créer de tickets en double.
4. Présenter le backlog MVP réconcilié, la première tranche verticale, les risques et contradictions, les choix physiques restant à arbitrer et le dossier Gate A. Ne pas estimer sans analyse.
5. Arrêter et attendre une décision explicite. Après autorisations seulement, exécuter les lots autorisés par tranches avec revue, preuves et Definition of Done ; ne jamais déclarer terminé ce qui n’a pas été vérifié.

## 10. Réserves

Ce fichier est un mandat de démarrage dérivé de la baseline V2.0 et du package EXEC-008.06, pas une nouvelle décision. Les 106 capacités et leurs priorités ont été comparées au YAML MVP_SCOPE ; les 25 UAT sont repris du CSV. La fidélité des 800 conditions aux arbitrages originaux, les sources MASTER/Production/Downtime complètes, la déduplication et les contrats physiques restent à certifier. Aucun audit GitHub nouveau, test applicatif ou développement n’a été exécuté pour ce fichier. Les Gates restent fermées.
