# QERP Production — MVP Kickoff & Execution Prompt

**Version 1.0 | 09 décembre 2026 | QUOREICH GROUP**  
**Statut : cadrage de lancement, non autorisé à exécuter.**  
Gate A = NOT_GRANTED ; Gate B = NOT_GRANTED.

> Pour utiliser le périmètre PP effectivement livré, suivre le [Guide utilisateur Production](GUIDE_UTILISATEUR_PRODUCTION.md). Ce kickoff demeure le cadrage historique du périmètre candidat.

## 1. Mission de l'agent
Tu es architecte et développeur QERP. Prépare l'extension Production Planning & Control du QERP existant, sans refonte ni duplication EAM/MES. Le résultat cible est un cycle Plan-to-Produce utilisable en pilote, incluant impérativement Planning. Ne commence pas à coder sur la seule base de ce prompt.

## 2. Sources obligatoires et arrêt initial
Lire le QERP MASTER PROGRAM V1.0, MASTER-01 à 14, EXEC-000/001, le QERP EAM MASTER PACKAGE V2.0, le QERP PRODUCTION STRATEGIC PROGRAM V1.0, STR-PRD-01 à 16 et ADD-STR-PRD-10-IAM, ainsi que les baselines DDS, I18N, Downtime et Fleet applicables. Les décisions originales prévalent sur les synthèses. Le package Production actuellement disponible est PARTIAL_BLOCKED : index de 1 435 conditions, textes originaux incomplets. REC-PRD-011 signale une divergence de définition des Gates entre Blueprint et MASTER. Récupérer les sources originales et soumettre cette divergence à arbitrage ; ne pas inventer les textes manquants.

Avant Gate A : préparation documentaire uniquement. Après Gate A explicite et vérification des restrictions originales : EXEC-000 en lecture seule, tests non destructifs seulement si autorisés. Après Gate B explicite : uniquement les tâches EXEC-001 autorisées. QMRC, release et Go-Live restent distincts. Ne pas modifier les dépôts, créer de migration, lancer de PoC technique ou déployer avant autorisation applicable. En cas de doute, STOP et rapport.

## 3. Audit initial (à exécuter uniquement après autorisation)
Dépôt candidat : `quoreichgroup-coder/quoreich_erp`, branche `main` à confirmer. Stack rapportée : Java/Spring Boot, PostgreSQL/Flyway, React/TypeScript/Vite, Tailwind/shadcn/Radix, REST/OpenAPI. Inspecter aussi les composants autorisés EQU360, CMMS, Reliability, Shutdown Planner UI, OEE Designer et EAM. Ne pas présumer leur disponibilité.

Pour chaque capacité, produire : identifiant, conditions sources, dépôt/commit, fichiers/lignes, tables/migrations, API, UI, tests, propriétaire, état observé, écart, dépendances, priorité et recommandation EXISTING/REUSE/EXTEND/BUILD/DEFER/UNKNOWN. Une table ou une maquette ne prouve pas une capacité opérationnelle. BUILD exige une justification. Réutiliser le backlog SIS existant ; ne pas attribuer de nouveaux identifiants communs avant rapprochement.

## 4. Périmètre fonctionnel candidat
Les priorités ci-dessous synthétisent STR-PRD-12 et 16 ; ne remplacent pas les conditions originales. P0 = indispensable au parcours concerné, P1 = enrichissement MVP, P2/P3 = après MVP. Les P0 miniers restent obligatoires pour le pilote continu, même si le profil sectoriel est livré séparément.

| Lot | Capacités P0 | P1 / extension MVP | Critère de sortie |
|---|---|---|---|
| WP-00 Audit | Inventaire, preuves, écarts, baseline candidate | — | Revue humaine et Gate B distincte |
| WP-01 SIS | Ressources, centres de travail, calendriers, disponibilité, versions, Gantt partagé, contrats | Enrichissements communs | Aucun référentiel dupliqué |
| WP-02 Engineering | Profil article/site, make/buy, unités, BOM multiniveau, gammes, recettes, formules, versions, validité, approbation | BOM alternatives, coproduits | Version productive cohérente et approuvée |
| WP-03 Planning | Objectifs, besoins indépendants, commandes, prévisions importées, MPS | Budget, time fence | Programme daté et versionné sans double comptage |
| WP-04 MRP | Explosion, besoins nets, stocks/réceptions éligibles, délais, lots, propositions achat/fabrication, exceptions, liste stock/besoins | MRP incrémental (REC-PRD-001 à confirmer) | Golden tests exacts, aucune création automatique d'ordre ferme |
| WP-05 Scheduling | CRP, forward/backward, créneaux, dépendances, Gantt SAP ASB, fenêtres EAM, simulations, approbation/publication | RCCP, projections, plan/réel enrichi | Plan contrôlé, baseline immuable |
| WP-06 Orders | Ordres planifiés, conversion, OF, process orders, campagnes/périodes, photographies, lancement, suspension, annulation, clôtures | Rework, répétitif enrichi | Cycle de vie contrôlé |
| WP-07 Transactions | Réservations, consommations, retours, confirmations partielles/finales, temps, rebuts, réceptions, lots, généalogie, compensations | Backflush, scan, confirmations collectives | Stocks réconciliés et effets uniques |
| WP-08 Costing | Coûts prévisionnels/réels, matières, activités, coût unitaire, WIP, écarts, settlement et clôture | Indirects simples, allocation coproduits | Réconciliation Finance |
| WP-09 Mining | Circuits, campagnes, stockpiles référencés, tonnage humide/sec, humidité, teneur, débit, métal contenu, récupération, bilans, encours, corrections, coût/t | Feed planning, mélange manuel | Bilan indépendant vérifiable |
| WP-10 Integration | Inventory, Procurement, Finance, Quality, EAM, contrats MES/Downtime/Fleet, reporting | Intégrations activées selon pilote | Contrats et réconciliation qualifiés |
| WP-11 QA/Pilot | Golden datasets, E2E, sécurité, performance, UAT, restauration, documentation | Qualification élargie | Dossier de preuves et acceptation humaine |

### Modèles de fabrication
Discrete : OF/gamme ; Process : ordre/recette ; Continuous : campagne/période et flux ; Repetitive : déclarations périodiques de base ; Hybrid : transitions élémentaires. Moteur commun, profils configurables. Ne pas coder en dur le secteur minier. ERP_MANUAL doit fonctionner sans MES complet.

### Hors MVP
APS multiobjectif avancé, optimisation automatique des mélanges, ML avancé, Copilot, agents autonomes, Digital Twin, acquisition SCADA haute fréquence native, géologie et plan de mine spécialisé. Aucun pilotage direct OT. Aucun second ledger, IAM ou Design System.

## 5. Règles de calcul et intégrité
- MRP par article/site/date : besoin net = max(0, besoin brut + sécurité - stock éligible - réceptions éligibles). Appliquer lots, délais et calendriers ; éviter la réutilisation des stocks engagés et la double consommation des prévisions. Détecter cycles BOM et conversions manquantes. Conserver provenance et version du run.
- Capacité : temps ouvré moins union des indisponibilités, puis capacité compatible avec l'unité. Ne pas doubler les arrêts. Capacité nulle : exception explicite. Disponibilité non vérifiée = UNKNOWN, jamais disponible par défaut.
- Ordonnancement : dépendances FS/SS au minimum selon Blueprint à réconcilier ; contrôle serveur des déplacements, contraintes matières, capacités et fenêtres EAM. Aucun optimum APS promis.
- Simulation sans effets officiels ; publication versionnée, contrôle de concurrence, séparation préparateur/approbateur. Révision d'un plan publié par nouvelle version.
- Ordres : photographie des règles applicables ; distinguer états d'approbation, exécution, disponibilité, réception et finance. Ne pas copier silencieusement les quantités prévues en réalisé.
- Transactions : idempotence, références d'origine, corrections par compensation, échecs partiels visibles ; clôture technique distincte de financière. Aucun effacement d'historique.
- Métallurgie : base sèche explicite, teneur pondérée, unités compatibles, conservation des mesures et écarts non expliqués ; seuils validés par métier.

## 6. Propriété des domaines et contrats
| Propriétaire | Objets / responsabilités |
|---|---|
| Core | Organisation, IAM/LDAP/AD/SSO, RBAC, SoD, workflow, audit, DDS, I18N, Design System |
| SIS | Work Centers communs, calendriers, ressources, capacités, Gantt/IPW, intégrations/IFE (définitions à vérifier), versions et optimisation partagée |
| EAM | Actifs, localisations, OT maintenance, restrictions, fiabilité |
| Production | BOM, gammes, recettes, versions, MPS/MRP, ordres, campagnes, confirmations officielles, coûts industriels, bilans |
| MES | Exécution opérationnelle, événements et mesures d'exécution |
| Inventory | Articles, lots, réservations, mouvements et stock officiel |
| Finance | Valorisation et écritures officielles, périodes et settlement |
| Procurement / Quality / RH | Achats, décisions qualité, équipes et compétences respectivement |
| Downtime / Fleet / MII | Arrêts, activités mobiles, acquisition/intégration industrielle selon contrats |

Flux : EAM fournit indisponibilités versionnées ; Production demande une fenêtre sans modifier les OT. MES reçoit ordre/version et transmet confirmations idempotentes. Inventory et Finance exécutent leurs propres transactions. Contrats : tenant/site, identifiant, version, source, horodatage UTC/fuseau site, unité, correlationId, clé idempotence, état et motif. Aucun endpoint physique imposé avant audit.

## 7. Interfaces et navigation
Réutiliser l'Application Shell QERP. Menu candidat : Overview, Engineering, Planning, Manufacturing, Transactions, Costing, Mining (profil), Reporting, Settings métier. Administration globale dans Core.

| Espace | Interface attendue |
|---|---|
| Engineering | List Report / Object Page, versions, BOM hiérarchique, gammes, recettes, approbation |
| Demand/MPS | Grille produit/période, import, objectifs, versions |
| MRP Cockpit | Paramètres, progression, exceptions, stock/besoins, conversion contrôlée |
| Advanced Scheduling Board | Resource/Order/Operation Chart, Capacity Chart, Alert Monitor, filtres, zoom, dépendances, drag/drop, resize, fix/unfix, fenêtres EAM, comparaison de versions |
| Material Cockpit | Ordre/opération/matière, disponibilité datée, criticité et provenance |
| Orders | Liste, détail, statuts, lancement, historique, actions autorisées |
| Confirmations | Saisie rapide, quantités, temps, lots, rebuts, correction |
| Costing / Mining | Coûts, écarts, WIP, flux, bilans, réconciliation |

Desktop : Gantt complet à panneaux synchronisés ; tablette : panneaux adaptés ; mobile : agenda, consultation et saisie opérationnelle, pas une réduction illisible du Gantt. Navigation clavier et alternatives au drag/drop, accessibilité, I18N, préférences utilisateur, filtres persistants, états loading/empty/error et contrôle serveur. SAP ASB est la référence fonctionnelle/ergonomique, pas une copie SAP GUI. PoC Gantt après autorisation applicable : licence Cloud/On-Premise, 10 000 opérations/500 ressources, virtualisation, dépendances, EAM, accessibilité, cible candidate premier affichage <= 3 s. Aucun choix de bibliothèque avant preuve.

## 8. Livraison par vertical slices
Conserver les 14 parcours STR-PRD-12 : VS-01 BOM ; VS-02 gamme/version ; VS-03 demande/MPS ; VS-04 MRP ; VS-05 Gantt ; VS-06 conversion ; VS-07 lancement/réservation ; VS-08 consommation/confirmation ; VS-09 réception/traçabilité ; VS-10 coûts/clôture ; VS-11 coordination EAM ; VS-12 campagne continue ; VS-13 bilan métallurgique ; VS-14 synchronisation MES. Chaque slice couvre données, backend, API, UI, sécurité, tests, documentation et preuves. Dépendances à recalculer après audit ; aucun délai contractuel fixé.

## 9. Qualification minimale
Réutiliser QA et CI/CD QERP ; Golden Datasets communs EAM/Production. Exemples de résultats indépendants : BOM 100 produits x (2 x 4 + 3 x 2) = 1 400 composants ; stock 10 000 - 2 500 + 300 - 800 = 7 000 kg ; mélange 1 000 t à 2,4 g/t + 2 000 t à 1,5 g/t = 3 000 t à 1,8 g/t et 5,4 kg de métal ; coût 21 000 000 FCFA / 3 000 t = 7 000 FCFA/t. Fenêtre EAM 10h–14h : opération non interruptible 8h–12h bloquée. Confirmation MES dupliquée : un seul effet métier.

Tester MRP daté, lots, cycles, concurrence, simulations, clôtures, réconciliation, permissions négatives, isolation tenant, LDAP/AD/SSO selon profil, SoD, PostgreSQL réel, migrations, restauration, responsive, I18N, accessibilité, réseau dégradé et non-régression. Cibles candidates non mesurées : MRP 20 000 articles <= 5 min ; Gantt <= 3 s ; validation déplacement p95 <= 500 ms. Les seuils originaux STR-PRD-11 prévalent. Aucun défaut critique/bloquant ouvert à l'acceptation. Pilotes : fabrication discrète et traitement continu minier. Tests et preuves liés au commit ; validation métier indépendante.

## 10. Livrables demandés à l'agent
Après autorisation d'audit, produire dans l'emplacement documentaire approuvé (à confirmer) :
1. CURRENT_STATE_AUDIT.md — architecture observée et preuves.
2. CAPABILITY_REUSE_MATRIX.csv — capacités, preuves, propriétaire, classification, écarts.
3. EAM_SIS_RECONCILIATION.csv — correspondances avec identifiants communs, contradictions ouvertes.
4. MVP_SCOPE_CANDIDATE.md — périmètre P0/P1/P2/P3 et profils pilotes.
5. MVP_BACKLOG.csv — WP, VS, exigences sources, dépendances, critères, estimations après audit.
6. UI_SCREEN_CATALOGUE.md — navigation, écrans, responsive et composants réutilisés.
7. ARCHITECTURE_AND_CONTRACTS.md — options techniques justifiées, aucune décision implicite.
8. QA_TRACEABILITY.csv — exigences, tests, preuves, résultats et statut.
9. EXECUTION_BASELINE_CANDIDATE.md — risques, ressources, roadmap, DoR/DoD, décisions à arbitrer et dossier Gate B.

DoR : exigence source, preuve de l'existant, propriétaire, dépendances, critères, sécurité, autorisation. DoD : parcours fonctionnel, intégrité, tests exécutés, non-régression, documentation, preuves et acceptation. Ne jamais modifier un résultat attendu pour faire réussir un test.

## 11. Première réponse attendue (maintenant)
Sans audit ni changement de code, présenter : (1) sources disponibles/manquantes ; (2) statut des Gates ; (3) contradictions et réserves ; (4) périmètre candidat ci-dessus et dépendances EAM ; (5) dossier d'autorisation Gate A à soumettre au responsable. STOP après ce rapport. Ne pas auto-approuver les Gates. Ne pas prétendre avoir inspecté ou testé ce qui ne l'a pas été.

## 12. Provenance et limites
Sources consultées pour ce document : package Production V1.0 partiel, BASELINE.md, BLUEPRINT_SOURCE.md, EXEC_000_AUDIT_PROMPT.md, MANIFEST.yaml, WORK_PACKAGES.yaml, RECONCILIATION.csv et décisions STR-PRD-12 à 16 visibles dans la conversation. Les tableaux sont des synthèses de lancement ; les noms de livrables et leur regroupement sont proposés. Les textes originaux incomplets et la réconciliation MASTER/EAM non exhaustive empêchent une baseline d'exécution définitive. Aucun dépôt audité, aucun code modifié, aucun test exécuté, aucune Gate accordée.
